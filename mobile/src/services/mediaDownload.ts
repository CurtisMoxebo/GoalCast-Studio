import { Platform, ToastAndroid, Alert } from 'react-native';

export interface SaveMediaOptions {
  /** Local file:// URI or remote http(s):// URL */
  sourceUri: string;
  /** Desired filename including extension, e.g. "goalcast_video.mp4" */
  filename: string;
  /** 'video' | 'image' */
  mediaType: 'video' | 'image';
  /** Optional friendly label for success alert */
  label?: string;
}

export interface SaveMediaResult {
  saved: boolean;
  method: 'downloads' | 'gallery' | 'share' | 'cancelled' | 'failed';
  error?: string;
}

const SAVED_DOWNLOADS_DIR_FILE = 'goalcast_downloads_dir_uri.txt';

async function getSavedDownloadsDirUri(
  FileSystem: typeof import('expo-file-system/legacy')
): Promise<string | null> {
  try {
    if (!FileSystem.documentDirectory) return null;
    const path = `${FileSystem.documentDirectory}${SAVED_DOWNLOADS_DIR_FILE}`;
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return null;
    const uri = (await FileSystem.readAsStringAsync(path)).trim();
    return uri || null;
  } catch {
    return null;
  }
}

async function setSavedDownloadsDirUri(
  FileSystem: typeof import('expo-file-system/legacy'),
  uri: string | null
): Promise<void> {
  try {
    if (!FileSystem.documentDirectory) return;
    const path = `${FileSystem.documentDirectory}${SAVED_DOWNLOADS_DIR_FILE}`;
    if (!uri) {
      await FileSystem.deleteAsync(path, { idempotent: true });
    } else {
      await FileSystem.writeAsStringAsync(path, uri);
    }
  } catch {}
}

/**
 * Reliably downloads/saves a video or image to the device's Downloads folder (Android)
 * or Photos / Files (iOS).
 *
 * Android Strategy:
 * 1. Ensures a valid local file:// copy exists (downloads remote URL to cache first if needed).
 * 2. Saves directly to the device's Download folder via Android Storage Access Framework (SAF).
 *    Remembers the granted Download folder URI so after the first one-time confirmation,
 *    every subsequent download goes straight into Downloads with one tap.
 * 3. If the user cancels SAF or SAF is unavailable, falls back to Gallery (writeOnly MediaLibrary)
 *    and finally the native Share/Save sheet.
 */
