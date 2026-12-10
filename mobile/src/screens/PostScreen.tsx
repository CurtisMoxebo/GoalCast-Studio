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
  Switch,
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
import {
  StudioHeader,
  StudioButton,
  GlassCard,
  StatusBadge,
  SectionEyebrow,
  MONO_FONT
} from '../components/ui/FloodlightUI';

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
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(['whatsapp', 'telegram']);
  const [referenceLastPost, setReferenceLastPost] = useState(false);
  const [lastPosts, setLastPosts] = useState<
    Record<
      string,
      {
        platform: string;
        remotePostId?: string;
        remoteUrl?: string;
        previewText: string;
        mediaType: 'text' | 'photo' | 'video';
        postedAt: string;
      }
    >
  >({});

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
        if (!mounted) return;
        if (res.lastPosts && typeof res.lastPosts === 'object') {
          setLastPosts(res.lastPosts);
        }
        if (!Array.isArray(res.platforms) || res.platforms.length === 0) return;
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
    setReferenceLastPost(false);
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
            platforms: [platformId],
            referenceLastPost
          });

          if (res.lastPosts && typeof res.lastPosts === 'object') {
            setLastPosts(res.lastPosts);
          }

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

  // Mockup 17: Full-Screen Broadcast Delivery Status view while publishing / after dispatch
  if (outcomes.length > 0) {
    const allComplete = !isPublishing;
    return (
      <View style={styles.screen}>
        <View style={styles.deliveryScreenHeader}>
          <View>
            <Text style={styles.deliveryScreenTitle}>BROADCAST DELIVERY</Text>
            <Text style={styles.deliveryScreenSub}>
              {selectedMedia ? 'Media Uploaded · ' : ''}
              {outcomes.length} Channel{outcomes.length === 1 ? '' : 's'}
            </Text>
          </View>
          <StatusBadge
            label={allComplete ? 'COMPLETE' : 'SENDING'}
            tone={allComplete ? (hasCompletedSuccess ? 'success' : 'error') : 'tertiary'}
            dot
            mono
          />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.content, { paddingBottom: 140 }]}
          showsVerticalScrollIndicator={false}
        >
          {selectedMedia && (
            <GlassCard style={styles.mediaUploadedRow}>
              <View style={styles.mediaUploadedLeft}>
                <Ionicons name="cloud-done" size={20} color={THEME.colors.success} />
                <Text style={styles.mediaUploadedText}>Media attachment uploaded</Text>
              </View>
              <Text style={styles.mediaUploadedPct}>
                {publishPhase === 'uploading' ? '...' : '100%'}
              </Text>
            </GlassCard>
          )}

          {outcomes.map((item) => {
            const borderColor =
              item.status === 'SUCCESS'
                ? THEME.colors.successBorder
                : item.status === 'FAILED'
                ? THEME.colors.errorBorder
                : item.status === 'IN_PROGRESS'
                ? THEME.colors.tertiaryBorder
                : THEME.colors.hairline;
            return (
              <GlassCard key={item.platform} style={[styles.deliveryItemCard, { borderColor }]}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.deliveryItemTitleRow}>
                    <Text style={styles.deliveryItemName}>{item.platformName} Channel</Text>
                    {item.status === 'SUCCESS' && (
                      <StatusBadge label="Sent" tone="success" />
                    )}
                    {item.status === 'FAILED' && (
                      <StatusBadge label="Failed" tone="error" />
                    )}
                    {item.status === 'IN_PROGRESS' && (
                      <StatusBadge label="Sending" tone="tertiary" />
                    )}
                    {item.status === 'PENDING' && (
                      <StatusBadge label="Queued" tone="neutral" />
                    )}
                  </View>
                  <Text style={styles.deliveryItemSub} numberOfLines={2}>
                    {item.status === 'SUCCESS'
                      ? item.remotePostId
                        ? `Msg #${item.remotePostId.substring(0, 12)}`
                        : `Delivered to ${item.platformName} Channel`
                      : item.status === 'FAILED'
                      ? item.error || 'Delivery failed'
                      : item.status === 'IN_PROGRESS'
                      ? 'Dispatching broadcast...'
                      : 'Waiting in queue...'}
                  </Text>
                </View>

                {item.status === 'IN_PROGRESS' && (
                  <ActivityIndicator size="small" color={THEME.colors.primary} />
                )}
                {item.status === 'SUCCESS' && item.remoteUrl && (
                  <TouchableOpacity
                    style={styles.deliveryViewBtn}
                    onPress={() => Linking.openURL(item.remoteUrl!)}
                  >
                    <Text style={styles.deliveryViewBtnText}>View</Text>
                    <Ionicons name="open-outline" size={14} color={THEME.colors.primary} />
                  </TouchableOpacity>
                )}
              </GlassCard>
            );
          })}
        </ScrollView>

        <View style={styles.deliveryScreenFooter}>
          <StudioButton
            label="Start New Broadcast"
            variant="primary"
            disabled={isPublishing}
            onPress={handleReset}
          />
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
    >
      {/* Identical Studio Header Shell with ONLINE Pill (Mockup 16) */}
      <StudioHeader online={true} />

      <ScrollView
        ref={scrollViewRef}
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: 120 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.broadcastHero}>
          <Text style={styles.broadcastTitle}>CHANNEL BROADCAST</Text>
          <Text style={styles.broadcastSub}>
            Send instant updates or slips to WhatsApp &amp; Telegram channels.
          </Text>
        </View>

        {/* 1. Target Channels 2-Column Compact Toggle Cards (Mockup 16) */}
        <View style={styles.sectionBlock}>
          <Text style={styles.mockupSectionLabel}>Target Channels</Text>
          <View style={styles.channelGrid}>
            {platforms.map((platform) => {
              const isSelected = selectedPlatforms.includes(platform.id);
              const iconColor =
                platform.id === 'whatsapp' ? THEME.colors.success : THEME.colors.tertiary;
              return (
                <TouchableOpacity
                  key={platform.id}
                  style={[
                    styles.channelCompactCard,
                    isSelected && styles.channelCardSelected
                  ]}
                  onPress={() => togglePlatform(platform.id)}
                  activeOpacity={0.82}
                  disabled={isPublishing}
                >
                  <View style={styles.channelCompactLeft}>
                    <Ionicons name={getPlatformIconName(platform.id)} size={19} color={iconColor} />
                    <Text style={styles.channelCompactName} numberOfLines={1}>
                      {platform.name}
                    </Text>
                  </View>
                  <Ionicons
                    name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                    size={19}
                    color={isSelected ? THEME.colors.primary : THEME.colors.textMuted}
                  />
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* 2. Broadcast Cyan Clipboard Image Banner (Mockup 16) */}
        {hasClipboardImage && (
          <GlassCard variant="tertiary" style={styles.clipboardBannerCard}>
            <View style={styles.clipboardBannerLeft}>
              <Ionicons name="clipboard-outline" size={18} color={THEME.colors.tertiary} />
              <Text style={styles.clipboardBannerText} numberOfLines={1}>
                {isPastingPhoto ? 'Attaching clipboard image...' : 'Image detected in clipboard'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.clipboardPastePill}
              onPress={handlePastePhotoFromClipboard}
              disabled={isPublishing || isPastingPhoto}
            >
              {isPastingPhoto ? (
                <ActivityIndicator size="small" color={THEME.colors.onTertiary} />
              ) : (
                <Text style={styles.clipboardPastePillText}>Paste Image</Text>
              )}
            </TouchableOpacity>
          </GlassCard>
        )}

        {/* 3. Media Attachment Card (Mockup 16) */}
        <GlassCard style={styles.mediaCardMockup}>
          {selectedMedia ? (
            <View style={styles.mediaPreviewBox}>
              {selectedMedia.mediaType === 'video' ? (
                <DirectPostVideoPreview uri={selectedMedia.uri} />
              ) : (
                <Image source={{ uri: selectedMedia.uri }} style={styles.mediaPreviewImg} resizeMode="cover" />
              )}
              <View style={styles.mediaFloatingControls}>
                <TouchableOpacity
                  style={styles.replacePillBtn}
                  onPress={handlePickMedia}
                  disabled={isPublishing}
                >
                  <Text style={styles.replacePillText}>Replace</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.removeCircleBtn}
                  onPress={() => {
                    triggerHaptic();
                    setSelectedMedia(null);
                  }}
                  disabled={isPublishing}
                >
                  <Ionicons name="close" size={16} color={THEME.colors.onErrorContainer} />
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.emptyMediaBox}
              onPress={handlePickMedia}
              activeOpacity={0.8}
              disabled={isPublishing}
            >
              <Ionicons name="image-outline" size={26} color={THEME.colors.textMuted} />
              <Text style={styles.emptyMediaText}>No media attached (optional)</Text>
            </TouchableOpacity>
          )}
          <View style={styles.mediaCardFooter}>
            <Text style={styles.mediaSupportMono}>JPG / PNG / MP4 supported</Text>
            <TouchableOpacity onPress={handlePickMedia} disabled={isPublishing}>
              <Text style={styles.attachDeviceLink}>+ Attach from Device</Text>
            </TouchableOpacity>
          </View>
        </GlassCard>

        {/* 4. Broadcast Message Section (Mockup 16) */}
        <View style={styles.sectionBlock}>
          <View style={styles.messageHeaderRow}>
            <Text style={styles.messageLabel}>Broadcast Message</Text>
            <View style={styles.quickTemplateRow}>
              <TouchableOpacity
                style={styles.quickTemplateChip}
                onPress={handleLoadSportybetSlip}
                disabled={isPublishing}
              >
                <Ionicons name="receipt-outline" size={13} color={THEME.colors.primary} />
                <Text style={styles.quickTemplateChipText}>Sportybet Slip</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleClearDescription}
                disabled={isPublishing}
                style={{ paddingHorizontal: 4 }}
              >
                <Text style={styles.clearLinkText}>Clear</Text>
              </TouchableOpacity>
            </View>
          </View>
          <TextInput
            style={[styles.mockupTextarea, { minHeight: Math.max(110, descInputHeight) }]}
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
            placeholder="Write your channel broadcast or booking slip..."
            placeholderTextColor={THEME.colors.textMuted}
            editable={!isPublishing}
          />
        </View>

        {/* 5. Reference Last Post Toggle */}
        {(() => {
          const matchingLastPosts = selectedPlatforms
            .map((id) => lastPosts[id])
            .filter(Boolean);
          const hasLastPost = matchingLastPosts.length > 0;
          const latestPreview = matchingLastPosts[0]?.previewText;
          return (
            <GlassCard
              variant={referenceLastPost && hasLastPost ? 'primary' : 'default'}
              style={styles.referenceLastCard}
            >
              <View style={styles.referenceLastLeft}>
                <View style={styles.referenceLastIcon}>
                  <Ionicons
                    name="return-up-back"
                    size={17}
                    color={
                      referenceLastPost && hasLastPost
                        ? THEME.colors.primary
                        : THEME.colors.textSecondary
                    }
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.referenceLastTitle}>Reference Last Post</Text>
                  <Text style={styles.referenceLastSub} numberOfLines={1}>
                    {hasLastPost
                      ? `Last: “${latestPreview || 'Previous broadcast'}”`
                      : 'No previous broadcast recorded yet'}
                  </Text>
                </View>
              </View>
              <Switch
                value={referenceLastPost && hasLastPost}
                disabled={!hasLastPost || isPublishing}
                onValueChange={(next) => {
                  triggerHaptic();
                  setReferenceLastPost(next);
                }}
                trackColor={{
                  false: THEME.colors.surfaceHighest,
                  true: THEME.colors.primaryContainer
                }}
                thumbColor={
                  referenceLastPost && hasLastPost
                    ? THEME.colors.primary
                    : THEME.colors.textSecondary
                }
              />
            </GlassCard>
          );
        })()}

        {/* 6. Primary Publish CTA (Mockup 16) */}
        <StudioButton
          label={
            isPublishing
              ? publishPhase === 'uploading'
                ? 'Uploading Media...'
                : 'Publishing Broadcast...'
              : `Publish to ${selectedPlatforms.length} Channel${selectedPlatforms.length === 1 ? '' : 's'}`
          }
          variant="primary"
          loading={isPublishing}
          disabled={!canPost}
          onPress={handlePublish}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent'
  },
  scroll: {
    flex: 1
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 112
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
    borderColor: THEME.colors.primaryBorder,
    backgroundColor: THEME.colors.surfaceLow,
    borderRadius: THEME.borderRadius.md,
    paddingVertical: 28,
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
    backgroundColor: THEME.colors.tertiaryContainer,
    borderWidth: 1,
    borderColor: THEME.colors.tertiaryBorder,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8
  },
  clipboardImageBannerText: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.onTertiaryContainer,
    flex: 1
  },
  descInput: {
    backgroundColor: THEME.colors.surfaceLow,
    borderRadius: THEME.borderRadius.md,
    padding: 12,
    color: THEME.colors.textPrimary,
    fontSize: 14,
    textAlignVertical: 'top',
    minHeight: 110,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  platformList: {
    gap: 8
  },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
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
    backgroundColor: THEME.colors.surfaceHigh,
    borderRadius: THEME.borderRadius.md,
    padding: 12,
    borderWidth: 1.5,
    borderColor: THEME.colors.hairline
  },
  platformRowSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: THEME.colors.primarySoft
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
  },
  broadcastHero: {
    marginBottom: 4
  },
  broadcastTitle: {
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: 0.4,
    color: THEME.colors.textPrimary
  },
  broadcastSub: {
    fontSize: 13,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  channelGrid: {
    flexDirection: 'row',
    gap: 10
  },
  channelCard: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    padding: 12,
    gap: 8
  },
  channelCardSelected: {
    backgroundColor: THEME.colors.glassHigh,
    borderColor: THEME.colors.primaryBorder
  },
  channelCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  channelCardName: {
    fontSize: 15,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  channelCardStatus: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.textSecondary,
    letterSpacing: 0.3
  },
  clipboardBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 14,
    gap: 10
  },
  clipboardBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1
  },
  clipboardBannerText: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.onTertiaryContainer,
    flex: 1
  },
  clipboardPastePill: {
    backgroundColor: THEME.colors.tertiary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: THEME.borderRadius.full
  },
  clipboardPastePillText: {
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.onTertiary
  },
  quickTemplateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  quickTemplateChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.borderRadius.full,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  quickTemplateChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  deliveryCard: {
    marginBottom: 14,
    gap: 10
  },
  deliveryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  deliveryTitle: {
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 0.4,
    color: THEME.colors.textPrimary
  },
  deliveryMediaMeta: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.success
  },
  sectionBlock: {
    gap: 8,
    marginBottom: 14
  },
  mockupSectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  channelCompactCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.glass,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 13
  },
  channelCompactLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1
  },
  channelCompactName: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  mediaCardMockup: {
    padding: 12,
    gap: 10,
    marginBottom: 14
  },
  mediaPreviewBox: {
    height: 150,
    borderRadius: THEME.borderRadius.md,
    overflow: 'hidden',
    backgroundColor: THEME.colors.surfaceDim,
    position: 'relative'
  },
  mediaPreviewImg: {
    width: '100%',
    height: '100%'
  },
  mediaFloatingControls: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  replacePillBtn: {
    backgroundColor: 'rgba(12, 14, 15, 0.85)',
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.full,
    paddingHorizontal: 10,
    paddingVertical: 5
  },
  replacePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  removeCircleBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: THEME.colors.errorContainer,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emptyMediaBox: {
    height: 96,
    borderRadius: THEME.borderRadius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: THEME.colors.hairline,
    backgroundColor: THEME.colors.surfaceLow,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6
  },
  emptyMediaText: {
    fontSize: 12,
    color: THEME.colors.textMuted,
    fontWeight: '600'
  },
  mediaCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  mediaSupportMono: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    color: THEME.colors.textSecondary
  },
  attachDeviceLink: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  messageHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  messageLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  clearLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  mockupTextarea: {
    backgroundColor: THEME.colors.glass,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: THEME.colors.textPrimary,
    fontFamily: MONO_FONT,
    fontSize: 13,
    lineHeight: 20,
    textAlignVertical: 'top'
  },
  deliveryScreenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.hairlineSubtle,
    backgroundColor: THEME.colors.glassHeader
  },
  deliveryScreenTitle: {
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 0.4,
    color: THEME.colors.textPrimary
  },
  deliveryScreenSub: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.success,
    marginTop: 2
  },
  mediaUploadedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12
  },
  mediaUploadedLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  mediaUploadedText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.textPrimary
  },
  mediaUploadedPct: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.success
  },
  deliveryItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 12
  },
  deliveryItemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  deliveryItemName: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  deliveryItemSub: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    color: THEME.colors.textSecondary
  },
  deliveryViewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7
  },
  deliveryViewBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  deliveryScreenFooter: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 92,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.hairlineSubtle,
    backgroundColor: THEME.colors.background
  },
  referenceLastCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 14
  },
  referenceLastLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1
  },
  referenceLastIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center',
    justifyContent: 'center'
  },
  referenceLastTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  referenceLastSub: {
    fontSize: 11,
    color: THEME.colors.textSecondary,
    marginTop: 2
  }
});
