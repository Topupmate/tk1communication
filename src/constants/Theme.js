import { Dimensions, Platform } from 'react-native';
import { Appearance } from 'react-native';

export const Theme = () => {
  return {
    palette: {
      primary: '#E7DA34',
      secondary: '#D9B400',
      // Optional: text/icon color on primary/secondary backgrounds.
      // Shared components fall back to white when a brand leaves this out.
      onPrimary: '#424242',
      white: '#fff',
      black: '#424242',
      red: '#c5221f',
      link: '#486be8',
      gray: '#e0e0e0',
      grayDark: 'gray',
    },

    window: {
      windowWidth: Dimensions.get('window').width,
      windowHeight: Dimensions.get('window').height,
    },
    shadow: {
      elevation: 2,
      shadowColor: 'rgba(0, 0, 0, 0.5)',
      shadowOffset: {
        width: 0,
        height: 4,
      },
      shadowOpacity: 0.8,
      shadowRadius: 6,
    },
    ShadowLight: {
      elevation: 2,
      shadowColor: 'rgba(0, 0, 0, 0.3)',
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.5,
      shadowRadius: 4,
    },
    font: {},
    os: Platform.OS,
    appName: 'TK1 Communication',
  };
};
