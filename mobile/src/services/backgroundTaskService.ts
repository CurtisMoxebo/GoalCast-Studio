import { Platform } from 'react-native';

export interface BackgroundTaskConfig {
  taskName: string;
  taskTitle: string;
  taskDesc: string;
  indeterminate?: boolean;
  progressMax?: number;
}

/**
 * Runs an async task inside an Android Foreground Service (via react-native-background-actions)
 * so it continues running if the user switches to another app or locks the screen.
 * Properly awaits the task's completion (not just service startup) and gracefully falls back
 * to running directly if the native module is unavailable or denied.
 */
export async function runInBackgroundService<T>(
  config: BackgroundTaskConfig,
  task: (updateProgress: (desc: string, current?: number, total?: number) => Promise<void>) => Promise<T>
): Promise<T> {
  // Ensure notification permission is granted before starting a foreground service on Android 13+
  await ensureNotificationPermissions().catch(() => {});

  try {
    const bgMod = await import('react-native-background-actions');
    const BackgroundService = bgMod?.default;
    if (BackgroundService && typeof BackgroundService.start === 'function') {
      return await new Promise<T>((resolve, reject) => {
        let settled = false;
        const finishResolve = (val: T) => {
          if (!settled) {
            settled = true;
            resolve(val);
          }
        };
        const finishReject = (err: unknown) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        };

        BackgroundService.start(
          async () => {
            try {
              const value = await task(async (desc, current, total) => {
                await BackgroundService.updateNotification({
                  taskDesc: desc,
                  ...(typeof current === 'number' && typeof total === 'number'
                    ? { progressBar: { max: total, value: current, indeterminate: false } }
                    : {})
                }).catch(() => {});
              });
              await BackgroundService.stop().catch(() => {});
              finishResolve(value);
            } catch (err) {
              await BackgroundService.stop().catch(() => {});
              finishReject(err);
            }
          },
          {
            taskName: config.taskName,
            taskTitle: config.taskTitle,
            taskDesc: config.taskDesc,
            taskIcon: { name: 'ic_launcher', type: 'mipmap' },
            color: '#F3E700',
            foregroundServiceType: ['dataSync'],
            progressBar: {
              max: config.progressMax ?? 100,
              value: 0,
              indeterminate: config.indeterminate ?? true
            }
          }
        ).catch((startErr: unknown) => {
          // If starting the foreground service failed (e.g. Expo Go or OS background start restriction),
          // run the task directly in the foreground instead of failing the user's download/upload!
          console.warn('[BackgroundTask] Foreground service start failed, running directly:', startErr);
          task(async () => {})
            .then(finishResolve)
            .catch(finishReject);
        });
      });
    }
  } catch (err) {
    console.warn('[BackgroundTask] Native background service unavailable, running in foreground:', err);
  }

  return task(async () => {});
}

let notificationHandlerInitialized = false;

/**
 * Ensures the notification channel exists and requests notification permission if not yet granted.
 */
export async function ensureNotificationPermissions(): Promise<boolean> {
  try {
    const Notifications = await import('expo-notifications');

    if (!notificationHandlerInitialized) {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
          shouldShowBanner: true,
          shouldShowList: true
        })
      });
      notificationHandlerInitialized = true;
    }

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('goalcast-downloads', {
        name: 'GoalCast Downloads & Sync',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default'
      });
    }

    const perms = await Notifications.getPermissionsAsync();
    let status = perms.status;
    if (status !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    return status === 'granted';
  } catch (err) {
    console.warn('[BackgroundTask] Could not request notification permissions:', err);
    return false;
  }
}

/**
 * Sends a local notification on the device when a background process finishes.
 */
export async function sendCompletionNotification(title: string, body: string): Promise<void> {
  try {
    const granted = await ensureNotificationPermissions();
    if (!granted) return;

    const Notifications = await import('expo-notifications');
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: 'default'
      },
      trigger: null
    });
  } catch (err) {
    console.warn('[BackgroundTask] Could not send local notification:', err);
  }
}
