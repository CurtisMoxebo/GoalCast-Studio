import { Platform } from 'react-native';

export interface BackgroundTaskConfig {
  taskName: string;
  taskTitle: string;
  taskDesc: string;
  indeterminate?: boolean;
}

/**
 * Runs an async task inside an Android Foreground Service (via react-native-background-actions)
 * so it continues running if the user switches to another app or locks the screen.
 * Gracefully falls back to running directly if the native module is unavailable (e.g. Expo Go).
 */
export async function runInBackgroundService<T>(
  config: BackgroundTaskConfig,
  task: (updateProgress: (desc: string, current?: number, total?: number) => Promise<void>) => Promise<T>
): Promise<T> {
  let result!: T;
  let hasResult = false;
  let taskError: unknown = null;

  try {
    const bgMod = await import('react-native-background-actions');
    const BackgroundService = bgMod?.default;
    if (BackgroundService && typeof BackgroundService.start === 'function') {
      await BackgroundService.start(
        async () => {
          try {
            result = await task(async (desc, current, total) => {
              await BackgroundService.updateNotification({
                taskDesc: desc,
                ...(typeof current === 'number' && typeof total === 'number'
                  ? { progressBar: { max: total, value: current, indeterminate: false } }
                  : {})
              }).catch(() => {});
            });
            hasResult = true;
          } catch (err) {
            taskError = err;
          } finally {
            await BackgroundService.stop().catch(() => {});
          }
        },
        {
          taskName: config.taskName,
          taskTitle: config.taskTitle,
          taskDesc: config.taskDesc,
          taskIcon: { name: 'ic_launcher', type: 'mipmap' },
          color: '#F3E700',
          progressBar: { max: 100, value: 0, indeterminate: config.indeterminate ?? true }
        }
      );

      if (taskError) throw taskError;
      if (hasResult) return result;
    }
  } catch (err) {
    if (taskError) throw taskError;
    console.warn('[BackgroundTask] Native background service unavailable, running in foreground:', err);
  }

  return task(async () => {});
}

let notificationHandlerInitialized = false;

/**
 * Sends a local notification on the device when a background process finishes.
 */
export async function sendCompletionNotification(title: string, body: string): Promise<void> {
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
    if (status !== 'granted') return;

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
