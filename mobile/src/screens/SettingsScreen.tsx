import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Switch,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert
} from 'react-native';
import { THEME } from '../constants/theme';
import {
  PROD_API_HOST,
  LOCAL_DEV_FALLBACK,
  DEFAULT_THUMBNAIL_TIME_STR,
  DEFAULT_DESCRIPTION_TEMPLATE
} from '../constants/config';
import { mobileApi } from '../services/api';
import {
  StudioHeader,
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
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(false);
  const [cloudProvider, setCloudProvider] = useState('AWS S3');
  const [defaultThumbnailTime, setDefaultThumbnailTime] = useState(DEFAULT_THUMBNAIL_TIME_STR);
  const [defaultDescription, setDefaultDescription] = useState(DEFAULT_DESCRIPTION_TEMPLATE);

  const handleSave = () => {
    mobileApi.setBaseUrl(apiUrl);
    Alert.alert('Settings Saved', 'Your studio preferences and API server URL have been updated.');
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
      <StudioHeader online={pingStatus !== 'offline'} />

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

        {/* 3. Cloud Backup & Sync */}
        <GlassCard style={styles.sectionCard}>
          <View style={styles.cardHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.cardTitle}>Cloud Backup & Sync</Text>
              <Text style={styles.cardSub}>Auto-sync rendered reels and history</Text>
            </View>
            <Switch
              value={cloudSyncEnabled}
              onValueChange={setCloudSyncEnabled}
              trackColor={{ false: THEME.colors.surfaceHighest, true: THEME.colors.primary }}
              thumbColor={cloudSyncEnabled ? THEME.colors.onPrimary : THEME.colors.textSecondary}
            />
          </View>

          <View style={styles.providerGrid}>
            {['AWS S3', 'GCS', 'R2'].map((provider) => {
              const isSelected = cloudProvider === provider;
              return (
                <TouchableOpacity
                  key={provider}
                  style={[styles.providerChip, isSelected && styles.providerChipActive]}
                  onPress={() => setCloudProvider(provider)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[styles.providerChipText, isSelected && styles.providerChipTextActive]}
                  >
                    {provider}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </GlassCard>

        <StudioButton
          label="Save Preferences"
          icon="checkmark-circle-outline"
          variant="primary"
          onPress={handleSave}
        />
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent'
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