export async function saveMediaToDevice(options: SaveMediaOptions): Promise<SaveMediaResult> {
  const { sourceUri, filename, mediaType, label } = options;
  const mimeType = mediaType === 'video' ? 'video/mp4' : 'image/png';
  const uti = mediaType === 'video' ? 'public.movie' : 'public.png';
  const friendlyLabel = label || (mediaType === 'video' ? 'Video' : 'Image');
  const cleanFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');

  const FileSystem = await import('expo-file-system/legacy');
  let localUri = sourceUri;
  let tempCacheUri: string | null = null;

  try {
    // 1. If remote URL, download to local cache first
    if (sourceUri.startsWith('http://') || sourceUri.startsWith('https://')) {
      const cacheTarget = `${FileSystem.cacheDirectory}dl_${Date.now()}_${cleanFilename}`;
      const dl = await FileSystem.downloadAsync(sourceUri, cacheTarget);
      if (dl.status < 200 || dl.status >= 300) {
        throw new Error(`Server returned HTTP ${dl.status} while downloading ${friendlyLabel.toLowerCase()}.`);
      }
      localUri = dl.uri;
      tempCacheUri = dl.uri;
    } else {
      const info = await FileSystem.getInfoAsync(localUri);
      if (!info.exists) {
        throw new Error(`Local ${friendlyLabel.toLowerCase()} file not found on device.`);
      }
    }

    // 2. Primary on Android: Save directly into the device's Download folder via SAF
    if (Platform.OS === 'android' && FileSystem.StorageAccessFramework) {
      const SAF = FileSystem.StorageAccessFramework;

      const writeToSafDir = async (directoryUri: string): Promise<boolean> => {
        const base64 = await FileSystem.readAsStringAsync(localUri, {
          encoding: FileSystem.EncodingType.Base64
        });
        const destUri = await SAF.createFileAsync(directoryUri, cleanFilename, mimeType);
        await FileSystem.writeAsStringAsync(destUri, base64, {
          encoding: FileSystem.EncodingType.Base64
        });
        return true;
      };

      // Try previously granted Download folder first (1-tap silent save)
      let dirUri = await getSavedDownloadsDirUri(FileSystem);
      if (dirUri) {
        try {
          await writeToSafDir(dirUri);
          try {
            ToastAndroid.show(`✅ ${friendlyLabel} saved to Downloads!`, ToastAndroid.LONG);
          } catch {}
          Alert.alert(
            `✅ ${friendlyLabel} Downloaded`,
            `${friendlyLabel} (${cleanFilename}) has been saved to your device's Downloads folder!`
          );
          return { saved: true, method: 'downloads' };
        } catch (cachedSafErr: any) {
          console.warn('[MediaDownload] Saved Downloads URI failed, re-requesting folder:', cachedSafErr?.message);
          await setSavedDownloadsDirUri(FileSystem, null);
          dirUri = null;
        }
      }

      // First-time grant: open Android's folder picker pre-targeted at the Download folder
      try {
        const initialDownloadsUri = SAF.getUriForDirectoryInRoot
          ? SAF.getUriForDirectoryInRoot('Download')
          : undefined;
        const safPerm = await SAF.requestDirectoryPermissionsAsync(initialDownloadsUri);
        if (safPerm.granted && safPerm.directoryUri) {
          await setSavedDownloadsDirUri(FileSystem, safPerm.directoryUri);
          await writeToSafDir(safPerm.directoryUri);
          try {
            ToastAndroid.show(`✅ ${friendlyLabel} saved to Downloads!`, ToastAndroid.LONG);
          } catch {}
          Alert.alert(
            `✅ ${friendlyLabel} Downloaded`,
            `${friendlyLabel} (${cleanFilename}) has been saved to your device's Downloads folder!`
          );
          return { saved: true, method: 'downloads' };
        }
      } catch (safErr: any) {
        console.warn('[MediaDownload] SAF Downloads save failed, trying Gallery fallback:', safErr?.message || safErr);
      }
    }

    // 3. iOS Primary / Android Fallback: Save to Gallery via MediaLibrary (writeOnly = true)
    try {
      const MediaLibrary = await import('expo-media-library');
      let hasWritePermission = false;

      try {
        const writePerm = await MediaLibrary.requestPermissionsAsync(true);
        hasWritePermission = writePerm.granted || writePerm.status === 'granted';
      } catch {
        const fullPerm = await MediaLibrary.requestPermissionsAsync();
        hasWritePermission = fullPerm.granted || fullPerm.status === 'granted';
      }

      if (hasWritePermission) {
        await MediaLibrary.saveToLibraryAsync(localUri);

        if (Platform.OS === 'android') {
          try {
            ToastAndroid.show(`✅ ${friendlyLabel} saved to your Gallery!`, ToastAndroid.LONG);
          } catch {}
        }
        Alert.alert(
          `✅ ${friendlyLabel} Saved`,
          `${friendlyLabel} has been saved to your device's Gallery / Photos!`
        );
        return { saved: true, method: 'gallery' };
      }
    } catch (mediaErr: any) {
      console.warn('[MediaDownload] MediaLibrary save failed, trying share sheet:', mediaErr?.message || mediaErr);
    }

    // 4. Final Fallback: Native Share / Save Sheet
    const Sharing = await import('expo-sharing');
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(localUri, {
        mimeType,
        dialogTitle: `Save ${friendlyLabel} to Device`,
        UTI: uti
      });
      return { saved: true, method: 'share' };
    }

    Alert.alert(
      'Permission Required',
      `Please allow folder or storage access to download the ${friendlyLabel.toLowerCase()}.`
    );
    return { saved: false, method: 'failed', error: 'Permission denied' };
  } catch (err: any) {
    console.warn('[MediaDownload] Download failed:', err);
    Alert.alert('Download Error', err?.message || `Could not save ${friendlyLabel.toLowerCase()} to device.`);
    return { saved: false, method: 'failed', error: err?.message };
  } finally {
    if (tempCacheUri) {
      FileSystem.deleteAsync(tempCacheUri, { idempotent: true }).catch(() => {});
    }
  }
}
