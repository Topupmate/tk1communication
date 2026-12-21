import { PermissionsAndroid, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import {
  AuthorizationStatus,
  deleteToken,
  getInitialNotification,
  getMessaging,
  getToken,
  hasPermission,
  isDeviceRegisteredForRemoteMessages,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  registerDeviceForRemoteMessages,
  requestPermission,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';

import { GetData, StoreData } from '../../constants/storage';
import { registerFcmToken, removeFcmToken } from '../../store/apis/push';
import { logFcm } from '../../utils/debugScopes';


const SAVED_TOKEN_KEY = 'fcm_token';
const ANDROID_PROMPTED_KEY = 'android_post_notifications_prompted';

const messaging = () => getMessaging();

export const isPushGranted = (status) =>
  status === AuthorizationStatus.AUTHORIZED ||
  status === AuthorizationStatus.PROVISIONAL ||
  status === AuthorizationStatus.EPHEMERAL;

const tokenPreview = (value) => {
  const token = String(value || '');
  if (token.length < 12) return '';
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
};

async function devicePayload() {
  const platform =
    Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : null;
  if (!platform) return null;

  let deviceId;
  try {
    if (platform === 'android') {
      deviceId = Application.getAndroidId();
    } else {
      deviceId = await Application.getIosIdForVendorAsync();
    }
  } catch (error) {
    logFcm('device id unavailable', { message: error?.message });
  }

  const deviceName = Constants.deviceName || undefined;
  return {
    platform,
    deviceId: deviceId || undefined,
    deviceName,
  };
}

/**
 * Firebase's requestPermission() resolves AUTHORIZED on Android without a
 * prompt, so Android 13+ (API 33) has to ask for POST_NOTIFICATIONS itself.
 */
async function requestOsPermission() {
  if (Platform.OS === 'android') {
    if (Platform.Version < 33) return AuthorizationStatus.AUTHORIZED;
    await StoreData(ANDROID_PROMPTED_KEY, true);
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    logFcm('Android POST_NOTIFICATIONS ->', result);
    return result === PermissionsAndroid.RESULTS.GRANTED
      ? AuthorizationStatus.AUTHORIZED
      : AuthorizationStatus.DENIED;
  }
  return requestPermission(messaging());
}

async function ensureIosRegistered() {
  if (Platform.OS !== 'ios') return;
  const registered = isDeviceRegisteredForRemoteMessages(messaging());
  logFcm('iOS registered for remote messages?', registered);
  if (registered) return;
  await registerDeviceForRemoteMessages(messaging());
  logFcm('iOS registerDeviceForRemoteMessages done');
}

async function readCurrentToken() {
  await ensureIosRegistered();
  const token = await getToken(messaging());
  // Full token so it can be pasted into Firebase console > Send test message.
  logFcm('getToken ->', token);
  return token;
}

const permissionName = (status) =>
  Object.keys(AuthorizationStatus).find((k) => AuthorizationStatus[k] === status) ||
  String(status);

/** Dev-only startup check: permission + token, regardless of sign-in state. */
export async function logFcmDiagnostics() {
  if (typeof __DEV__ === 'undefined' || !__DEV__ || Platform.OS === 'web') return;
  logFcm('diagnostics start', { platform: Platform.OS });
  try {
    const status = await hasPermission(messaging());
    logFcm('permission', permissionName(status));
    logFcm('saved prefs', {
      allow_notification: await GetData('allow_notification'),
      asked_push_permission: await GetData('asked_push_permission'),
      saved_token: tokenPreview(await GetData(SAVED_TOKEN_KEY)),
    });
    await readCurrentToken();
  } catch (error) {
    logFcm('diagnostics failed', { message: error?.message, code: error?.code });
  }
}

/**
 * Posts the current FCM registration token. Retries on the next launch when
 * the API is down or the PHP route is not deployed yet.
 */
export async function registerCurrentToken(authToken) {
  if (!authToken || Platform.OS === 'web') return false;
  logFcm('registerCurrentToken start');

  let fcmToken;
  try {
    fcmToken = await readCurrentToken();
  } catch (error) {
    logFcm('getToken failed', { message: error?.message });
    return false;
  }

  if (!fcmToken) {
    logFcm('getToken returned empty token');
    return false;
  }

  const device = await devicePayload();
  logFcm('device payload', device);
  if (!device) return false;

  try {
    const response = await registerFcmToken({
      token: authToken,
      fcmToken,
      deviceId: device.deviceId,
      deviceName: device.deviceName,
      platform: device.platform,
    });
    logFcm('register-fcm-token response', response);

    if (response?.status !== 'success') {
      logFcm('register-fcm-token rejected', {
        status: response?.status,
        message: response?.message,
      });
      return false;
    }

    await StoreData(SAVED_TOKEN_KEY, fcmToken);
    logFcm('token registered', {
      platform: device.platform,
      token: tokenPreview(fcmToken),
    });
    return true;
  } catch (error) {
    logFcm('register-fcm-token failed', { message: error?.message });
    return false;
  }
}

export async function disablePushNotifications(authToken) {
  await StoreData('allow_notification', false);

  let fcmToken = await GetData(SAVED_TOKEN_KEY);
  try {
    const current = await getToken(messaging());
    if (current) fcmToken = current;
  } catch {
    // Firebase may already be unregistered. The saved token is enough to
    // tell the server to stop sending to this device.
  }

  let removed = !fcmToken;
  if (authToken && fcmToken) {
    try {
      const response = await removeFcmToken({ token: authToken, fcmToken });
      removed = response?.status === 'success';
      if (!removed) {
        logFcm('remove-fcm-token rejected', {
          status: response?.status,
          message: response?.message,
        });
      }
    } catch (error) {
      removed = false;
      logFcm('remove-fcm-token failed', { message: error?.message });
    }
  }

  try {
    await deleteToken(messaging());
  } catch (error) {
    logFcm('deleteToken failed', { message: error?.message });
  }

  // Keep the token string when the server did not accept the removal so the
  // next launch can retry. The local FCM registration is already deleted.
  await StoreData(SAVED_TOKEN_KEY, removed ? null : fcmToken || null);
}

/**
 * Shows the OS permission prompt, then registers the FCM token when the user
 * is signed in. Returns whether notifications are allowed.
 */
export async function enablePushNotifications(authToken) {
  await StoreData('asked_push_permission', true);

  if (Platform.OS === 'web') {
    await StoreData('allow_notification', false);
    return false;
  }

  try {
    await ensureIosRegistered();
    const status = await requestOsPermission();
    logFcm('requestPermission ->', permissionName(status));
    const granted = isPushGranted(status);
    await StoreData('allow_notification', granted);
    if (!granted) return false;
    if (authToken) await registerCurrentToken(authToken);
    return true;
  } catch (error) {
    logFcm('permission request failed', { message: error?.message });
    return false;
  }
}

/**
 * Registers when the user is signed in and has not opted out, and the OS
 * already allows notifications. Does not show a permission prompt.
 */
export async function syncPushRegistration(authToken) {
  if (!authToken || Platform.OS === 'web') return;

  const allowed = await GetData('allow_notification');
  logFcm('sync: allow_notification', allowed);
  if (allowed === false) {
    logFcm('sync: user opted out, skipping registration');
    const saved = await GetData(SAVED_TOKEN_KEY);
    if (saved) await disablePushNotifications(authToken);
    return;
  }

  try {
    let status = await hasPermission(messaging());
    logFcm('sync: permission', permissionName(status));

    // Users who opted in before Android 13 prompting existed never saw the
    // OS dialog. Ask them once; Android itself stops showing it after denials.
    if (
      !isPushGranted(status) &&
      allowed === true &&
      Platform.OS === 'android' &&
      !(await GetData(ANDROID_PROMPTED_KEY))
    ) {
      await StoreData(ANDROID_PROMPTED_KEY, true);
      status = await requestOsPermission();
    }

    if (!isPushGranted(status)) {
      logFcm('sync: permission not granted, skipping registration');
      return;
    }
    await registerCurrentToken(authToken);
  } catch (error) {
    logFcm('sync failed', { message: error?.message });
  }
}

export function listenForTokenRefresh(onToken) {
  return onTokenRefresh(messaging(), (nextToken) => {
    logFcm('onTokenRefresh ->', nextToken);
    if (nextToken) onToken(nextToken);
  });
}

export function listenForForegroundMessages(onRemoteMessage) {
  return onMessage(messaging(), onRemoteMessage);
}

export function listenForNotificationOpens(onRemoteMessage) {
  return onNotificationOpenedApp(messaging(), onRemoteMessage);
}

export function getNotificationThatOpenedApp() {
  return getInitialNotification(messaging());
}

export function registerBackgroundHandler() {
  if (Platform.OS === 'web') return;
  logFcm('background handler registered');
  setBackgroundMessageHandler(messaging(), async (remoteMessage) => {
    logFcm('background message', remoteMessage);
    // Notification messages are displayed by the OS while the app is
    // backgrounded. This handler settles data-only messages.
  });
}

export async function currentPermissionIsDenied() {
  try {
    const status = await hasPermission(messaging());
    return status === AuthorizationStatus.DENIED;
  } catch {
    return false;
  }
}
