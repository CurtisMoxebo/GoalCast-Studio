import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  Switch,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Modal
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { THEME } from '../constants/theme';
import {
  PROD_API_HOST,
  LOCAL_DEV_FALLBACK,
  DEFAULT_THUMBNAIL_TIME_STR,
  DEFAULT_DESCRIPTION_TEMPLATE
} from '../constants/config';
import { mobileApi } from '../services/api';
import { deviceStorage } from '../services/deviceStorage';
import {
  cloudSettingsStore,
  getDriveEnvForApi,
  getDriveFolderDisplay
} from '../services/cloudSettingsStore';
import { sendCompletionNotification } from '../services/backgroundTaskService';
import {
  GlassCard,
  StudioButton,
  StatusBadge,
  MONO_FONT
} from '../components/ui/FloodlightUI';

export const SettingsScreen: React.FC = () => {
  const [apiUrl, setApiUrl] = useState(mobileApi.getBaseUrl());
  const [pingStatus, setPingStatus] = useState<'idle' | 'checking' | 'online' | 'offline'>('idle');
  const [pingLatencyMs, setPingLatencyMs] = useState<number | null>(null);
  const [pingMessage, setPingMessage] = useState<string>('');
  const [driveEnabled, setDriveEnabled] = useState(false);
  const [driveRefreshToken, setDriveRefreshToken] = useState<string | null>(null);
  const [driveEmail, setDriveEmail] = useState<string | null>(null);
  const [driveStatus, setDriveStatus] = useState<'idle' | 'checking' | 'connected' | 'disconnected' | 'unconfigured'>('idle');
  const [driveStatusMsg, setDriveStatusMsg] = useState<string>('');
  const [isAuthenticatingDrive, setIsAuthenticatingDrive] = useState(false);
  const [localFileCount, setLocalFileCount] = useState<number>(0);
  const [isMigrating, setIsMigrating] = useState(false);
  const [migrationCurrent, setMigrationCurrent] = useState(0);
  const [migrationTotal, setMigrationTotal] = useState(0);
  const [migrationFilename, setMigrationFilename] = useState('');
  const [defaultThumbnailTime, setDefaultThumbnailTime] = useState(DEFAULT_THUMBNAIL_TIME_STR);
  const [defaultDescription, setDefaultDescription] = useState(DEFAULT_DESCRIPTION_TEMPLATE);

  const refreshLocalAndDriveStatus = async (tokenOverride?: string | null, targetApiUrl?: string) => {
    try {
      const files = await deviceStorage.listSavedVideos();
      setLocalFileCount(files.length);
    } catch {
      setLocalFileCount(0);
    }

    const tokenToUse = tokenOverride !== undefined ? tokenOverride : driveRefreshToken;
    const env = getDriveEnvForApi(targetApiUrl || apiUrl);
    const folderLabel = getDriveFolderDisplay(targetApiUrl || apiUrl);

    setDriveStatus('checking');
    try {
      const st = await mobileApi.checkGoogleDriveStatus(tokenToUse, env);
      if (!st.configured) {
        setDriveStatus('unconfigured');
        setDriveStatusMsg(st.error || 'Google Drive OAuth not configured on backend.');
      } else if (st.connected) {
        setDriveStatus('connected');
        const countStr = typeof st.fileCount === 'number' ? ` (${st.fileCount} in Drive)` : '';
        setDriveStatusMsg(`Folder: ${st.folderPath}${countStr}`);
      } else {
        setDriveStatus('disconnected');
        setDriveStatusMsg(`Target folder: ${folderLabel} · Sign in to connect`);
      }
    } catch (err: any) {
      setDriveStatus('disconnected');
      setDriveStatusMsg(err?.message || 'Could not reach backend Google Drive endpoint');
    }
  };

  useEffect(() => {
    (async () => {
      const saved = await cloudSettingsStore.load();
      setDriveEnabled(saved.enabled);
      setDriveRefreshToken(saved.refreshToken);
      setDriveEmail(saved.email);
      await refreshLocalAndDriveStatus(saved.refreshToken);
    })();
  }, []);

  const migrateAllDeviceFilesToDrive = async (
    refreshToken: string
  ): Promise<{ migrated: number; failed: number }> => {
    const files = await deviceStorage.listSavedVideos();
    if (files.length === 0) {
      setLocalFileCount(0);
      return { migrated: 0, failed: 0 };
    }

    const env = getDriveEnvForApi(apiUrl);
    setIsMigrating(true);
    setMigrationCurrent(0);
    setMigrationTotal(files.length);
    setMigrationFilename('');
    let migrated = 0;
    let failed = 0;

    const runMigrationLoop = async (
      onNotify?: (current: number, total: number, filename: string) => Promise<void>
    ) => {
      for (let i = 0; i < files.length; i++) {
        const filename = files[i];
        setMigrationCurrent(i + 1);
        setMigrationFilename(filename);
        if (onNotify) {
          await onNotify(i + 1, files.length, filename).catch(() => {});
        }
        try {
          const uri = deviceStorage.getVideoUri(filename);
          await mobileApi.uploadLocalFileToGoogleDrive(refreshToken, uri, filename, env);
          await deviceStorage.deleteVideoFromDevice(filename);
          migrated++;
        } catch (err) {
          console.warn(`[Settings] Failed migrating ${filename} to Google Drive:`, err);
          failed++;
        }
      }
    };

    try {
      // Run inside an Android Foreground Service so uploads continue even if the user switches apps or locks the screen
      let ranInBackgroundService = false;
      try {
        const bgMod = await import('react-native-background-actions');
        const BackgroundService = bgMod?.default;
        if (BackgroundService && typeof BackgroundService.start === 'function') {
          ranInBackgroundService = true;
          await BackgroundService.start(
            async () => {
              await runMigrationLoop(async (current, total, filename) => {
                await BackgroundService.updateNotification({
                  taskDesc: `Moving ${current}/${total}: ${filename}`,
                  progressBar: { max: total, value: current, indeterminate: false }
                });
              });
              await BackgroundService.stop().catch(() => {});
            },
            {
              taskName: 'GoalCastDriveMigration',
              taskTitle: 'Moving Files to Google Drive',
              taskDesc: `Preparing ${files.length} file${files.length === 1 ? '' : 's'}...`,
              taskIcon: { name: 'ic_launcher', type: 'mipmap' },
              color: '#F3E700',
              progressBar: { max: files.length, value: 0, indeterminate: false }
            }
          );
        }
      } catch (bgErr: any) {
        console.warn('[Settings] Background service unavailable, running in foreground:', bgErr?.message || bgErr);
        ranInBackgroundService = false;
      }

      if (!ranInBackgroundService) {
        await runMigrationLoop();
      }
    } finally {
      setIsMigrating(false);
      setMigrationCurrent(0);
      setMigrationTotal(0);
      setMigrationFilename('');
      const remaining = await deviceStorage.listSavedVideos();
      setLocalFileCount(remaining.length);
      if (migrated > 0 || failed > 0) {
        sendCompletionNotification(
          'Google Drive Transfer Complete',
          failed === 0
            ? `Moved ${migrated} file${migrated === 1 ? '' : 's'} to Google Drive and cleared device storage.`
            : `Moved ${migrated} file${migrated === 1 ? '' : 's'} to Google Drive (${failed} failed).`
        ).catch(() => {});
      }
    }

    return { migrated, failed };
  };

  const signInWithGoogleDrive = async (): Promise<{ refreshToken: string; email: string | null } | null> => {
    setIsAuthenticatingDrive(true);
    try {
      const state = `gdrive_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const auth = await mobileApi.getGoogleDriveAuthUrl(state);
      if (!auth.configured || !auth.authUrl) {
        Alert.alert(
          'Google Drive Setup Required',
          auth.error || 'Set GOOGLE_DRIVE_CLIENT_ID & GOOGLE_DRIVE_CLIENT_SECRET (or YOUTUBE_CLIENT_ID/SECRET) in backend/.env.'
        );
        return null;
      }

      // 1. Prefer native Android/iOS Google account-picker modal when native module is available (EAS / Dev Build)
      if (auth.webClientId) {
        try {
          const googleSignInMod = await import('@react-native-google-signin/google-signin');
          const { GoogleSignin } = googleSignInMod;
          if (GoogleSignin && typeof GoogleSignin.configure === 'function') {
            GoogleSignin.configure({
              webClientId: auth.webClientId,
              offlineAccess: true,
              forceCodeForRefreshToken: true,
              scopes: ['https://www.googleapis.com/auth/drive.file']
            });
            await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
            // Revoke/sign out first so Google always shows the account picker and requests the drive.file scope fresh
            await GoogleSignin.revokeAccess().catch(() => {});
            await GoogleSignin.signOut().catch(() => {});
            const response: any = await GoogleSignin.signIn();
            if (response?.type === 'cancelled') {
              return null;
            }
            const serverAuthCode: string | undefined =
              response?.data?.serverAuthCode || response?.serverAuthCode;
            const userEmail: string | null =
              response?.data?.user?.email || response?.user?.email || null;

            if (serverAuthCode) {
              const exchanged = await mobileApi.exchangeGoogleDriveCode(serverAuthCode);
              return {
                refreshToken: exchanged.refreshToken,
                email: exchanged.email || userEmail
              };
            }
          }
        } catch (nativeErr: any) {
          const code = String(nativeErr?.code || '');
          // User explicitly cancelled the native modal
          if (code === 'SIGN_IN_CANCELLED' || code === '12501') {
            return null;
          }
          // Fall back to browser OAuth when running in Expo Go or when native Play Services sign-in isn't linked yet
          console.warn('[Settings] Native Google Sign-In unavailable, falling back to browser OAuth:', nativeErr?.message || nativeErr);
        }
      }

      // 2. Fallback: Open Google OAuth consent screen in browser
      await WebBrowser.openBrowserAsync(auth.authUrl);

      // Poll backend for the completed OAuth callback token (up to ~10 seconds after returning)
      for (let attempt = 0; attempt < 10; attempt++) {
        const polled = await mobileApi.pollGoogleDriveAuth(state);
        if (polled.ready && polled.refreshToken) {
          return {
            refreshToken: polled.refreshToken,
            email: polled.email ?? null
          };
        }
        await new Promise((r) => setTimeout(r, 1000));
      }

      Alert.alert(
        'Sign-In Incomplete',
        'Google Drive sign-in was cancelled or did not finish. Please try again.'
      );
      return null;
    } catch (err: any) {
      Alert.alert('Google Drive Sign-In Error', err?.message || 'Could not complete Google Drive sign-in.');
      return null;
    } finally {
      setIsAuthenticatingDrive(false);
    }
  };

  const enableDriveCloudOnlyWithToken = async (token: string, email: string | null) => {
    const env = getDriveEnvForApi(apiUrl);
    const folderLabel = getDriveFolderDisplay(apiUrl);
    const st = await mobileApi.checkGoogleDriveStatus(token, env);
    if (!st.connected) {
      Alert.alert('Google Drive Connection Failed', st.error || 'Please sign in again.');
      return;
    }

    const { migrated, failed } = await migrateAllDeviceFilesToDrive(token);
    setDriveRefreshToken(token);
    setDriveEmail(email);
    setDriveEnabled(true);
    await cloudSettingsStore.save({
      enabled: true,
      refreshToken: token,
      email
    });
    await refreshLocalAndDriveStatus(token);

    if (migrated > 0 || failed > 0) {
      Alert.alert(
        'Google Drive Storage Enabled',
        failed === 0
          ? `Moved ${migrated} file${migrated === 1 ? '' : 's'} to ${folderLabel} and cleared device storage. All future media will be stored in your Google Drive only.`
          : `Moved ${migrated} file${migrated === 1 ? '' : 's'} to Google Drive (${failed} failed and remained on device).`
      );
    } else {
      Alert.alert(
        'Google Drive Storage Enabled',
        `All future videos will be stored in ${folderLabel} in your Google Drive with zero local device storage.`
      );
    }
  };

  const handleToggleDrive = async (nextVal: boolean) => {
    if (!nextVal) {
      setDriveEnabled(false);
      await cloudSettingsStore.save({ enabled: false });
      return;
    }

    if (!driveRefreshToken) {
      const signedIn = await signInWithGoogleDrive();
      if (!signedIn) return;
      await enableDriveCloudOnlyWithToken(signedIn.refreshToken, signedIn.email);
      return;
    }

    await enableDriveCloudOnlyWithToken(driveRefreshToken, driveEmail);
  };

  const handleDisconnectDrive = () => {
    Alert.alert(
      'Disconnect Google Drive',
      'Turn off Google Drive cloud-only storage and sign out of your Google account on this device?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            await cloudSettingsStore.clearAccount();
            setDriveEnabled(false);
            setDriveRefreshToken(null);
            setDriveEmail(null);
            await refreshLocalAndDriveStatus(null);
          }
        }
      ]
    );
  };

  const handleSave = async () => {
    mobileApi.setBaseUrl(apiUrl);
    await cloudSettingsStore.save({ enabled: driveEnabled });
    await refreshLocalAndDriveStatus(driveRefreshToken, apiUrl);
    Alert.alert('Settings Saved', 'Your studio preferences and Google Drive settings have been updated.');
  };

  const handleTestConnection = async () => {
    mobileApi.setBaseUrl(apiUrl);
    setPingStatus('checking');
    const started = Date.now();
    const res = await mobileApi.checkHealth();
    const elapsed = Math.max(1, Date.now() - started);
    if (res.ok) {
      setPingStatus('online');
      setPingLatencyMs(elapsed);
      setPingMessage(`Connected to server (HTTP 200 · ${elapsed}ms)`);
    } else {
      setPingStatus('offline');
      setPingLatencyMs(null);
      setPingMessage(res.error || 'Connection failed');
    }
  };

  const statusTone =
    pingStatus === 'online'
      ? 'success'
      : pingStatus === 'offline'
        ? 'error'
        : pingStatus === 'checking'
          ? 'warning'
          : 'neutral';

  const statusLabel =
    pingStatus === 'checking'
      ? 'CHECKING...'
      : pingStatus === 'online'
        ? `ONLINE${pingLatencyMs ? ` · ${pingLatencyMs}ms` : ''}`
        : pingStatus === 'offline'
          ? 'OFFLINE'
          : 'READY';

  return (
    <View style={styles.screen}>

      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.pageTitle}>SETTINGS & DIAGNOSTICS</Text>

        {/* 1. Backend Server Connection (Mockup 18) */}
        <GlassCard style={styles.sectionCard}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Backend Server Connection</Text>
            <StatusBadge label={statusLabel} tone={statusTone} dot mono />
          </View>

          <View style={styles.presetGrid}>
            <TouchableOpacity
              style={[
                styles.presetBtn,
                apiUrl === PROD_API_HOST && styles.presetBtnActive
              ]}
              onPress={() => {
                setApiUrl(PROD_API_HOST);
                mobileApi.setBaseUrl(PROD_API_HOST);
                refreshLocalAndDriveStatus(driveRefreshToken, PROD_API_HOST);
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.presetBtnText,
                  apiUrl === PROD_API_HOST && styles.presetBtnTextActive
                ]}
              >
                Production Cloud
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.presetBtn,
                apiUrl === LOCAL_DEV_FALLBACK && styles.presetBtnActive
              ]}
              onPress={() => {
                setApiUrl(LOCAL_DEV_FALLBACK);
                mobileApi.setBaseUrl(LOCAL_DEV_FALLBACK);
                refreshLocalAndDriveStatus(driveRefreshToken, LOCAL_DEV_FALLBACK);
              }}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.presetBtnText,
                  apiUrl === LOCAL_DEV_FALLBACK && styles.presetBtnTextActive
                ]}
              >
                Local Wi-Fi Dev
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Backend API URL</Text>
            <TextInput
              style={styles.monoInput}
              value={apiUrl}
              onChangeText={setApiUrl}
              placeholder="https://goalcast-zone-api.moxebocurtis.com"
              placeholderTextColor={THEME.colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <StudioButton
            label="Test Live Connectivity"
            icon="pulse-outline"
            variant="secondary"
            loading={pingStatus === 'checking'}
            onPress={handleTestConnection}
          />

          {pingMessage ? (
            <Text
              style={[
                styles.pingResult,
                { color: pingStatus === 'online' ? THEME.colors.success : THEME.colors.error }
              ]}
            >
              {pingMessage}
            </Text>
          ) : null}
        </GlassCard>

        {/* 2. Generation Defaults */}
        <GlassCard style={styles.sectionCard}>
          <Text style={styles.cardTitle}>Generation Defaults</Text>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Default Cover Thumbnail Timestamp</Text>
            <TextInput
              style={styles.monoInput}
              value={defaultThumbnailTime}
              onChangeText={setDefaultThumbnailTime}
              placeholder="00:05"
              placeholderTextColor={THEME.colors.textMuted}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Default Social Caption Template</Text>
            <TextInput
              style={[styles.bodyInput, styles.textArea]}
              multiline
              numberOfLines={3}
              value={defaultDescription}
              onChangeText={setDefaultDescription}
              placeholderTextColor={THEME.colors.textMuted}
            />
          </View>
        </GlassCard>

        {/* 3. Google Drive (Per-User Cloud-Only Storage) */}
        <GlassCard style={styles.sectionCard}>
          <View style={styles.cardHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.cardTitle}>Google Drive Storage</Text>
              <Text style={styles.cardSub}>
                Store videos in your own Google Drive — zero local device storage
              </Text>
            </View>
            <Switch
              value={driveEnabled}
              onValueChange={handleToggleDrive}
              disabled={isMigrating || isAuthenticatingDrive}
              trackColor={{ false: THEME.colors.surfaceHighest, true: THEME.colors.primary }}
              thumbColor={driveEnabled ? THEME.colors.onPrimary : THEME.colors.textSecondary}
            />
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.cardHeader}>
              <Text style={styles.fieldLabel}>
                {driveEmail ? `Account: ${driveEmail}` : 'Google Account'}
              </Text>
              <StatusBadge
                label={
                  driveStatus === 'connected'
                    ? 'CONNECTED'
                    : driveStatus === 'checking'
                    ? 'CHECKING...'
                    : driveStatus === 'unconfigured'
                    ? 'NOT CONFIGURED'
                    : 'SIGN IN'
                }
                tone={
                  driveStatus === 'connected'
                    ? 'success'
                    : driveStatus === 'checking'
                    ? 'warning'
                    : 'neutral'
                }
                dot
                mono
              />
            </View>
            <Text style={styles.monoInput}>{getDriveFolderDisplay(apiUrl)}</Text>
          </View>

          {driveStatusMsg ? (
            <Text
              style={[
                styles.pingResult,
                { color: driveStatus === 'connected' ? THEME.colors.success : THEME.colors.textSecondary }
              ]}
            >
              {driveStatusMsg} · {localFileCount} file{localFileCount === 1 ? '' : 's'} on device
            </Text>
          ) : null}

          {!driveRefreshToken ? (
            <StudioButton
              label="Sign in with Google Drive"
              icon="logo-google"
              variant="secondary"
              compact
              loading={isAuthenticatingDrive}
              onPress={async () => {
                const signedIn = await signInWithGoogleDrive();
                if (signedIn) {
                  await enableDriveCloudOnlyWithToken(signedIn.refreshToken, signedIn.email);
                }
              }}
            />
          ) : (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {driveEnabled && localFileCount > 0 && !isMigrating && (
                <View style={{ flex: 1 }}>
                  <StudioButton
                    label={`Move ${localFileCount} File${localFileCount === 1 ? '' : 's'} to Drive`}
                    icon="cloud-upload-outline"
                    variant="secondary"
                    compact
                    onPress={async () => {
                      const { migrated, failed } = await migrateAllDeviceFilesToDrive(driveRefreshToken);
                      await refreshLocalAndDriveStatus(driveRefreshToken);
                      Alert.alert(
                        'Migration Complete',
                        `Moved ${migrated} file${migrated === 1 ? '' : 's'} to Google Drive${
                          failed > 0 ? ` (${failed} failed)` : ' and cleared device storage.'
                        }`
                      );
                    }}
                  />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <StudioButton
                  label="Disconnect Drive"
                  icon="log-out-outline"
                  variant="secondary"
                  compact
                  disabled={isMigrating}
                  onPress={handleDisconnectDrive}
                />
              </View>
            </View>
          )}

        </GlassCard>

        <StudioButton
          label="Save Preferences"
          icon="checkmark-circle-outline"
          variant="primary"
          onPress={handleSave}
        />
      </ScrollView>

      {/* Non-dismissible Migration Progress Modal */}
      <Modal
        visible={isMigrating}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          // Intentionally non-dismissible while files are being moved to Google Drive
        }}
      >
        <View style={styles.migrationBackdrop}>
          <View style={styles.migrationCard}>
            <ActivityIndicator size="large" color={THEME.colors.primary} />
            <Text style={styles.migrationTitle}>Moving Files to Google Drive</Text>
            <Text style={styles.migrationSub}>
              Uploading to {getDriveFolderDisplay(apiUrl)} and clearing device storage...
            </Text>

            <View style={styles.migrationBarTrack}>
              <View
                style={[
                  styles.migrationBarFill,
                  {
                    width: `${
                      migrationTotal > 0
                        ? Math.min(100, Math.round((migrationCurrent / migrationTotal) * 100))
                        : 0
                    }%`
                  }
                ]}
              />
            </View>

            <Text style={styles.migrationCounter}>
              {migrationCurrent} / {migrationTotal} files (
              {migrationTotal > 0 ? Math.round((migrationCurrent / migrationTotal) * 100) : 0}%)
            </Text>

            {migrationFilename ? (
              <Text style={styles.migrationFilename} numberOfLines={1} ellipsizeMode="middle">
                {migrationFilename}
              </Text>
            ) : null}

            <Text style={styles.migrationHint}>
              Transfer continues in the background if you switch apps.
            </Text>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent'
  },
  migrationBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 10, 18, 0.86)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24
  },
  migrationCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: THEME.borderRadius.xl,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    padding: 24,
    alignItems: 'center',
    gap: 12
  },
  migrationTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: THEME.colors.textPrimary,
    textAlign: 'center'
  },
  migrationSub: {
    fontSize: 13,
    color: THEME.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18
  },
  migrationBarTrack: {
    width: '100%',
    height: 8,
    borderRadius: 999,
    backgroundColor: THEME.colors.surfaceHighest,
    overflow: 'hidden',
    marginTop: 4
  },
  migrationBarFill: {
    height: '100%',
    backgroundColor: THEME.colors.primary,
    borderRadius: 999
  },
  migrationCounter: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    color: THEME.colors.primary
  },
  migrationFilename: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted,
    maxWidth: '100%'
  },
  migrationHint: {
    fontSize: 12,
    color: THEME.colors.textMuted,
    textAlign: 'center',
    marginTop: 4
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 112,
    gap: 16
  },
  pageTitle: {
    fontSize: 25,
    fontWeight: '900',
    letterSpacing: 0.5,
    color: THEME.colors.textPrimary
  },
  sectionCard: {
    gap: 12
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  cardSub: {
    fontSize: 12,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  presetGrid: {
    flexDirection: 'row',
    gap: 8
  },
  presetBtn: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center'
  },
  presetBtnActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  presetBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  presetBtnTextActive: {
    color: THEME.colors.onPrimary
  },
  fieldGroup: {
    gap: 6
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary,
    letterSpacing: 0.3
  },
  monoInput: {
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: THEME.colors.textPrimary,
    fontFamily: MONO_FONT,
    fontSize: 13
  },
  bodyInput: {
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: THEME.colors.textPrimary,
    fontSize: 13
  },
  textArea: {
    minHeight: 74,
    textAlignVertical: 'top'
  },
  pingResult: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center'
  },
  providerGrid: {
    flexDirection: 'row',
    gap: 8
  },
  providerChip: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingVertical: 10,
    alignItems: 'center'
  },
  providerChipActive: {
    backgroundColor: THEME.colors.primaryContainer,
    borderColor: THEME.colors.primaryBorder
  },
  providerChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  providerChipTextActive: {
    color: THEME.colors.onPrimaryContainer
  }
});
