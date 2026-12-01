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
  method: 'gallery' | 'saf' | 'share' | 'cancelled' | 'failed';
  error?: string;
}

/**
 * Reliably downloads/saves a video or image to the user's device Gallery / Downloads.
 *
 * Strategy:
 * 1. Ensures a valid local file:// copy exists (downloads remote URL to cache first if needed).
 * 2. Uses expo-media-library with writeOnly=true + saveToLibraryAsync() so Android 10-15
 *    scoped storage saves directly into Gallery/Movies/Pictures without requiring READ_MEDIA_AUDIO
 *    or failing on getAlbumAsync/createAlbumAsync permission checks.
 * 3. On Android, if MediaLibrary fails or is denied, falls back to Storage Access Framework (SAF)
 *    so the user can save directly into their Downloads/Movies folder.
 * 4. Final fallback: opens the native Share/Save sheet via expo-sharing.
 */
export async function saveMediaToDevice(options: SaveMediaOptions): Promise<SaveMediaResult> {
  const { sourceUri, filename, mediaType, label } = options;
  const mimeType = mediaType === 'video' ? 'video/mp4' : 'image/png';
  const uti = mediaType === 'video' ? 'public.movie' : 'public.png';
  const friendlyLabel = label || (mediaType === 'video' ? 'Video' : 'Image');

  const FileSystem = await import('expo-file-system/legacy');
  let localUri = sourceUri;
  let tempCacheUri: string | null = null;

  try {
    // 1. If remote URL, download to local cache first
    if (sourceUri.startsWith('http://') || sourceUri.startsWith('https://')) {
      const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      const cacheTarget = `${FileSystem.cacheDirectory}dl_${Date.now()}_${safeName}`;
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

    // 2. Primary: Save directly to Gallery via MediaLibrary (writeOnly = true for Android 10-15 compatibility)
    try {
      const MediaLibrary = await import('expo-media-library');
      let hasWritePermission = false;

      try {
        const writePerm = await MediaLibrary.requestPermissionsAsync(true);
        hasWritePermission = writePerm.granted || writePerm.status === 'granted';
      } catch {
        // Fallback for older Expo / iOS builds if writeOnly arg isn't supported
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
          `${friendlyLabel} has been saved directly to your device's Gallery / Photos!`
        );
        return { saved: true, method: 'gallery' };
      }
    } catch (mediaErr: any) {
      console.warn('[MediaDownload] MediaLibrary save failed, trying fallback:', mediaErr?.message || mediaErr);
    }

    // 3. Android Fallback: Save directly to a chosen folder (e.g. Downloads) via Storage Access Framework
    if (Platform.OS === 'android' && FileSystem.StorageAccessFramework) {
      try {
        const safPerm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (safPerm.granted && safPerm.directoryUri) {
          const base64 = await FileSystem.readAsStringAsync(localUri, {
            encoding: FileSystem.EncodingType.Base64
          });
          const destUri = await FileSystem.StorageAccessFramework.createFileAsync(
            safPerm.directoryUri,
            filename,
            mimeType
          );
          await FileSystem.writeAsStringAsync(destUri, base64, {
            encoding: FileSystem.EncodingType.Base64
          });

          try {
            ToastAndroid.show(`✅ ${friendlyLabel} saved to device!`, ToastAndroid.LONG);
          } catch {}
          Alert.alert(`✅ ${friendlyLabel} Saved`, `${friendlyLabel} has been saved to your chosen folder!`);
          return { saved: true, method: 'saf' };
        }
      } catch (safErr: any) {
        console.warn('[MediaDownload] SAF save failed, trying native share sheet:', safErr?.message || safErr);
      }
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
      `Please allow media/storage permission in your phone settings to save the ${friendlyLabel.toLowerCase()}.`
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
