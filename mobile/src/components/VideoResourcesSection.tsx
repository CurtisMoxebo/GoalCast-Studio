import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Modal,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useVideoPlayer, VideoView } from 'expo-video';
import { THEME } from '../constants/theme';
import { GlassCard, StudioButton, MONO_FONT } from './ui/FloodlightUI';
import { mobileApi } from '../services/api';
import type { MediaAsset } from '../types';

type ResourceTab = 'video' | 'audio';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function defaultLabelFromFilename(filename: string): string {
  return filename
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

const ResourceVideoPreviewPlayer: React.FC<{ streamUrl: string }> = ({ streamUrl }) => {
  const player = useVideoPlayer(streamUrl, (p) => {
    p.loop = true;
    p.play();
  });

  useEffect(() => {
    return () => {
      try {
        player.pause();
      } catch {}
    };
  }, [player]);

  return (
    <View style={styles.videoPreviewFrame}>
      <VideoView
        player={player}
        style={styles.videoPreviewView}
        nativeControls={true}
        contentFit="cover"
        surfaceType={Platform.OS === 'android' ? 'textureView' : undefined}
      />
    </View>
  );
};

const ResourceAudioPreviewPlayer: React.FC<{ streamUrl: string }> = ({ streamUrl }) => {
  const player = useVideoPlayer(streamUrl, (p) => {
    p.loop = true;
    p.play();
  });

  useEffect(() => {
    return () => {
      try {
        player.pause();
      } catch {}
    };
  }, [player]);

  return null;
};

export const VideoResourcesSection: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ResourceTab>('video');
  const [videos, setVideos] = useState<MediaAsset[]>([]);
  const [audios, setAudios] = useState<MediaAsset[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  // Preview state
  const [previewVideoAsset, setPreviewVideoAsset] = useState<MediaAsset | null>(null);
  const [playingAudioFilename, setPlayingAudioFilename] = useState<string | null>(null);

  // Add resource modal (after picking file, user can customize name before upload)
  const [pendingUpload, setPendingUpload] = useState<{
    type: ResourceTab;
    uri: string;
    filename: string;
    name: string;
  } | null>(null);

  // Rename resource modal
  const [renameTarget, setRenameTarget] = useState<{
    type: ResourceTab;
    asset: MediaAsset;
    name: string;
  } | null>(null);
  const [isSavingRename, setIsSavingRename] = useState(false);

  const loadResources = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await mobileApi.fetchMediaAssets();
      setVideos(res.backgroundVideos || []);
      setAudios(res.backgroundAudio || []);
    } catch (err: any) {
      console.warn('[VideoResourcesSection] Failed to load resources:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadResources();
    const unsub = mobileApi.onMediaAssetsChanged(loadResources);
    return unsub;
  }, [loadResources]);

  const handlePickNewResource = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: activeTab === 'video' ? ['video/*'] : ['audio/*'],
        copyToCacheDirectory: true,
        multiple: false
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const file = result.assets[0];
      const rawName = file.name || (activeTab === 'video' ? 'background.mp4' : 'track.mp3');
      setPendingUpload({
        type: activeTab,
        uri: file.uri,
        filename: rawName,
        name: defaultLabelFromFilename(rawName) || rawName
      });
    } catch (err: any) {
      Alert.alert('File Picker Error', err?.message || 'Could not select file.');
    }
  };

  const handleConfirmUpload = async () => {
    if (!pendingUpload) return;
    const cleanedName = pendingUpload.name.trim();
    if (!cleanedName) {
      Alert.alert('Name Required', 'Please enter a name for this resource.');
      return;
    }

    setIsUploading(true);
    try {
      await mobileApi.uploadServerResource(
        pendingUpload.type,
        pendingUpload.uri,
        pendingUpload.filename,
        cleanedName
      );
      setPendingUpload(null);
      await loadResources();
      Alert.alert(
        'Resource Added',
        `"${cleanedName}" has been uploaded to your server and is now available in Video Settings.`
      );
    } catch (err: any) {
      Alert.alert('Upload Failed', err?.message || 'Could not upload resource to server.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleConfirmRename = async () => {
    if (!renameTarget) return;
    const cleaned = renameTarget.name.trim();
    if (!cleaned) {
      Alert.alert('Name Required', 'Please enter a valid resource name.');
      return;
    }

    setIsSavingRename(true);
    try {
      await mobileApi.renameServerResource(
        renameTarget.type,
        renameTarget.asset.filename,
        cleaned
      );
      setRenameTarget(null);
      await loadResources();
    } catch (err: any) {
      Alert.alert('Rename Failed', err?.message || 'Could not rename resource.');
    } finally {
      setIsSavingRename(false);
    }
  };

  const handleDelete = (type: ResourceTab, asset: MediaAsset) => {
    Alert.alert(
      'Delete Resource',
      `Delete "${asset.name}" permanently from your server?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await mobileApi.deleteServerResource(type, asset.filename);
              await loadResources();
            } catch (err: any) {
              Alert.alert('Delete Failed', err?.message || 'Could not delete resource.');
            }
          }
        }
      ]
    );
  };

  const list = activeTab === 'video' ? videos : audios;

  return (
    <GlassCard style={styles.sectionCard}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>Video Resources</Text>
          <Text style={styles.cardSub}>
            Manage server background videos & audio used for generation
          </Text>
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={loadResources}
          disabled={isLoading}
          activeOpacity={0.8}
        >
          {isLoading ? (
            <ActivityIndicator size="small" color={THEME.colors.primary} />
          ) : (
            <Ionicons name="refresh" size={17} color={THEME.colors.textSecondary} />
          )}
        </TouchableOpacity>
      </View>

      {/* Video / Audio Toggle Tabs */}
      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'video' && styles.tabBtnActive]}
          onPress={() => {
            setPlayingAudioFilename(null);
            setActiveTab('video');
          }}
          activeOpacity={0.8}
        >
          <Ionicons
            name="film-outline"
            size={15}
            color={activeTab === 'video' ? THEME.colors.onPrimary : THEME.colors.textSecondary}
          />
          <Text style={[styles.tabText, activeTab === 'video' && styles.tabTextActive]}>
            Videos ({videos.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'audio' && styles.tabBtnActive]}
          onPress={() => setActiveTab('audio')}
          activeOpacity={0.8}
        >
          <Ionicons
            name="musical-notes-outline"
            size={15}
            color={activeTab === 'audio' ? THEME.colors.onPrimary : THEME.colors.textSecondary}
          />
          <Text style={[styles.tabText, activeTab === 'audio' && styles.tabTextActive]}>
            Audio ({audios.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Resource List */}
      {isLoading && list.length === 0 ? (
        <View style={styles.emptyBox}>
          <ActivityIndicator size="small" color={THEME.colors.primary} />
        </View>
      ) : list.length === 0 ? (
        <Text style={styles.emptyText}>
          No {activeTab === 'video' ? 'background videos' : 'background audio tracks'} on server yet.
        </Text>
      ) : (
        <View style={styles.list}>
          {list.map((asset) => {
            const sizeLabel = formatBytes(asset.sizeBytes);
            const isPlayingAudio =
              activeTab === 'audio' && playingAudioFilename === asset.filename;
            const handlePreview = () => {
              if (activeTab === 'video') {
                setPlayingAudioFilename(null);
                setPreviewVideoAsset(asset);
              } else {
                setPlayingAudioFilename((prev) =>
                  prev === asset.filename ? null : asset.filename
                );
              }
            };
            return (
              <View
                key={asset.filename}
                style={[styles.resourceRow, isPlayingAudio && styles.resourceRowPlaying]}
              >
                <TouchableOpacity
                  style={styles.resourceMainTouch}
                  onPress={handlePreview}
                  activeOpacity={0.75}
                >
                  <View style={styles.resourceIconBox}>
                    <Ionicons
                      name={activeTab === 'video' ? 'film-outline' : 'musical-note-outline'}
                      size={18}
                      color={THEME.colors.primary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.resourceName} numberOfLines={1}>
                      {asset.name}
                    </Text>
                    <Text style={styles.resourceMeta} numberOfLines={1}>
                      {isPlayingAudio ? 'Playing preview...' : asset.filename}
                      {!isPlayingAudio && sizeLabel ? ` · ${sizeLabel}` : ''}
                    </Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, isPlayingAudio && styles.actionBtnActive]}
                  onPress={handlePreview}
                  activeOpacity={0.75}
                >
                  <Ionicons
                    name={isPlayingAudio ? 'stop' : 'play'}
                    size={15}
                    color={isPlayingAudio ? THEME.colors.onPrimary : THEME.colors.primary}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() =>
                    setRenameTarget({ type: activeTab, asset, name: asset.name })
                  }
                  activeOpacity={0.75}
                >
                  <Ionicons name="pencil-outline" size={16} color={THEME.colors.textSecondary} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => {
                    if (playingAudioFilename === asset.filename) {
                      setPlayingAudioFilename(null);
                    }
                    handleDelete(activeTab, asset);
                  }}
                  activeOpacity={0.75}
                >
                  <Ionicons name="trash-outline" size={16} color={THEME.colors.error} />
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      )}

      <StudioButton
        label={activeTab === 'video' ? 'Add Background Video' : 'Add Background Audio'}
        icon="cloud-upload-outline"
        variant="secondary"
        compact
        onPress={handlePickNewResource}
      />

      {/* Inline Headless Audio Preview Player */}
      {playingAudioFilename ? (
        <ResourceAudioPreviewPlayer
          key={playingAudioFilename}
          streamUrl={mobileApi.getMediaAssetUrl(playingAudioFilename)}
        />
      ) : null}

      {/* Background Video Preview Modal */}
      <Modal
        visible={Boolean(previewVideoAsset)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewVideoAsset(null)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setPreviewVideoAsset(null)}
        >
          <Pressable style={styles.videoPreviewCard} onPress={() => {}}>
            <View style={styles.videoPreviewHeader}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {previewVideoAsset?.name || 'VIDEO PREVIEW'}
              </Text>
              <TouchableOpacity
                onPress={() => setPreviewVideoAsset(null)}
                style={styles.actionBtn}
              >
                <Ionicons name="close" size={18} color={THEME.colors.textPrimary} />
              </TouchableOpacity>
            </View>
            {previewVideoAsset ? (
              <ResourceVideoPreviewPlayer
                key={previewVideoAsset.filename}
                streamUrl={mobileApi.getMediaAssetUrl(previewVideoAsset.filename)}
              />
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Upload New Resource Name Modal */}
      <Modal
        visible={Boolean(pendingUpload)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isUploading) setPendingUpload(null);
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            if (!isUploading) setPendingUpload(null);
          }}
        >
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>
              {pendingUpload?.type === 'video' ? 'ADD BACKGROUND VIDEO' : 'ADD BACKGROUND AUDIO'}
            </Text>
            <Text style={styles.modalFileHint} numberOfLines={1}>
              File: {pendingUpload?.filename}
            </Text>
            <TextInput
              style={styles.modalInput}
              value={pendingUpload?.name || ''}
              onChangeText={(txt) =>
                setPendingUpload((prev) => (prev ? { ...prev, name: txt } : null))
              }
              placeholder="Display name"
              placeholderTextColor={THEME.colors.textMuted}
              editable={!isUploading}
            />
            <View style={styles.modalActions}>
              <View style={{ flex: 1 }}>
                <StudioButton
                  label="Cancel"
                  variant="secondary"
                  compact
                  disabled={isUploading}
                  onPress={() => setPendingUpload(null)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <StudioButton
                  label="Upload"
                  icon="cloud-upload-outline"
                  variant="primary"
                  compact
                  loading={isUploading}
                  onPress={handleConfirmUpload}
                />
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Rename Resource Modal */}
      <Modal
        visible={Boolean(renameTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSavingRename) setRenameTarget(null);
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            if (!isSavingRename) setRenameTarget(null);
          }}
        >
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>RENAME RESOURCE</Text>
            <Text style={styles.modalFileHint} numberOfLines={1}>
              {renameTarget?.asset.filename}
            </Text>
            <TextInput
              style={styles.modalInput}
              value={renameTarget?.name || ''}
              onChangeText={(txt) =>
                setRenameTarget((prev) => (prev ? { ...prev, name: txt } : null))
              }
              placeholder="Enter new name"
              placeholderTextColor={THEME.colors.textMuted}
              editable={!isSavingRename}
              autoFocus
            />
            <View style={styles.modalActions}>
              <View style={{ flex: 1 }}>
                <StudioButton
                  label="Cancel"
                  variant="secondary"
                  compact
                  disabled={isSavingRename}
                  onPress={() => setRenameTarget(null)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <StudioButton
                  label="Save"
                  icon="checkmark-outline"
                  variant="primary"
                  compact
                  loading={isSavingRename}
                  onPress={handleConfirmRename}
                />
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </GlassCard>
  );
};

const styles = StyleSheet.create({
  sectionCard: {
    padding: 16,
    gap: 12
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  cardSub: {
    fontSize: 12,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    justifyContent: 'center',
    alignItems: 'center'
  },
  tabRow: {
    flexDirection: 'row',
    gap: 8
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  tabBtnActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  tabText: {
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.textSecondary
  },
  tabTextActive: {
    color: THEME.colors.onPrimary
  },
  emptyBox: {
    paddingVertical: 16,
    alignItems: 'center'
  },
  emptyText: {
    fontSize: 12,
    color: THEME.colors.textMuted,
    textAlign: 'center',
    paddingVertical: 12
  },
  list: {
    gap: 8
  },
  resourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  resourceRowPlaying: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(243, 231, 0, 0.08)'
  },
  resourceMainTouch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  actionBtnActive: {
    backgroundColor: THEME.colors.primary
  },
  videoPreviewCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    padding: 14,
    gap: 12
  },
  videoPreviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10
  },
  videoPreviewFrame: {
    width: '100%',
    aspectRatio: 9 / 16,
    maxHeight: 460,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000'
  },
  videoPreviewView: {
    width: '100%',
    height: '100%'
  },
  resourceIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(243, 231, 0, 0.1)',
    justifyContent: 'center',
    alignItems: 'center'
  },
  resourceName: {
    fontSize: 13,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  resourceMeta: {
    fontSize: 10,
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted,
    marginTop: 2
  },
  actionBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: THEME.colors.surfaceContainer,
    justifyContent: 'center',
    alignItems: 'center'
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    padding: 18,
    gap: 12
  },
  modalTitle: {
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.9,
    color: THEME.colors.textPrimary
  },
  modalFileHint: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted
  },
  modalInput: {
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: THEME.colors.textPrimary,
    fontSize: 14
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4
  }
});
