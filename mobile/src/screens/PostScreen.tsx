import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  StyleSheet,
  Image,
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Modal,
  Pressable,
  Keyboard,
  KeyboardAvoidingView,
  Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import { useVideoPlayer, VideoView } from 'expo-video';
import { THEME } from '../constants/theme';
import {
  DIRECT_POST_DESCRIPTION_TEMPLATES,
  DirectPostTemplate
} from '../constants/config';
import { mobileApi } from '../services/api';
import { triggerHaptic } from '../utils/haptics';

export type DirectMediaType = 'text' | 'photo' | 'video';

export interface DirectPostPlatform {
  id: string;
  name: string;
  subtitle: string;
  color: string;
  supportedMediaTypes: DirectMediaType[];
  configured: boolean;
}

interface PublishOutcomeItem {
  platform: string;
  platformName: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'SUCCESS' | 'FAILED';
  remotePostId?: string;
  remoteUrl?: string;
  error?: string;
}

const DEFAULT_DIRECT_PLATFORMS: DirectPostPlatform[] = [
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    subtitle: 'Channel broadcast · Text, photo & caption',
    color: '#25D366',
    supportedMediaTypes: ['text', 'photo', 'video'],
    configured: true
  },
  {
    id: 'telegram',
    name: 'Telegram',
    subtitle: 'Channel broadcast · Text, photo & caption',
    color: '#229ED9',
    supportedMediaTypes: ['text', 'photo', 'video'],
    configured: true
  }
];

const getPlatformIconName = (platformId: string): keyof typeof Ionicons.glyphMap => {
  switch (platformId) {
    case 'telegram':
      return 'paper-plane';
    case 'whatsapp':
      return 'logo-whatsapp';
    case 'facebook':
    case 'facebook_page':
      return 'logo-facebook';
    case 'instagram':
      return 'logo-instagram';
    case 'x':
    case 'x_twitter':
      return 'logo-twitter';
    default:
      return 'share-social';
  }
};

const DirectPostVideoPreview: React.FC<{ uri: string }> = ({ uri }) => {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
  });

  return (
    <VideoView
      player={player}
      style={styles.photoPreview}
      nativeControls={true}
      contentFit="contain"
      surfaceType={Platform.OS === 'android' ? 'textureView' : undefined}
    />
  );
};

const detectDirectMediaType = (name: string, mimeType?: string): 'photo' | 'video' => {
  if (mimeType && mimeType.toLowerCase().startsWith('video/')) {
    return 'video';
  }
  const lower = name.toLowerCase();
  if (/\.(mp4|mov|m4v|webm|3gp)$/.test(lower)) {
    return 'video';
  }
  return 'photo';
};

