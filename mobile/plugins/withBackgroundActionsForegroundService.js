const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Android 14+ (API 34+) requires every Foreground Service to declare its
 * android:foregroundServiceType in AndroidManifest.xml, otherwise Android throws
 * a fatal MissingForegroundServiceTypeException when the service starts.
 *
 * This config plugin adds android:foregroundServiceType="dataSync" to
 * react-native-background-actions' RNBackgroundActionsTask service.
 */
module.exports = function withBackgroundActionsForegroundService(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;

    if (!manifest.$) manifest.$ = {};
    if (!manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    const app = manifest.application?.[0];
    if (!app) return modConfig;

    if (!Array.isArray(app.service)) {
      app.service = [];
    }

    const serviceName = 'com.asterinet.react.bgactions.RNBackgroundActionsTask';
    const existing = app.service.find((s) => s?.$?.['android:name'] === serviceName);

    if (existing) {
      existing.$['android:foregroundServiceType'] = 'dataSync';
      existing.$['tools:replace'] = 'android:foregroundServiceType';
    } else {
      app.service.push({
        $: {
          'android:name': serviceName,
          'android:foregroundServiceType': 'dataSync',
          'tools:replace': 'android:foregroundServiceType'
        }
      });
    }

    return modConfig;
  });
};
