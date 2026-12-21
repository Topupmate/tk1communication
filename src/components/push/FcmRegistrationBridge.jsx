import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useSelector } from 'react-redux';
import { ALERT_TYPE, Toast } from 'react-native-alert-notification';

import { navigate } from '../../utilities/RootNavigation';
import { logFcm } from '../../utils/debugScopes';
import {
  getNotificationThatOpenedApp,
  logFcmDiagnostics,
  listenForForegroundMessages,
  listenForNotificationOpens,
  listenForTokenRefresh,
  syncPushRegistration,
} from './fcm';


const openNotification = (remoteMessage) => {
  logFcm('notification open', {
    messageId: remoteMessage?.messageId,
    title: remoteMessage?.notification?.title,
  });
  navigate('notificationPage');
};

const showForegroundToast = (remoteMessage) => {
  logFcm('foreground message', remoteMessage);
  const title = remoteMessage?.notification?.title;
  const body = remoteMessage?.notification?.body;
  if (!title && !body) return;

  Toast.show({
    type: ALERT_TYPE.INFO,
    title: title || 'Notification',
    textBody: body || '',
  });
};

export default function FcmRegistrationBridge() {
  const authToken = useSelector((state) => state?.globalState?.token);
  const isAuthenticated = useSelector((state) => state?.globalState?.isAuthenticated);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    logFcm('auth state', { isAuthenticated, hasAuthToken: Boolean(authToken) });
    if (!isAuthenticated || !authToken) return undefined;
    syncPushRegistration(authToken);
    return listenForTokenRefresh(() => {
      syncPushRegistration(authToken);
    });
  }, [authToken, isAuthenticated]);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    logFcmDiagnostics();
    const unsubscribeMessage = listenForForegroundMessages(showForegroundToast);
    const unsubscribeOpen = listenForNotificationOpens(openNotification);

    getNotificationThatOpenedApp()
      .then((remoteMessage) => {
        logFcm('initial notification', remoteMessage ?? null);
        if (remoteMessage) openNotification(remoteMessage);
      })
      .catch((error) => logFcm('getInitialNotification failed', { message: error?.message }));

    return () => {
      unsubscribeMessage();
      unsubscribeOpen();
    };
  }, []);

  return null;
}