export const PostScreen: React.FC = () => {
  const [selectedMedia, setSelectedMedia] = useState<{
    uri: string;
    name: string;
    mediaType: 'photo' | 'video';
  } | null>(null);
  const [description, setDescription] = useState(DIRECT_POST_DESCRIPTION_TEMPLATES[0].content);
  const [descInputHeight, setDescInputHeight] = useState(110);
  const [isDescMenuVisible, setIsDescMenuVisible] = useState(false);
  const [isChannelsDropdownOpen, setIsChannelsDropdownOpen] = useState(false);
  const [hasClipboardImage, setHasClipboardImage] = useState(false);

  const [platforms, setPlatforms] = useState<DirectPostPlatform[]>(DEFAULT_DIRECT_PLATFORMS);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(['whatsapp']);

  const scrollViewRef = useRef<any>(null);
  const isDescFocusedRef = useRef<boolean>(false);

  const scrollDescriptionAboveKeyboard = () => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 80);
  };

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';

    const showSub = Keyboard.addListener(showEvent, () => {
      if (isDescFocusedRef.current) {
        scrollDescriptionAboveKeyboard();
      }
    });

    return () => {
      showSub.remove();
    };
  }, []);

  const checkClipboardForImage = async () => {
    try {
      const hasImg = await Clipboard.hasImageAsync();
      setHasClipboardImage(Boolean(hasImg));
    } catch {
      setHasClipboardImage(false);
    }
  };

  useEffect(() => {
    checkClipboardForImage();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        checkClipboardForImage();
      }
    });

    let clipSub: { remove: () => void } | null = null;
    try {
      clipSub = Clipboard.addClipboardListener(() => {
        checkClipboardForImage();
      });
    } catch {}

    return () => {
      appStateSub.remove();
      clipSub?.remove();
    };
  }, []);

  const [isPublishing, setIsPublishing] = useState(false);
  const [isPastingPhoto, setIsPastingPhoto] = useState(false);
  const [publishPhase, setPublishPhase] = useState<'idle' | 'uploading' | 'publishing'>('idle');
  const [outcomes, setOutcomes] = useState<PublishOutcomeItem[]>([]);

  useEffect(() => {
    let mounted = true;
    mobileApi
      .fetchDirectPostPlatforms()
      .then((res) => {
        if (!mounted || !Array.isArray(res.platforms) || res.platforms.length === 0) return;
        setPlatforms(res.platforms);
        setSelectedPlatforms((prev) => {
          const validIds = res.platforms.map((p) => p.id);
          const filtered = prev.filter((id) => validIds.includes(id));
          if (filtered.length > 0) return filtered;
          return validIds.includes('whatsapp') ? ['whatsapp'] : validIds.slice(0, 1);
        });
      })
      .catch(() => {
        // Keep default Telegram platform when offline or loading
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handlePickMedia = async () => {
    triggerHaptic();
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'video/*'],
        copyToCacheDirectory: true,
        multiple: false
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const picked = result.assets[0];
      const detectedType = detectDirectMediaType(picked.name || '', picked.mimeType);
      const safeName = picked.name || (detectedType === 'video' ? 'video.mp4' : 'photo.jpg');
      let persistedUri = picked.uri;

      // Copy out of Android's volatile cache/DocumentPicker directory into persistent documentDirectory
      // so the OS cache cleaner never deletes the selected file before the user taps "Post Now".
      if (FileSystem.documentDirectory) {
        try {
          const dir = `${FileSystem.documentDirectory}direct_post_media/`;
          const dirInfo = await FileSystem.getInfoAsync(dir);
          if (!dirInfo.exists) {
            await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
          }
          const extMatch = safeName.match(/\.[a-zA-Z0-9]+$/);
          const ext = extMatch ? extMatch[0].toLowerCase() : detectedType === 'video' ? '.mp4' : '.jpg';
          const dest = `${dir}picked_${Date.now()}${ext}`;
          await FileSystem.copyAsync({ from: picked.uri, to: dest });
          persistedUri = dest;
        } catch (copyErr) {
          console.warn('[PostScreen] Could not persist picked media, using picker URI:', copyErr);
        }
      }

      setSelectedMedia({
        uri: persistedUri,
        name: safeName,
        mediaType: detectedType
      });
      setOutcomes([]);
    } catch (err: any) {
      Alert.alert('Media Picker Error', err?.message || 'Could not select media from your device.');
    }
  };

  const handlePastePhotoFromClipboard = async () => {
    if (isPublishing || isPastingPhoto) return;
    triggerHaptic();
    setIsPastingPhoto(true);
    try {
      const hasImage = await Clipboard.hasImageAsync().catch(() => false);
      if (!hasImage) {
        Alert.alert(
          'No Image in Clipboard',
          'Copy an image or take a screenshot to your clipboard first, then tap Paste.'
        );
        return;
      }

      const clipImage = await Clipboard.getImageAsync({ format: 'png' });
      if (!clipImage || !clipImage.data) {
        Alert.alert(
          'Clipboard Empty',
          'Could not read an image from your clipboard. Please copy the image again and retry.'
        );
        return;
      }

      // Strip data URI prefix ("data:image/png;base64,...") if present
      const match = clipImage.data.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
      const rawExt = match?.[1]?.toLowerCase() === 'jpeg' ? 'jpg' : match?.[1]?.toLowerCase() || 'png';
      const base64Body = match ? match[2] : clipImage.data;

      const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory;
      if (!baseDir) {
        throw new Error('Device storage directory is unavailable.');
      }

      const dir = `${baseDir}direct_post_media/`;
      const dirInfo = await FileSystem.getInfoAsync(dir);
      if (!dirInfo.exists) {
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      }

      const filename = `clipboard_${Date.now()}.${rawExt}`;
      const dest = `${dir}${filename}`;
      await FileSystem.writeAsStringAsync(dest, base64Body, {
        encoding: FileSystem.EncodingType.Base64
      });

      setSelectedMedia({
        uri: dest,
        name: filename,
        mediaType: 'photo'
      });
      setHasClipboardImage(false);
      setOutcomes([]);
    } catch (err: any) {
      Alert.alert('Paste Error', err?.message || 'Could not paste image from clipboard.');
    } finally {
      setIsPastingPhoto(false);
    }
  };

  const handleDescriptionChange = async (nextText: string) => {
    // If an Android/iOS keyboard pastes a data:image/...;base64 URI directly into the text box,
    // extract it and attach it as the post's image while keeping the caption text clean.
    const dataUrlMatch = nextText.match(/data:image\/([a-zA-Z0-9+.-]+);base64,[A-Za-z0-9+/=]+/);
    if (dataUrlMatch) {
      const fullDataUrl = dataUrlMatch[0];
      const cleanedText = nextText.replace(fullDataUrl, '').trim();
      setDescription(cleanedText);
      try {
        const rawExt = dataUrlMatch[1]?.toLowerCase() === 'jpeg' ? 'jpg' : dataUrlMatch[1]?.toLowerCase() || 'png';
        const base64Body = fullDataUrl.split(',')[1] || '';
        const baseDir = FileSystem.documentDirectory || FileSystem.cacheDirectory;
        if (baseDir && base64Body) {
          const dir = `${baseDir}direct_post_media/`;
          const dirInfo = await FileSystem.getInfoAsync(dir);
          if (!dirInfo.exists) {
            await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
          }
          const filename = `pasted_${Date.now()}.${rawExt}`;
          const dest = `${dir}${filename}`;
          await FileSystem.writeAsStringAsync(dest, base64Body, {
            encoding: FileSystem.EncodingType.Base64
          });
          setSelectedMedia({ uri: dest, name: filename, mediaType: 'photo' });
          setOutcomes([]);
          return;
        }
      } catch (err) {
        console.warn('[PostScreen] Failed to save pasted data URL image:', err);
      }
      return;
    }

    setDescription(nextText);
  };

  const togglePlatform = (platformId: string) => {
    triggerHaptic();
    setSelectedPlatforms((prev) =>
      prev.includes(platformId) ? prev.filter((id) => id !== platformId) : [...prev, platformId]
    );
  };

  const handleLoadSportybetSlip = () => {
    triggerHaptic();
    const sportybetTemplate =
      DIRECT_POST_DESCRIPTION_TEMPLATES.find((t) => t.id === 'sportybet_slip') ||
      DIRECT_POST_DESCRIPTION_TEMPLATES[0];
    setDescription(sportybetTemplate?.content || '');
    setIsDescMenuVisible(false);
  };

  const handleClearDescription = () => {
    triggerHaptic();
    setDescription('');
    setDescInputHeight(110);
    setIsDescMenuVisible(false);
  };

  const handleReset = () => {
    triggerHaptic();
    setSelectedMedia(null);
    setDescription(DIRECT_POST_DESCRIPTION_TEMPLATES[0].content);
    setOutcomes([]);
  };

  const handlePublish = async () => {
    const trimmedDesc = description.trim();
    if (!selectedMedia && !trimmedDesc) {
      Alert.alert('Content Required', 'Please upload a photo or write a description before posting.');
      return;
    }
    if (selectedPlatforms.length === 0) {
      Alert.alert('Select a Platform', 'Please choose at least one social media platform.');
      return;
    }

    triggerHaptic();
    setIsPublishing(true);

    const initialOutcomes: PublishOutcomeItem[] = selectedPlatforms.map((id) => {
      const meta = platforms.find((p) => p.id === id);
      return {
        platform: id,
        platformName: meta?.name || id,
        status: 'PENDING'
      };
    });
    setOutcomes(initialOutcomes);

    try {
      let mediaToken: string | undefined;
      let effectiveMediaType: DirectMediaType = 'text';

      // 1. Upload media (photo or video) only if one was selected
      if (selectedMedia) {
        setPublishPhase('uploading');
        const uploaded = await mobileApi.uploadDirectPostMedia(
          selectedMedia.uri,
          selectedMedia.mediaType,
          selectedMedia.name
        );
        mediaToken = uploaded.mediaToken;
        effectiveMediaType = selectedMedia.mediaType;
      }

      setPublishPhase('publishing');

      // 2. Publish sequentially per platform so each outcome updates live
      for (const platformId of selectedPlatforms) {
        setOutcomes((prev) =>
          prev.map((item) =>
            item.platform === platformId ? { ...item, status: 'IN_PROGRESS' } : item
          )
        );

        try {
          const res = await mobileApi.publishDirectPost({
            mediaToken,
            mediaType: effectiveMediaType,
            description: trimmedDesc,
            platforms: [platformId]
          });

          const matched = res.results?.find((r) => r.platform === platformId);
          if (matched) {
            setOutcomes((prev) =>
              prev.map((item) =>
                item.platform === platformId
                  ? {
                    ...item,
                    status: matched.status,
                    remotePostId: matched.remotePostId,
                    remoteUrl: matched.remoteUrl,
                    error: matched.error
                  }
                  : item
              )
            );
          } else {
            setOutcomes((prev) =>
              prev.map((item) =>
                item.platform === platformId
                  ? { ...item, status: 'FAILED', error: 'No response from server' }
                  : item
              )
            );
          }
        } catch (stepErr: any) {
          setOutcomes((prev) =>
            prev.map((item) =>
              item.platform === platformId
                ? { ...item, status: 'FAILED', error: stepErr?.message || 'Publishing failed' }
                : item
            )
          );
        }
      }
    } catch (uploadErr: any) {
      Alert.alert('Upload Failed', uploadErr?.message || 'Could not upload photo to server.');
      setOutcomes([]);
    } finally {
      setIsPublishing(false);
      setPublishPhase('idle');
    }
  };

  const canPost = Boolean(
    (selectedMedia || description.trim().length > 0) && selectedPlatforms.length > 0 && !isPublishing
  );
  const hasCompletedSuccess = outcomes.length > 0 && outcomes.some((o) => o.status === 'SUCCESS');

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
    >
      {/* Top Sticky Header with Title & Post Button on the same top line */}
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <Text style={styles.title}>Social Post</Text>
          <TouchableOpacity
            style={[styles.headerPostBtn, !canPost && styles.postBtnDisabled]}
            onPress={handlePublish}
            disabled={!canPost}
            activeOpacity={0.85}
          >
            {isPublishing ? (
              <View style={styles.headerPostBtnInner}>
                <ActivityIndicator color="#020617" size="small" />
                <Text style={styles.headerPostBtnText}>
                  {publishPhase === 'uploading' ? 'Uploading...' : 'Posting...'}
                </Text>
              </View>
            ) : (
              <View style={styles.headerPostBtnInner}>
                <Ionicons name="paper-plane" size={15} color="#020617" />
                <Text style={styles.headerPostBtnText}>Post</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollViewRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >

        {/* 1. Target Social Media Platforms Dropdown */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>📡 Social Media Channels</Text>
          <TouchableOpacity
            style={styles.dropdownTrigger}
            onPress={() => {
              triggerHaptic();
              setIsChannelsDropdownOpen((prev) => !prev);
            }}
            activeOpacity={0.8}
            disabled={isPublishing}
          >
            <View style={styles.dropdownSelectedRow}>
              {selectedPlatforms.length > 0 ? (
                <>
                  <View style={styles.dropdownIconStack}>
                    {platforms
                      .filter((p) => selectedPlatforms.includes(p.id))
                      .map((p) => (
                        <View
                          key={p.id}
                          style={[styles.dropdownMiniIcon, { backgroundColor: p.color }]}
                        >
                          <Ionicons name={getPlatformIconName(p.id)} size={13} color="#ffffff" />
                        </View>
                      ))}
                  </View>
                  <Text style={styles.dropdownValueText} numberOfLines={1}>
                    {platforms
                      .filter((p) => selectedPlatforms.includes(p.id))
                      .map((p) => p.name)
                      .join(', ')}
                  </Text>
                </>
              ) : (
                <Text style={styles.dropdownPlaceholder}>Select social media channels...</Text>
              )}
            </View>
            <Ionicons
              name={isChannelsDropdownOpen ? 'chevron-up' : 'chevron-down'}
              size={18}
              color="#94a3b8"
            />
          </TouchableOpacity>

          {isChannelsDropdownOpen && (
            <View style={styles.dropdownMenuList}>
              {platforms.map((platform) => {
                const isSelected = selectedPlatforms.includes(platform.id);
                return (
                  <TouchableOpacity
                    key={platform.id}
                    style={[styles.platformRow, isSelected && styles.platformRowSelected]}
                    onPress={() => togglePlatform(platform.id)}
                    activeOpacity={0.8}
                    disabled={isPublishing}
                  >
                    <View style={[styles.platformIconBox, { backgroundColor: platform.color }]}>
                      <Ionicons name={getPlatformIconName(platform.id)} size={18} color="#ffffff" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.platformName}>{platform.name}</Text>
                    </View>
                    <View style={[styles.checkbox, isSelected && styles.checkboxSelected]}>
                      {isSelected && <Ionicons name="checkmark" size={14} color="#020617" />}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* 2. Unified Post Content Section (Media + Description) */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>📝 Post Content</Text>
            <TouchableOpacity
              style={styles.descMenuBtn}
              onPress={() => {
                triggerHaptic();
                setIsDescMenuVisible(true);
              }}
              disabled={isPublishing}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="ellipsis-vertical" size={18} color="#cbd5e1" />
            </TouchableOpacity>
          </View>

          {selectedMedia ? (
            <View style={styles.previewWrap}>
              {selectedMedia.mediaType === 'video' ? (
                <DirectPostVideoPreview uri={selectedMedia.uri} />
              ) : (
                <TouchableOpacity
                  activeOpacity={0.9}
                  onLongPress={handlePastePhotoFromClipboard}
                  delayLongPress={350}
                  disabled={isPublishing || isPastingPhoto}
                >
                  <Image source={{ uri: selectedMedia.uri }} style={styles.photoPreview} resizeMode="cover" />
                </TouchableOpacity>
              )}
              <View style={styles.previewFooter}>
                <Text style={styles.previewFilename} numberOfLines={1}>
                  {selectedMedia.name}
                </Text>
                <View style={styles.previewFooterActions}>
                  <TouchableOpacity
                    style={styles.changePhotoBtn}
                    onPress={handlePickMedia}
                    onLongPress={handlePastePhotoFromClipboard}
                    delayLongPress={350}
                    disabled={isPublishing || isPastingPhoto}
                  >
                    <Ionicons name="swap-horizontal" size={14} color={THEME.colors.primary} />
                    <Text style={styles.changePhotoBtnText}>Change</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      triggerHaptic();
                      setSelectedMedia(null);
                      setOutcomes([]);
                    }}
                    disabled={isPublishing}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close-circle" size={22} color="#94a3b8" />
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.uploadDropzone}
              onPress={handlePickMedia}
              onLongPress={handlePastePhotoFromClipboard}
              delayLongPress={350}
              activeOpacity={0.8}
              disabled={isPublishing || isPastingPhoto}
            >
              <View style={styles.uploadIconCircle}>
                {isPastingPhoto ? (
                  <ActivityIndicator size="small" color={THEME.colors.primary} />
                ) : (
                  <Ionicons name="cloud-upload-outline" size={28} color={THEME.colors.primary} />
                )}
              </View>
              <Text style={styles.uploadTitle}>
                {isPastingPhoto ? 'Pasting from Clipboard...' : 'Upload Photo or Video'}
              </Text>
              <Text style={styles.uploadHint}>
                JPG, PNG, WEBP, GIF, MP4, or MOV · Long-press to paste
              </Text>
            </TouchableOpacity>
          )}

          <View style={styles.descInputWrap}>
            {hasClipboardImage && (
              <TouchableOpacity
                style={styles.clipboardImageBanner}
                onPress={handlePastePhotoFromClipboard}
                disabled={isPublishing || isPastingPhoto}
                activeOpacity={0.8}
              >
                {isPastingPhoto ? (
                  <ActivityIndicator size="small" color={THEME.colors.primary} style={{ marginRight: 8 }} />
                ) : (
                  <Ionicons name="image-outline" size={16} color={THEME.colors.primary} style={{ marginRight: 8 }} />
                )}
                <Text style={styles.clipboardImageBannerText}>
                  {isPastingPhoto ? 'Adding image from clipboard...' : 'Image detected in clipboard — Tap to attach'}
                </Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[styles.descInput, { height: descInputHeight }]}
              multiline
              scrollEnabled={false}
              value={description}
              onChangeText={handleDescriptionChange}
              onContentSizeChange={(e) => {
                const nextHeight = Math.max(110, Math.ceil(e.nativeEvent.contentSize.height) + 16);
                setDescInputHeight(nextHeight);
              }}
              onFocus={() => {
                isDescFocusedRef.current = true;
                checkClipboardForImage();
                scrollDescriptionAboveKeyboard();
              }}
              onBlur={() => {
                isDescFocusedRef.current = false;
              }}
              placeholder="Write your caption, match analysis, or channel announcement..."
              placeholderTextColor={THEME.colors.textMuted}
              editable={!isPublishing}
            />
          </View>
        </View>

        {/* Description Options Menu Modal */}
        <Modal
          visible={isDescMenuVisible}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setIsDescMenuVisible(false)}
        >
          <Pressable
            style={styles.descMenuOverlay}
            onPress={() => setIsDescMenuVisible(false)}
          >
            <View style={styles.descMenuCard}>
              <Text style={styles.descMenuTitle}>Description Options</Text>
              <TouchableOpacity
                style={styles.descMenuOption}
                onPress={handleLoadSportybetSlip}
                activeOpacity={0.75}
              >
                <Ionicons name="football-outline" size={18} color={THEME.colors.primary} style={{ marginRight: 10 }} />
                <Text style={styles.descMenuOptionText}>Load Sportybet Slip</Text>
              </TouchableOpacity>
              <View style={styles.descMenuDivider} />
              <TouchableOpacity
                style={styles.descMenuOption}
                onPress={handleClearDescription}
                activeOpacity={0.75}
              >
                <Ionicons name="trash-outline" size={18} color="#f87171" style={{ marginRight: 10 }} />
                <Text style={[styles.descMenuOptionText, { color: '#f87171' }]}>Clear Description</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Modal>

        {/* Live Publishing Outcomes */}
        {outcomes.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>📊 Publishing Status</Text>
            <View style={styles.outcomeList}>
              {outcomes.map((item) => (
                <View key={item.platform} style={styles.outcomeRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.outcomeName}>{item.platformName}</Text>
                    {item.status === 'PENDING' && (
                      <Text style={styles.outcomePending}>Waiting in queue...</Text>
                    )}
                    {item.status === 'IN_PROGRESS' && (
                      <Text style={styles.outcomeInProgress}>Posting...</Text>
                    )}
                    {item.status === 'SUCCESS' && (
                      <Text style={styles.outcomeSuccess}>
                        ✅ Posted successfully {item.remotePostId ? `(#${item.remotePostId})` : ''}
                      </Text>
                    )}
                    {item.status === 'FAILED' && (
                      <Text style={styles.outcomeFailed}>❌ {item.error || 'Failed to post'}</Text>
                    )}
                  </View>
                  {item.status === 'IN_PROGRESS' && (
                    <ActivityIndicator size="small" color={THEME.colors.primary} />
                  )}
                  {item.status === 'SUCCESS' && item.remoteUrl && (
                    <TouchableOpacity
                      style={styles.viewBtn}
                      onPress={() => Linking.openURL(item.remoteUrl!)}
                    >
                      <Text style={styles.viewBtnText}>View ↗</Text>
                    </TouchableOpacity>
                  )}
                  {item.status === 'FAILED' && (
                    <Ionicons name="alert-circle" size={20} color="#ef4444" />
                  )}
                </View>
              ))}
            </View>
          </View>
        )}

        {hasCompletedSuccess && !isPublishing && (
          <TouchableOpacity style={styles.resetBtn} onPress={handleReset} activeOpacity={0.8}>
            <Text style={styles.resetBtnText}>Start New Post</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: THEME.colors.background
  },
  scroll: {
    flex: 1
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 40
  },
  header: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.cardBorder,
    backgroundColor: THEME.colors.background
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12
  },
  headerPostBtn: {
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerPostBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  headerPostBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#020617'
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: THEME.colors.textPrimary
  },
  subtitle: {
    fontSize: 13,
    color: THEME.colors.textSecondary,
    marginTop: 4
  },
  mediaTypeRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16
  },
  mediaTypeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1e293b',
    borderRadius: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#334155'
  },
  mediaTypeTabActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  mediaTypeTabText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#64748b'
  },
  mediaTypeTabTextActive: {
    fontSize: 14,
    fontWeight: '800',
    color: '#020617'
  },
  soonBadge: {
    marginLeft: 6,
    backgroundColor: '#0f172a',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6
  },
  soonBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94a3b8'
  },
  section: {
    backgroundColor: THEME.colors.cardBackground,
    borderRadius: THEME.borderRadius.lg,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: THEME.colors.cardBorder
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: THEME.colors.textPrimary,
    marginBottom: 8
  },
  charCount: {
    fontSize: 12,
    color: '#94a3b8',
    fontWeight: '600'
  },
  descHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  descMenuBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center'
  },
  descMenuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28
  },
  descMenuCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: '#0f172a',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 12,
    paddingHorizontal: 14
  },
  descMenuTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#94a3b8',
    marginBottom: 8,
    paddingHorizontal: 4
  },
  descMenuOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 6
  },
  descMenuOptionText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#f8fafc'
  },
  descMenuDivider: {
    height: 1,
    backgroundColor: '#1e293b'
  },
  uploadDropzone: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(56, 189, 248, 0.45)',
    backgroundColor: '#0f172a',
    borderRadius: 14,
    paddingVertical: 30,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center'
  },
  uploadIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(14, 165, 233, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10
  },
  uploadTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8fafc'
  },
  uploadHint: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 4
  },
  pastePhotoBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(14, 165, 233, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.4)',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16
  },
  pastePhotoBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  previewWrap: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155'
  },
  photoPreview: {
    width: '100%',
    height: 240,
    backgroundColor: '#020617'
  },
  previewFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  previewFilename: {
    flex: 1,
    fontSize: 12,
    color: '#cbd5e1',
    fontWeight: '600',
    marginRight: 10
  },
  previewFooterActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  changePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(14, 165, 233, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8
  },
  changePhotoBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  templateRow: {
    marginBottom: 10
  },
  templateRowContent: {
    gap: 8
  },
  templateChip: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7
  },
  templateChipActive: {
    backgroundColor: 'rgba(14, 165, 233, 0.16)',
    borderColor: THEME.colors.primary
  },
  templateChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94a3b8'
  },
  templateChipTextActive: {
    color: THEME.colors.primary
  },
  descInputWrap: {
    marginTop: 12
  },
  clipboardImageBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(14, 165, 233, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.45)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 8
  },
  clipboardImageBannerText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.primary,
    flex: 1
  },
  descInput: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 12,
    color: THEME.colors.textPrimary,
    fontSize: 14,
    textAlignVertical: 'top',
    minHeight: 110,
    borderWidth: 1,
    borderColor: THEME.colors.cardBorder
  },
  platformList: {
    gap: 8
  },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11
  },
  dropdownSelectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8
  },
  dropdownIconStack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginRight: 10
  },
  dropdownMiniIcon: {
    width: 24,
    height: 24,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  dropdownValueText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#f8fafc',
    flex: 1
  },
  dropdownPlaceholder: {
    fontSize: 14,
    color: '#64748b'
  },
  dropdownMenuList: {
    marginTop: 8,
    gap: 8
  },
  platformRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#334155'
  },
  platformRowSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(14, 165, 233, 0.12)'
  },
  platformIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12
  },
  platformName: {
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  platformSubtitle: {
    fontSize: 11,
    color: THEME.colors.textMuted,
    marginTop: 2
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#64748b',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10
  },
  checkboxSelected: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  outcomeList: {
    gap: 10
  },
  outcomeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 12
  },
  outcomeName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#f8fafc'
  },
  outcomePending: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 2
  },
  outcomeInProgress: {
    fontSize: 12,
    color: THEME.colors.primary,
    marginTop: 2
  },
  outcomeSuccess: {
    fontSize: 12,
    color: '#10b981',
    fontWeight: '600',
    marginTop: 2
  },
  outcomeFailed: {
    fontSize: 12,
    color: '#ef4444',
    marginTop: 2
  },
  viewBtn: {
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderWidth: 1,
    borderColor: '#10b981',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8
  },
  viewBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#10b981'
  },
  postBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center'
  },
  postBtnDisabled: {
    opacity: 0.45
  },
  postBtnLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  postBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#020617'
  },
  resetBtn: {
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#1e293b',
    alignItems: 'center'
  },
  resetBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#cbd5e1'
  }
});
