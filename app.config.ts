import type { ExpoConfig } from 'expo/config';

// Google OAuth client values come from environment variables (see .env.example and docs/google-cloud-setup.md).
const iosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME;

const config: ExpoConfig = {
  name: 'Life Archive',
  slug: 'life-archive',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'lifearchive',
  userInterfaceStyle: 'automatic',
  ios: {
    icon: './assets/expo.icon',
    bundleIdentifier: 'com.lifearchive.app',
  },
  android: {
    package: 'com.lifearchive.app',
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  web: {
    // Single-page app: deployable to any static host.
    output: 'single',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      {
        backgroundColor: '#208AEF',
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
      },
    ],
    // The Google Sign-In plugin needs the iOS URL scheme; it is only added once it is configured.
    ...(iosUrlScheme
      ? [['@react-native-google-signin/google-signin', { iosUrlScheme }] as [string, unknown]]
      : ['@react-native-google-signin/google-signin']),
    [
      'expo-image-picker',
      {
        photosPermission: 'Life Archive adds the photos and videos you choose to your diary.',
        cameraPermission: 'Life Archive lets you take photos and videos for your diary.',
        microphonePermission: 'Life Archive records voice notes and video sound for your diary.',
      },
    ],
    [
      'expo-audio',
      {
        microphonePermission: 'Life Archive records voice notes for your diary.',
      },
    ],
    'expo-video',
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
