import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Dimensions,
  Alert,
  ScrollView,
  Image,
  BackHandler,
  Platform,
  StatusBar as RNStatusBar,
  Animated,
  Easing
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import { THEME } from '../constants/theme';
import { Ionicons } from '@expo/vector-icons';
import { HistoryItem, MediaAsset, VoiceOption, VideoSettings, MatchAnalyticsResponse } from '../types';
import { VideoSettingsWizard } from '../components/VideoSettingsWizard';
import { PreviewModal } from '../components/PreviewModal';
import { MatchStatsPanel } from '../components/MatchStatsPanel';
import { mobileApi } from '../services/api';
import { deviceStorage } from '../services/deviceStorage';
import { cloudSettingsStore } from '../services/cloudSettingsStore';
import * as FileSystem from 'expo-file-system/legacy';
import { sessionStore } from '../services/sessionStore';
import { saveMediaToDevice } from '../services/mediaDownload';
import { sharePredictionVideo, shareMultiplePredictionVideos } from '../services/socialShare';
import { formatCreationDateTime, formatKickoffTime } from '../utils/dateUtils';
import {
  areAllGameScoresSet,
  evaluateGameStatusFromScore,
  evaluateGroupStatusFromScores
} from '../utils/scoreEvaluator';
import { triggerHaptic } from '../utils/haptics';
import {
  StudioHeader,
  TaskHeader,
  GlassCard,
  StudioButton,
  StatusBadge,
  EmptyStateCard,
  SectionEyebrow,
  MONO_FONT
} from '../components/ui/FloodlightUI';

const { width } = Dimensions.get('window');

// Separate player component to handle expo-video hook lifecycle cleanly
const HistoryVideoPlayer: React.FC<{ videoUri: string; paused?: boolean }> = ({
  videoUri,
  paused = false
}) => {
  const player = useVideoPlayer(videoUri, (p) => {
    p.loop = true;
    p.play();
  });

  useEffect(() => {
    try {
      if (paused) {
        player.pause();
      } else {
        player.play();
      }
    } catch {
      // Ignore native player state transitions during unmount/modal switches
    }
  }, [paused, player]);

  return (
    <View style={styles.videoPlayerContainer}>
      <VideoView
        player={player}
        style={styles.modalVideo}
        nativeControls={true}
        contentFit="contain"
        surfaceType={Platform.OS === 'android' ? 'textureView' : undefined}
      />
    </View>
  );
};

// Team Logo with Fallback Initials
const TeamLogoItem: React.FC<{ name: string; logoUrl?: string }> = ({ name, logoUrl }) => {
  const [hasError, setHasError] = useState(false);

  if (logoUrl && !hasError) {
    return (
      <Image
        source={{ uri: logoUrl }}
        style={styles.gameTeamLogo}
        resizeMode="contain"
        onError={() => setHasError(true)}
      />
    );
  }

  return (
    <View style={styles.gameTeamLogoPlaceholder}>
      <Text style={styles.gameTeamLogoText}>{(name || 'FC').substring(0, 2).toUpperCase()}</Text>
    </View>
  );
};

export const HistoryScreen: React.FC<{
  onFocusFlowChange?: (focused: boolean) => void;
}> = ({ onFocusFlowChange }) => {
  const insets = useSafeAreaInsets();
  const modalTopInset =
    Math.max(insets.top, Platform.OS === 'android' ? RNStatusBar.currentHeight || 28 : 0) + 8;
  const [history, setHistory] = useState<HistoryItem[]>(() => {
    return sessionStore.getHistory() || [];
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Modals state
  const [detailItem, setDetailItem] = useState<HistoryItem | null>(null);
  const [activeVideoUri, setActiveVideoUri] = useState<string | null>(null);
  const [currentPlayingItem, setCurrentPlayingItem] = useState<HistoryItem | null>(null);
  const [isSharing, setIsSharing] = useState(false);

  // Multi-select state
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [isBatchSharing, setIsBatchSharing] = useState(false);

  // Recap Image Modal state
  const [recapModalVisible, setRecapModalVisible] = useState(false);
  const [recapTargetItem, setRecapTargetItem] = useState<HistoryItem | null>(null);
  const [recapImageUri, setRecapImageUri] = useState<string | null>(null);
  const [isGeneratingRecap, setIsGeneratingRecap] = useState(false);
  const [isDownloadingRecap, setIsDownloadingRecap] = useState(false);
  const [isDownloadingHistoryVideo, setIsDownloadingHistoryVideo] = useState(false);
  const [isSharingRecap, setIsSharingRecap] = useState(false);

  // Score Modal & Menu State
  const [scoreModalGame, setScoreModalGame] = useState<HistoryItem['games'][number] | null>(null);
  const [modalHomeScore, setModalHomeScore] = useState<number>(0);
  const [modalAwayScore, setModalAwayScore] = useState<number>(0);
  const [isDetailMenuOpen, setIsDetailMenuOpen] = useState(false);
  const [isFetchingAiScores, setIsFetchingAiScores] = useState(false);

  // Recap Video Wizard & Preview State (same flow as prediction video generation)
  const [isRecapWizardActive, setIsRecapWizardActive] = useState(false);
  const [availableVideos, setAvailableVideos] = useState<MediaAsset[]>([]);
  const [availableAudio, setAvailableAudio] = useState<MediaAsset[]>([]);
  const [availableVoices, setAvailableVoices] = useState<VoiceOption[]>([]);
  const [isRecapVideoLoading, setIsRecapVideoLoading] = useState(false);
  const [recapPreviewVisible, setRecapPreviewVisible] = useState(false);
  const [recapPreviewJobId, setRecapPreviewJobId] = useState<string | null>(null);
  const [recapPreviewDescription, setRecapPreviewDescription] = useState('');
  const [recapPreviewThumbTime, setRecapPreviewThumbTime] = useState(5);
  const [recapPreviewScheduledTime, setRecapPreviewScheduledTime] = useState<string | undefined>(
    undefined
  );

  // Full-screen Match Stats Page for a tapped History game
  const [statsHistoryGame, setStatsHistoryGame] = useState<HistoryItem['games'][number] | null>(null);
  const [historyGameAnalytics, setHistoryGameAnalytics] = useState<MatchAnalyticsResponse | null>(null);
  const [isLoadingHistoryStats, setIsLoadingHistoryStats] = useState(false);
  const [historyStatsError, setHistoryStatsError] = useState<string | null>(null);
  const statsPageSlideAnim = React.useRef(new Animated.Value(0)).current;

  const loadHistoryGameStats = async (game: HistoryItem['games'][number]) => {
    setIsLoadingHistoryStats(true);
    setHistoryStatsError(null);
    setHistoryGameAnalytics(null);
    try {
      const kickoff =
        game.kickoffTime ||
        (detailItem?.targetDate ? `${detailItem.targetDate}T15:00:00Z` : new Date().toISOString());
      const data = await mobileApi.fetchMatchAnalytics({
        id: game.id || `${game.homeTeam}_${game.awayTeam}`,
        homeTeam: game.homeTeam,
        awayTeam: game.awayTeam,
        competition: game.competition || 'Football',
        kickoffTime: kickoff
      });
      setHistoryGameAnalytics(data);
    } catch (err: any) {
      setHistoryStatsError(err?.message || 'Failed to load match statistics');
    } finally {
      setIsLoadingHistoryStats(false);
    }
  };

  const closeHistoryGameStats = () => {
    Animated.timing(statsPageSlideAnim, {
      toValue: 0,
      duration: 220,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true
    }).start(({ finished }) => {
      if (finished) {
        setStatsHistoryGame(null);
      }
    });
  };

  const openHistoryGameStats = (game: HistoryItem['games'][number]) => {
    triggerHaptic();
    statsPageSlideAnim.setValue(0);
    setStatsHistoryGame(game);
    Animated.timing(statsPageSlideAnim, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true
    }).start();
    loadHistoryGameStats(game);
  };

  const loadHistory = async (forceRefresh = false) => {
    if (!forceRefresh && sessionStore.hasHistory()) {
      setHistory(sessionStore.getHistory() || []);
      setIsLoading(false);
      return;
    }

    if (forceRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }

    try {
      const items = await mobileApi.fetchHistory();
      sessionStore.setHistory(items);
      setHistory(items);
    } catch (err: any) {
      console.warn('Error loading history:', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadHistory(false);
  }, []);

  // Hide floating bottom nav dock when viewing Group Detail or Recap Wizard
  useEffect(() => {
    onFocusFlowChange?.(Boolean(detailItem || isRecapWizardActive));
  }, [detailItem, isRecapWizardActive, onFocusFlowChange]);

  // Handle hardware/system back press: close detail page or exit select mode
  useEffect(() => {
    if (!isSelectMode && !detailItem) return;

    const onBackPress = () => {
      if (activeVideoUri || recapImageUri || recapPreviewVisible) {
        return false; // Let active inner modal handle its own back press
      }
      if (isRecapWizardActive) {
        setIsRecapWizardActive(false);
        return true;
      }
      if (statsHistoryGame) {
        closeHistoryGameStats();
        return true;
      }
      if (scoreModalGame) {
        setScoreModalGame(null);
        return true;
      }
      if (isDetailMenuOpen) {
        setIsDetailMenuOpen(false);
        return true;
      }
      if (detailItem) {
        setDetailItem(null);
        return true;
      }
      if (isSelectMode) {
        handleExitSelectMode();
        return true;
      }
      return false;
    };

    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress
    );

    return () => subscription.remove();
  }, [
    isSelectMode,
    detailItem,
    isDetailMenuOpen,
    statsHistoryGame,
    scoreModalGame,
    isRecapWizardActive,
    recapPreviewVisible,
    activeVideoUri,
    recapImageUri
  ]);

  // --- Multi-select handlers ---
  const handleItemLongPress = (item: HistoryItem) => {
    if (!isSelectMode) {
      setIsSelectMode(true);
      setSelectedIds(new Set([item.id]));
    }
  };

  const handleItemPress = (item: HistoryItem) => {
    if (isSelectMode) {
      toggleSelectItem(item.id);
    } else {
      setDetailItem(item);
    }
  };

  const toggleSelectItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      // When none is selected, quit selection mode immediately
      if (next.size === 0) {
        setIsSelectMode(false);
      }
      return next;
    });
  };

  const handleExitSelectMode = () => {
    setIsSelectMode(false);
    setSelectedIds(new Set());
  };

  // --- Deletion handlers ---
  const handleDeleteSingle = (item: HistoryItem) => {
    Alert.alert(
      'Delete History',
      'Are you sure you want to delete this prediction history? This will also delete the video file from your device.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              setIsDeleting(true);
              await mobileApi.updatePredictionStatus(item.id, 'DELETED');
              // Delete video file(s) from user's Google Drive and/or device storage
              if (cloudSettingsStore.isCloudOnlyEnabled()) {
                const token = cloudSettingsStore.getRefreshToken()!;
                const driveEnv = cloudSettingsStore.getDriveEnv();
                await mobileApi.deleteGoogleDriveVideoForGroup(token, item.id, driveEnv).catch(() => {});
              }
              await deviceStorage.deleteVideoForGroup(item.id);
              sessionStore.removeHistoryItems(item.id);
              setHistory((prev) => prev.filter((h) => h.id !== item.id));
              setDetailItem(null);
            } catch (err: any) {
              Alert.alert('Error', 'Failed to delete history item. Please try again.');
            } finally {
              setIsDeleting(false);
            }
          }
        }
      ]
    );
  };

  const handleDeleteBatch = () => {
    const count = selectedIds.size;
    if (count === 0) return;

    Alert.alert(
      'Delete Histories',
      `Are you sure you want to delete ${count} selected ${count === 1 ? 'history' : 'histories'}? This will also delete the video files from your device.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const idsToDelete = Array.from(selectedIds);
            try {
              setIsDeleting(true);
              await mobileApi.updatePredictionStatus(idsToDelete, 'DELETED');
              // Delete video file(s) from user's Google Drive and/or device storage
              if (cloudSettingsStore.isCloudOnlyEnabled()) {
                const token = cloudSettingsStore.getRefreshToken()!;
                const driveEnv = cloudSettingsStore.getDriveEnv();
                await Promise.all(
                  idsToDelete.map((id) => mobileApi.deleteGoogleDriveVideoForGroup(token, id, driveEnv).catch(() => {}))
                );
              }
              await deviceStorage.deleteVideosForGroups(idsToDelete);
              sessionStore.removeHistoryItems(idsToDelete);
              setHistory((prev) => prev.filter((h) => !selectedIds.has(h.id)));
              handleExitSelectMode();
            } catch (err: any) {
              Alert.alert('Error', 'Failed to delete selected histories. Please try again.');
            } finally {
              setIsDeleting(false);
            }
          }
        }
      ]
    );
  };

  // --- Video Watch handler ---
  const handleWatchVideo = async (item: HistoryItem) => {
    try {
      setCurrentPlayingItem(item);
      // Close detail modal so two modals do not conflict on screen
      setDetailItem(null);

      const localFilename = `goalcast_${item.id}.mp4`;
      if (cloudSettingsStore.isCloudOnlyEnabled()) {
        const token = cloudSettingsStore.getRefreshToken()!;
        const driveEnv = cloudSettingsStore.getDriveEnv();
        setActiveVideoUri(
          mobileApi.getGoogleDriveStreamUrl(token, localFilename, driveEnv)
        );
        return;
      }

      const exists = await deviceStorage.doesVideoExist(localFilename);

      if (exists) {
        const fullUri = deviceStorage.getVideoUri(localFilename);
        setActiveVideoUri(fullUri);
      } else {
        // Check if any local video matches in storage directory
        const savedFiles = await deviceStorage.listSavedVideos();
        const matching = savedFiles.find(
          (f) => f.includes(item.id) || (item.localVideoPath && f.includes(item.localVideoPath))
        );

        if (matching) {
          const fullUri = deviceStorage.getVideoUri(matching);
          setActiveVideoUri(fullUri);
        } else if (savedFiles.length > 0) {
          // If a saved video exists locally on device, use the newest one
          const newest = savedFiles[savedFiles.length - 1];
          const fullUri = deviceStorage.getVideoUri(newest);
          setActiveVideoUri(fullUri);
        } else {
          // Stream from backend with HTTP 206 Range support
          const remoteUrl = mobileApi.getVideoDownloadUrl(item.id);
          setActiveVideoUri(remoteUrl);
        }
      }
    } catch (e) {
      console.warn('[HistoryScreen] Error launching video:', e);
      setActiveVideoUri(mobileApi.getVideoDownloadUrl(item.id));
    }
  };

  // --- Video Share handler ---
  const handleShareVideo = async (item: HistoryItem) => {
    let tempCacheUri: string | null = null;
    try {
      setIsSharing(true);
      let targetUri: string | null = null;
      const localFilename = `goalcast_${item.id}.mp4`;

      if (cloudSettingsStore.isCloudOnlyEnabled()) {
        const token = cloudSettingsStore.getRefreshToken()!;
        const driveEnv = cloudSettingsStore.getDriveEnv();
        const cloudUrl = mobileApi.getGoogleDriveStreamUrl(token, localFilename, driveEnv);
        const cacheDir = FileSystem.cacheDirectory || '/tmp/';
        tempCacheUri = `${cacheDir}share_${Date.now()}_${localFilename}`;
        const dl = await FileSystem.downloadAsync(cloudUrl, tempCacheUri);
        targetUri = dl.uri;
      } else if (await deviceStorage.doesVideoExist(localFilename)) {
        targetUri = deviceStorage.getVideoUri(localFilename);
      } else {
        const savedFiles = await deviceStorage.listSavedVideos();
        const matching = savedFiles.find(
          (f) => f.includes(item.id) || (item.localVideoPath && f.includes(item.localVideoPath))
        );
        if (matching) {
          targetUri = deviceStorage.getVideoUri(matching);
        } else {
          // Download video to device storage first so it can be shared via native share sheet
          const downloadUrl = mobileApi.getVideoDownloadUrl(item.id);
          targetUri = await deviceStorage.saveVideoToDevice(downloadUrl, localFilename);
        }
      }

      const description =
        item.description ||
        `GoalCast football predictions for ${formatCreationDateTime(item.createdAt || item.targetDate)}`;

      if (targetUri && !targetUri.startsWith('file://')) {
        targetUri = deviceStorage.getVideoUri(targetUri);
      }

      await sharePredictionVideo({
        videoUri: targetUri,
        description,
        thumbnailTimestamp: item.thumbnailTimestamp
      });
    } catch (err: any) {
      console.warn('[HistoryScreen] Error sharing video:', err);
      Alert.alert('Share Failed', 'Could not share the video. Please check your connection and try again.');
    } finally {
      if (tempCacheUri) {
        FileSystem.deleteAsync(tempCacheUri, { idempotent: true }).catch(() => {});
      }
      setIsSharing(false);
    }
  };

  // --- Multiple Video Share handler ---
  const handleBatchShare = async () => {
    if (selectedIds.size === 0) return;

    try {
      setIsBatchSharing(true);
      const selectedItems = history.filter((h) => selectedIds.has(h.id));
      const itemsToShare: { videoUri: string; description: string }[] = [];

      for (const item of selectedItems) {
        const localFilename = `goalcast_${item.id}.mp4`;
        let uri: string | null = null;

        if (await deviceStorage.doesVideoExist(localFilename)) {
          uri = deviceStorage.getVideoUri(localFilename);
        } else {
          const savedFiles = await deviceStorage.listSavedVideos();
          const matching = savedFiles.find(
            (f) => f.includes(item.id) || (item.localVideoPath && f.includes(item.localVideoPath))
          );
          if (matching) {
            uri = deviceStorage.getVideoUri(matching);
          } else {
            const downloadUrl = mobileApi.getVideoDownloadUrl(item.id);
            uri = await deviceStorage.saveVideoToDevice(downloadUrl, localFilename);
          }
        }

        const description =
          item.description ||
          `GoalCast football predictions reel for ${formatCreationDateTime(item.createdAt || item.targetDate)}`;

        if (uri) {
          if (!uri.startsWith('file://')) {
            uri = deviceStorage.getVideoUri(uri);
          }
          itemsToShare.push({ videoUri: uri, description });
        }
      }

      await shareMultiplePredictionVideos(itemsToShare);
    } catch (err: any) {
      console.warn('[HistoryScreen] Error batch sharing videos:', err);
      Alert.alert('Share Failed', 'Could not share the selected videos. Please try again.');
    } finally {
      setIsBatchSharing(false);
    }
  };

  /**
   * Evaluates the overall group outcome dynamically from each game's final score:
   * - If at least ONE game evaluates to MISS -> the entire group is MISS.
   * - If ALL games evaluate to HIT -> the group is HIT.
   * - Otherwise -> PENDING.
   */
  const getGroupOutcome = (item: HistoryItem): 'HIT' | 'MISS' | 'PENDING' => {
    return evaluateGroupStatusFromScores(item.games || []);
  };

  // --- Manual Score Entry & Autosave Handler ---
  const handleSaveGameScore = async (
    game: HistoryItem['games'][number],
    homeScore: number | null,
    awayScore: number | null
  ) => {
    if (!detailItem || !game) return;
    triggerHaptic();

    const gameId = game.id;
    const updatedGames = (detailItem.games || []).map((g) => {
      const isTarget = gameId
        ? g.id === gameId
        : g.homeTeam === game.homeTeam && g.awayTeam === game.awayTeam;
      return isTarget ? { ...g, homeScore, awayScore } : g;
    });

    const newGroupOutcome = evaluateGroupStatusFromScores(updatedGames);
    const updatedDetailItem: HistoryItem = {
      ...detailItem,
      groupOutcome: newGroupOutcome,
      games: updatedGames
    };

    setDetailItem(updatedDetailItem);
    setHistory((prev) => {
      const next = prev.map((item) => (item.id === detailItem.id ? updatedDetailItem : item));
      sessionStore.setHistory(next);
      return next;
    });

    if (gameId) {
      try {
        await mobileApi.updateGameScore(gameId, homeScore, awayScore);
      } catch (err) {
        console.warn('[HistoryScreen] Failed to autosave score to backend:', err);
      }
    }
  };

  const openScoreModal = (game: HistoryItem['games'][number]) => {
    triggerHaptic();
    setModalHomeScore(
      game.homeScore !== null && game.homeScore !== undefined ? game.homeScore : 0
    );
    setModalAwayScore(
      game.awayScore !== null && game.awayScore !== undefined ? game.awayScore : 0
    );
    setScoreModalGame(game);
  };

  const handleConfirmScoreModal = () => {
    if (!scoreModalGame) return;
    const targetGame = scoreModalGame;
    setScoreModalGame(null);
    handleSaveGameScore(targetGame, modalHomeScore, modalAwayScore);
  };

  const handleClearScoreFromModal = () => {
    if (!scoreModalGame) return;
    const targetGame = scoreModalGame;
    setScoreModalGame(null);
    handleSaveGameScore(targetGame, null, null);
  };

  // --- 5th Menu Option: AI Fetch Scores for all games in the group ---
  const handleFetchAiGroupScores = async (item: HistoryItem) => {
    if (isFetchingAiScores) return;
    try {
      setIsFetchingAiScores(true);
      triggerHaptic();
      const res = await mobileApi.fetchAiGroupScores(item.id);

      const updatedDetailItem: HistoryItem = {
        ...item,
        groupOutcome: res.groupOutcome,
        games: res.games
      };

      setDetailItem(updatedDetailItem);
      setHistory((prev) => {
        const next = prev.map((h) => (h.id === item.id ? updatedDetailItem : h));
        sessionStore.setHistory(next);
        return next;
      });
    } catch (err: any) {
      Alert.alert('AI Score Lookup Failed', err?.message || 'Could not fetch scores from AI.');
    } finally {
      setIsFetchingAiScores(false);
    }
  };

  // --- Recap Video Wizard & Generation Handlers ---
  const handleOpenRecapVideoWizard = async (item: HistoryItem) => {
    if (!areAllGameScoresSet(item.games || [])) {
      Alert.alert(
        'Scores Required',
        'Please set the final score for every game in this group before generating a recap video.'
      );
      return;
    }

    triggerHaptic();
    if (availableVideos.length === 0 || availableVoices.length === 0) {
      mobileApi
        .fetchMediaAssets()
        .then((res) => {
          setAvailableVideos(res.backgroundVideos || []);
          setAvailableAudio(res.backgroundAudio || []);
          setAvailableVoices(res.voices || []);
        })
        .catch((err) => console.warn('[HistoryScreen] Failed to load media assets:', err));
    }

    setIsRecapWizardActive(true);
  };

  const handleStartRecapVideoGeneration = async (settings: VideoSettings) => {
    if (!detailItem) return;
    setIsRecapVideoLoading(true);

    try {
      const res = await mobileApi.generateRecapVideo({
        groupId: detailItem.id,
        backgroundVideo: settings.backgroundVideo,
        backgroundAudio: settings.backgroundAudio,
        voiceActor: settings.voiceActor,
        customIntroSpeech: settings.customIntroSpeech,
        thumbnailTimestamp: settings.thumbnailTimestamp,
        description: settings.description,
        scheduledPostTime: settings.scheduledPostTime
      });

      setRecapPreviewJobId(res.jobId);
      setRecapPreviewDescription(settings.description);
      setRecapPreviewThumbTime(settings.thumbnailTimestamp);
      setRecapPreviewScheduledTime(settings.scheduledPostTime);
      setRecapPreviewVisible(true);
    } catch (err: any) {
      Alert.alert('Recap Video Failed', err?.message || 'Could not start recap video generation.');
    } finally {
      setIsRecapVideoLoading(false);
    }
  };

  // --- Recap Image Handlers ---
  const handleOpenRecapImage = async (item: HistoryItem) => {
    try {
      setIsGeneratingRecap(true);
      setRecapTargetItem(item);
      const url = mobileApi.getRecapImageUrl(item.id);
      // Cache buster ensures any newly set outcomes are immediately rendered fresh
      const separator = url.includes('?') ? '&' : '?';
      setRecapImageUri(`${url}${separator}_t=${Date.now()}`);
      setRecapModalVisible(true);
    } catch (err: any) {
      console.warn('[HistoryScreen] Error generating recap image:', err);
      Alert.alert('Error', 'Failed to generate recap image. Please try again.');
    } finally {
      setIsGeneratingRecap(false);
    }
  };

  const handleDownloadHistoryVideo = async (item: HistoryItem) => {
    if (isDownloadingHistoryVideo) return;
    try {
      setIsDownloadingHistoryVideo(true);
      const localFilename = `goalcast_${item.id}.mp4`;
      let sourceUri: string;

      if (await deviceStorage.doesVideoExist(localFilename)) {
        sourceUri = deviceStorage.getVideoUri(localFilename);
      } else {
        sourceUri = mobileApi.getVideoDownloadUrl(item.id);
      }

      await saveMediaToDevice({
        sourceUri,
        filename: localFilename,
        mediaType: 'video',
        label: 'Video'
      });
    } finally {
      setIsDownloadingHistoryVideo(false);
    }
  };

  const handleDownloadRecapImage = async () => {
    if (!recapTargetItem || isDownloadingRecap) return;
    try {
      setIsDownloadingRecap(true);
      const remoteUrl = mobileApi.getRecapImageUrl(recapTargetItem.id, true);
      await saveMediaToDevice({
        sourceUri: remoteUrl,
        filename: `goalcast_recap_${recapTargetItem.id}.png`,
        mediaType: 'image',
        label: 'Recap Image'
      });
    } finally {
      setIsDownloadingRecap(false);
    }
  };

  const handleShareRecapImage = async () => {
    if (!recapTargetItem) return;
    try {
      setIsSharingRecap(true);
      const FileSystem = await import('expo-file-system/legacy');
      const Sharing = await import('expo-sharing');

      const remoteUrl = mobileApi.getRecapImageUrl(recapTargetItem.id);
      const localUri = `${FileSystem.cacheDirectory}goalcast_recap_${recapTargetItem.id}.png`;
      const dl = await FileSystem.downloadAsync(remoteUrl, localUri);

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(dl.uri, {
          mimeType: 'image/png',
          dialogTitle: 'Share Matchday Recap'
        });
      } else {
        Alert.alert('Sharing Unavailable', 'Native sharing is not available on this device.');
      }
    } catch (err: any) {
      console.warn('[HistoryScreen] Error sharing recap image:', err);
      Alert.alert('Share Failed', 'Could not share recap image.');
    } finally {
      setIsSharingRecap(false);
    }
  };

  return (
    <View style={styles.screen}>
      {!detailItem ? (
        <>
          {/* Header bar */}
          <View style={styles.header}>
            <View style={styles.historyTitleRow}>
              <Text style={styles.title}>
                {isSelectMode ? `${selectedIds.size} SELECTED` : 'PREDICTION HISTORY'}
              </Text>
              {isSelectMode ? (
                <StudioButton
                  label="Done"
                  variant="secondary"
                  compact
                  onPress={handleExitSelectMode}
                />
              ) : (
                history.length > 0 && (
                  <StatusBadge label={`${history.length} GROUPS`} tone="neutral" mono />
                )
              )}
            </View>
            <Text style={styles.subtitle}>
              {isSelectMode
                ? 'Tap groups to batch share or delete'
                : 'Accepted prediction reels · Long-press for batch actions'}
            </Text>
          </View>

      {/* Content */}
      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={THEME.colors.primary} />
          <Text style={styles.loadingText}>Loading prediction history...</Text>
        </View>
      ) : history.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyStateCard
            icon="albums-outline"
            title="No Prediction History Yet"
            message="Accepted prediction groups will appear here with instant video playback, score validation, and recap exports."
            actionLabel="Refresh History"
            onAction={() => loadHistory(true)}
          />
        </View>
      ) : (
        <FlatList
          data={history}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.listContent, { paddingBottom: isSelectMode ? 170 : 110 }]}
          onRefresh={() => loadHistory(true)}
          refreshing={isRefreshing}
          renderItem={({ item }) => {
            const isSelected = selectedIds.has(item.id);
            const createdFormatted = formatCreationDateTime(item.createdAt || item.targetDate);
            const gamesCount = item.games?.length || 0;
            const outcome = getGroupOutcome(item);
            const hitCount = (item.games || []).filter((g) => evaluateGameStatusFromScore(g) === 'HIT').length;

            return (
              <TouchableOpacity
                style={[
                  styles.card,
                  isSelectMode && isSelected && styles.cardSelected
                ]}
                activeOpacity={0.75}
                onPress={() => handleItemPress(item)}
                onLongPress={() => handleItemLongPress(item)}
              >
                {/* Select Mode Checkbox Indicator */}
                {isSelectMode && (
                  <View style={[styles.checkboxCircle, isSelected && styles.checkboxCircleActive]}>
                    {isSelected && <Ionicons name="checkmark" size={14} color={THEME.colors.onPrimary} />}
                  </View>
                )}

                {/* Main Content: Created Date/Time, Games Count & Overall Outcome */}
                <View style={styles.cardContent}>
                  <View style={styles.dateRow}>
                    <Text style={styles.dateLabel}>{createdFormatted}</Text>
                  </View>
                  <View style={styles.badgeRow}>
                    <StatusBadge
                      label={`${gamesCount} ${gamesCount === 1 ? 'GAME' : 'GAMES'}`}
                      tone="neutral"
                      mono
                    />
                    {outcome === 'HIT' && (
                      <StatusBadge label={`Hit · ${hitCount}/${gamesCount}`} tone="success" dot mono />
                    )}
                    {outcome === 'MISS' && (
                      <StatusBadge
                        label={hitCount > 0 ? `Partial · ${hitCount}/${gamesCount}` : `Miss · 0/${gamesCount}`}
                        tone={hitCount > 0 ? 'warning' : 'error'}
                        dot
                        mono
                      />
                    )}
                    {outcome === 'PENDING' && (
                      <StatusBadge label={`Pending · ${hitCount}/${gamesCount}`} tone="warning" dot mono />
                    )}
                  </View>
                </View>

                {/* Right Arrow when not in select mode */}
                {!isSelectMode && (
                  <Ionicons name="chevron-forward" size={18} color={THEME.colors.textSecondary} />
                )}
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* Floating Glass Batch Action Bar above Nav Dock (Mockup 13) */}
      {isSelectMode && (
        <View style={styles.floatingBatchBar}>
          <StudioButton
            label={`Batch Share (${selectedIds.size})`}
            icon="share-social-outline"
            variant="primary"
            compact
            loading={isBatchSharing}
            disabled={selectedIds.size === 0 || isBatchSharing}
            onPress={handleBatchShare}
            style={{ flex: 1 }}
          />
          <StudioButton
            label={`Delete (${selectedIds.size})`}
            icon="trash-outline"
            variant="danger"
            compact
            loading={isDeleting}
            disabled={selectedIds.size === 0 || isDeleting}
            onPress={handleDeleteBatch}
            style={{ flex: 1 }}
          />
        </View>
      )}
        </>
      ) : isRecapWizardActive && detailItem ? (
        /* Full-Page Recap Video Options Wizard (Exact same page as prediction video options) */
        <View style={styles.detailPageContainer}>
          <VideoSettingsWizard
            targetDate={(detailItem.targetDate || new Date().toISOString()).slice(0, 10)}
            selectedMatchesCount={detailItem.games?.length || 0}
            videoType="RECAP"
            availableVideos={availableVideos}
            availableAudio={availableAudio}
            availableVoices={availableVoices}
            onBack={() => setIsRecapWizardActive(false)}
            onPreview={handleStartRecapVideoGeneration}
            isLoading={isRecapVideoLoading}
          />

          <PreviewModal
            visible={recapPreviewVisible}
            jobId={recapPreviewJobId}
            groupId={detailItem.id}
            videoType="RECAP"
            description={recapPreviewDescription}
            thumbnailTimestamp={recapPreviewThumbTime}
            scheduledPostTime={recapPreviewScheduledTime}
            onModify={() => setRecapPreviewVisible(false)}
            onCancelled={() => {
              setRecapPreviewVisible(false);
              setIsRecapWizardActive(false);
            }}
            onAccepted={() => {
              // Keep modal open for sharing/downloading/posting, exact same as prediction flow
            }}
          />
        </View>
      ) : statsHistoryGame ? (
        /* Full-Screen Match Stats Page for Selected History Game (slides up from bottom) */
        <Animated.View
          style={[
            styles.detailPageContainer,
            {
              opacity: statsPageSlideAnim,
              transform: [
                {
                  translateY: statsPageSlideAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [120, 0]
                  })
                }
              ]
            }
          ]}
        >
          <TaskHeader
            title={`${statsHistoryGame.homeTeam.toUpperCase()} VS ${statsHistoryGame.awayTeam.toUpperCase()}`}
            subtitle="Probabilities & Match Stats"
            onBack={closeHistoryGameStats}
          />
          <MatchStatsPanel
            analytics={historyGameAnalytics}
            loading={isLoadingHistoryStats}
            error={historyStatsError}
            selectedCodes={(statsHistoryGame.selections || []).map((s) => s.code)}
            onRetry={() => loadHistoryGameStats(statsHistoryGame)}
          />
        </Animated.View>
      ) : (
        /* Full-Page Game Group Details View (Mockup 14) */
        <View style={styles.detailPageContainer}>
          {(() => {
            const grpOutcome = getGroupOutcome(detailItem);
            const totalGames = detailItem.games?.length || 0;
            const hitCount = (detailItem.games || []).filter(
              (g) => evaluateGameStatusFromScore(g) === 'HIT'
            ).length;
            const statusSummary =
              grpOutcome === 'HIT'
                ? `ALL HIT · ${hitCount}/${totalGames}`
                : grpOutcome === 'MISS'
                ? hitCount > 0
                  ? `PARTIAL · ${hitCount}/${totalGames} HIT`
                  : `MISS · 0/${totalGames}`
                : `PENDING · ${hitCount}/${totalGames} HIT`;

            return (
              <TaskHeader
                title={formatCreationDateTime(detailItem.createdAt || detailItem.targetDate).toUpperCase()}
                subtitle={statusSummary}
                onBack={() => {
                  setIsDetailMenuOpen(false);
                  setDetailItem(null);
                }}
                rightSlot={
                  <View style={styles.detailHeaderActionsRow}>
                    <TouchableOpacity
                      style={styles.detailFetchScoresCircleBtn}
                      onPress={() => handleFetchAiGroupScores(detailItem)}
                      disabled={isFetchingAiScores}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      {isFetchingAiScores ? (
                        <ActivityIndicator size="small" color={THEME.colors.tertiary} />
                      ) : (
                        <Ionicons name="sparkles" size={17} color={THEME.colors.tertiary} />
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.detailMenuCircleBtn}
                      onPress={() => setIsDetailMenuOpen((prev) => !prev)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      {isDeleting || isSharing || isGeneratingRecap ? (
                        <ActivityIndicator size="small" color={THEME.colors.primary} />
                      ) : (
                        <Ionicons name="ellipsis-vertical" size={18} color={THEME.colors.textPrimary} />
                      )}
                    </TouchableOpacity>
                  </View>
                }
              />
            );
          })()}

            {/* Games and Predictions List */}
            <ScrollView
              style={styles.detailModalScroll}
              contentContainerStyle={[styles.detailModalScrollContent, { paddingBottom: 40 }]}
              showsVerticalScrollIndicator={true}
            >
              {detailItem?.games?.map((game, idx) => {
                const selections = game.selections || [];
                const outcomeVal = evaluateGameStatusFromScore(game);
                const hasScore =
                  game.homeScore !== null &&
                  game.homeScore !== undefined &&
                  game.awayScore !== null &&
                  game.awayScore !== undefined;

                return (
                  <TouchableOpacity
                    key={idx}
                    style={[
                      styles.gameCard,
                      outcomeVal === 'HIT' && styles.gameCardHit,
                      outcomeVal === 'MISS' && styles.gameCardMiss
                    ]}
                    onPress={() => openHistoryGameStats(game)}
                    activeOpacity={0.8}
                  >
                    {/* Top Meta Row: Competition & Kickoff */}
                    <View style={styles.gameCardMetaRow}>
                      <Text style={styles.gameCardCompLabel} numberOfLines={1}>
                        {game.competition || 'Football'}
                        {game.kickoffTime ? ` · ${formatKickoffTime(game.kickoffTime)}` : ''}
                      </Text>
                    </View>

                    {/* Teams & Score / Kickoff Time Hero Row */}
                    <View style={styles.teamsDisplayRow}>
                      {/* Home */}
                      <View style={styles.teamSide}>
                        <TeamLogoItem name={game.homeTeam} logoUrl={game.homeTeamLogo} />
                        <Text style={styles.teamSideName} numberOfLines={2}>
                          {game.homeTeam}
                        </Text>
                      </View>

                      {/* Score (when set) or Kickoff time centered between the 2 teams */}
                      <View style={[styles.vsBadge, hasScore && styles.scoreHeroBadge]}>
                        <Text style={[styles.vsText, hasScore && styles.scoreHeroText]}>
                          {hasScore
                            ? `${game.homeScore} - ${game.awayScore}`
                            : game.kickoffTime
                              ? formatKickoffTime(game.kickoffTime)
                              : 'VS'}
                        </Text>
                      </View>

                      {/* Away */}
                      <View style={styles.teamSide}>
                        <TeamLogoItem name={game.awayTeam} logoUrl={game.awayTeamLogo} />
                        <Text style={styles.teamSideName} numberOfLines={2}>
                          {game.awayTeam}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.gameCardDivider} />

                    {/* Predictions Section (Inline right next to "Prediction:", colored by game status) */}
                    <View style={styles.predictionsContainer}>
                      <Text style={styles.predictionsHeaderLabel}>
                        {selections.length > 1 ? 'Predictions:' : 'Prediction:'}
                      </Text>

                      <View style={styles.chipsRow}>
                        {selections.map((sel, sIdx) => (
                          <View
                            key={sIdx}
                            style={[
                              styles.predictionChip,
                              outcomeVal === 'HIT' && styles.predictionChipHit,
                              outcomeVal === 'MISS' && styles.predictionChipMiss,
                              outcomeVal === 'PENDING' && styles.predictionChipPending
                            ]}
                          >
                            {sel.category ? (
                              <Text
                                style={[
                                  styles.predictionChipCategory,
                                  outcomeVal === 'HIT' && styles.predictionChipCategoryHit,
                                  outcomeVal === 'MISS' && styles.predictionChipCategoryMiss,
                                  outcomeVal === 'PENDING' && styles.predictionChipCategoryPending
                                ]}
                              >
                                {sel.category} ·{' '}
                              </Text>
                            ) : null}
                            <Text
                              style={[
                                styles.predictionChipLabel,
                                outcomeVal === 'HIT' && styles.predictionChipLabelHit,
                                outcomeVal === 'MISS' && styles.predictionChipLabelMiss,
                                outcomeVal === 'PENDING' && styles.predictionChipLabelPending
                              ]}
                            >
                              {sel.label}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Detail Actions Menu Modal */}
            <Modal
              visible={isDetailMenuOpen}
              transparent={true}
              animationType="fade"
              onRequestClose={() => setIsDetailMenuOpen(false)}
            >
              <TouchableOpacity
                style={styles.detailMenuBackdrop}
                activeOpacity={1}
                onPress={() => setIsDetailMenuOpen(false)}
              >
                <View style={styles.detailMenuSheet}>
                  {(() => {
                    const allScoresSet = areAllGameScoresSet(detailItem.games || []);
                    return (
                      <>
                        <TouchableOpacity
                          style={styles.detailMenuItem}
                          disabled={isFetchingAiScores}
                          onPress={() => {
                            setIsDetailMenuOpen(false);
                            handleFetchAiGroupScores(detailItem);
                          }}
                        >
                          <Ionicons name="sparkles" size={18} color={THEME.colors.tertiary} />
                          <Text style={styles.detailMenuItemText}>
                            {isFetchingAiScores ? 'Fetching Official Scores...' : 'Auto-Fetch Official Final Scores'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.detailMenuItem}
                          onPress={() => {
                            setIsDetailMenuOpen(false);
                            handleWatchVideo(detailItem);
                          }}
                        >
                          <Ionicons name="play-circle-outline" size={18} color={THEME.colors.textPrimary} />
                          <Text style={styles.detailMenuItemText}>Replay Video</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.detailMenuItem}
                          disabled={isSharing}
                          onPress={() => {
                            setIsDetailMenuOpen(false);
                            handleShareVideo(detailItem);
                          }}
                        >
                          <Ionicons name="share-social-outline" size={18} color={THEME.colors.textPrimary} />
                          <Text style={styles.detailMenuItemText}>
                            {isSharing ? 'Sharing Video...' : 'Share Video'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.detailMenuItem}
                          disabled={isGeneratingRecap}
                          onPress={() => {
                            setIsDetailMenuOpen(false);
                            handleOpenRecapImage(detailItem);
                          }}
                        >
                          <Ionicons name="image-outline" size={18} color={THEME.colors.textPrimary} />
                          <Text style={styles.detailMenuItemText}>
                            {isGeneratingRecap ? 'Generating Recap Image...' : 'Generate Recap Image'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.detailMenuItem,
                            !allScoresSet && styles.detailMenuItemDisabled
                          ]}
                          disabled={!allScoresSet}
                          onPress={() => {
                            setIsDetailMenuOpen(false);
                            handleOpenRecapVideoWizard(detailItem);
                          }}
                        >
                          <Ionicons
                            name="videocam-outline"
                            size={18}
                            color={allScoresSet ? THEME.colors.primary : THEME.colors.textMuted}
                          />
                          <Text
                            style={[
                              styles.detailMenuItemText,
                              allScoresSet && { color: THEME.colors.primary },
                              !allScoresSet && { color: THEME.colors.textMuted }
                            ]}
                          >
                            {allScoresSet
                              ? 'Generate Results Recap Video'
                              : 'Set All Final Scores for Recap Video'}
                          </Text>
                        </TouchableOpacity>

                        <View style={styles.detailMenuDivider} />

                        <TouchableOpacity
                          style={styles.detailMenuItem}
                          disabled={isDeleting}
                          onPress={() => {
                            setIsDetailMenuOpen(false);
                            handleDeleteSingle(detailItem);
                          }}
                        >
                          <Ionicons name="trash-outline" size={18} color={THEME.colors.error} />
                          <Text style={[styles.detailMenuItemText, { color: THEME.colors.error }]}>
                            Delete History
                          </Text>
                        </TouchableOpacity>
                      </>
                    );
                  })()}
                </View>
              </TouchableOpacity>
            </Modal>
        </View>
      )}

      {/* Score Stepper Modal */}
      <Modal
        visible={scoreModalGame !== null}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setScoreModalGame(null)}
      >
        <View style={styles.scoreModalOverlay}>
          <View style={styles.scoreModalCard}>
            <View style={styles.scoreModalHeader}>
              <Text style={styles.scoreModalTitle}>Set Final Score</Text>
              <TouchableOpacity
                onPress={() => setScoreModalGame(null)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={22} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            {scoreModalGame && (() => {
              const hadSavedScore =
                scoreModalGame.homeScore !== null &&
                scoreModalGame.homeScore !== undefined &&
                scoreModalGame.awayScore !== null &&
                scoreModalGame.awayScore !== undefined;

              return (
                <>
                  <View style={styles.scoreModalTeamsRow}>
                    {/* Home Team Stepper */}
                    <View style={styles.scoreStepperColumn}>
                      <TeamLogoItem
                        name={scoreModalGame.homeTeam}
                        logoUrl={scoreModalGame.homeTeamLogo}
                      />
                      <Text style={styles.scoreStepperTeamName} numberOfLines={2}>
                        {scoreModalGame.homeTeam}
                      </Text>

                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() => {
                          triggerHaptic();
                          setModalHomeScore((s) => Math.min(99, s + 1));
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="add" size={24} color="#f8fafc" />
                      </TouchableOpacity>

                      <Text style={styles.stepperValue}>{modalHomeScore}</Text>

                      <TouchableOpacity
                        style={[styles.stepperBtn, modalHomeScore === 0 && styles.stepperBtnDisabled]}
                        onPress={() => {
                          if (modalHomeScore > 0) {
                            triggerHaptic();
                            setModalHomeScore((s) => Math.max(0, s - 1));
                          }
                        }}
                        disabled={modalHomeScore === 0}
                        activeOpacity={0.7}
                      >
                        <Ionicons
                          name="remove"
                          size={24}
                          color={modalHomeScore === 0 ? '#475569' : '#f8fafc'}
                        />
                      </TouchableOpacity>
                    </View>

                    <Text style={styles.scoreModalColon}>:</Text>

                    {/* Away Team Stepper */}
                    <View style={styles.scoreStepperColumn}>
                      <TeamLogoItem
                        name={scoreModalGame.awayTeam}
                        logoUrl={scoreModalGame.awayTeamLogo}
                      />
                      <Text style={styles.scoreStepperTeamName} numberOfLines={2}>
                        {scoreModalGame.awayTeam}
                      </Text>

                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() => {
                          triggerHaptic();
                          setModalAwayScore((s) => Math.min(99, s + 1));
                        }}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="add" size={24} color="#f8fafc" />
                      </TouchableOpacity>

                      <Text style={styles.stepperValue}>{modalAwayScore}</Text>

                      <TouchableOpacity
                        style={[styles.stepperBtn, modalAwayScore === 0 && styles.stepperBtnDisabled]}
                        onPress={() => {
                          if (modalAwayScore > 0) {
                            triggerHaptic();
                            setModalAwayScore((s) => Math.max(0, s - 1));
                          }
                        }}
                        disabled={modalAwayScore === 0}
                        activeOpacity={0.7}
                      >
                        <Ionicons
                          name="remove"
                          size={24}
                          color={modalAwayScore === 0 ? '#475569' : '#f8fafc'}
                        />
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Action Buttons */}
                  <View style={styles.scoreModalActions}>
                    {hadSavedScore && (
                      <TouchableOpacity
                        style={styles.scoreModalClearBtn}
                        onPress={handleClearScoreFromModal}
                      >
                        <Text style={styles.scoreModalClearBtnText}>Clear</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={styles.scoreModalSaveBtn}
                      onPress={handleConfirmScoreModal}
                    >
                      <Text style={styles.scoreModalSaveBtnText}>Save</Text>
                    </TouchableOpacity>
                  </View>
                </>
              );
            })()}
          </View>
        </View>
      </Modal>

      {/* Video Playback Modal */}
      <Modal
        visible={activeVideoUri !== null}
        animationType="slide"
        statusBarTranslucent={false}
        onRequestClose={() => {
          setActiveVideoUri(null);
          setCurrentPlayingItem(null);
        }}
      >
        <View style={[styles.videoModalContainer, { paddingTop: modalTopInset }]}>
          <View style={styles.videoModalHeader}>
            <Text style={styles.videoModalTitle}>Prediction Reel</Text>
            <View style={styles.videoHeaderActions}>
              {currentPlayingItem && (
                <>
                  <TouchableOpacity
                    onPress={() => handleDownloadHistoryVideo(currentPlayingItem)}
                    style={styles.videoShareHeaderBtn}
                    disabled={isDownloadingHistoryVideo}
                  >
                    {isDownloadingHistoryVideo ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <View style={styles.videoShareHeaderInner}>
                        <Ionicons
                          name="download-outline"
                          size={16}
                          color="#ffffff"
                          style={{ marginRight: 5 }}
                        />
                        <Text style={styles.videoShareHeaderBtnText}>Save</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleShareVideo(currentPlayingItem)}
                    style={styles.videoShareHeaderBtn}
                    disabled={isSharing}
                  >
                    {isSharing ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <View style={styles.videoShareHeaderInner}>
                        <Ionicons
                          name="share-social-outline"
                          size={16}
                          color="#ffffff"
                          style={{ marginRight: 6 }}
                        />
                        <Text style={styles.videoShareHeaderBtnText}>Share</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </>
              )}
              <TouchableOpacity
                onPress={() => {
                  setActiveVideoUri(null);
                  setCurrentPlayingItem(null);
                }}
                style={styles.videoCloseBtn}
              >
                <Text style={styles.videoCloseBtnText}>✕ Close</Text>
              </TouchableOpacity>
            </View>
          </View>

          {activeVideoUri && <HistoryVideoPlayer videoUri={activeVideoUri} paused={isSharing} />}
        </View>
      </Modal>

      {/* Recap Image Preview & Download/Share Modal */}
      <Modal
        visible={recapModalVisible}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setRecapModalVisible(false)}
      >
        <View style={styles.recapModalContainer}>
          {/* Header */}
          <View style={styles.recapModalHeader}>
            <View style={styles.recapModalTitleContainer}>
              <Text style={styles.recapModalTitle}>Matchday Predictions Recap</Text>
              <Text style={styles.recapModalSubtitle}>
                {recapTargetItem ? formatCreationDateTime(recapTargetItem.createdAt || recapTargetItem.targetDate) : ''}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setRecapModalVisible(false)}
              style={styles.recapCloseBtn}
            >
              <Ionicons name="close" size={24} color="#ffffff" />
            </TouchableOpacity>
          </View>

          {/* Image Preview Area */}
          <View style={styles.recapImageContainer}>
            {recapImageUri ? (
              <Image
                source={{ uri: recapImageUri }}
                style={styles.recapImagePreview}
                resizeMode="contain"
              />
            ) : (
              <View style={styles.center}>
                <ActivityIndicator size="large" color={THEME.colors.primary} />
                <Text style={styles.loadingText}>Generating recap image...</Text>
              </View>
            )}
          </View>

          {/* Bottom Action Footer: Download & Share Image (Mockup 15) */}
          <View style={styles.recapModalFooter}>
            <StudioButton
              label="Download"
              icon="download-outline"
              variant="secondary"
              loading={isDownloadingRecap}
              onPress={handleDownloadRecapImage}
              style={{ flex: 1 }}
            />
            <StudioButton
              label="Share Image"
              icon="share-social-outline"
              variant="primary"
              loading={isSharingRecap}
              onPress={handleShareRecapImage}
              style={{ flex: 1 }}
            />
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
  header: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderColor: THEME.colors.cardBorder,
    backgroundColor: THEME.colors.background
  },
  selectModeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0f172a',
    paddingVertical: 12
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
  headerBtn: {
    padding: 6,
    borderRadius: 8
  },
  selectedCountText: {
    color: THEME.colors.textPrimary,
    fontSize: 16,
    fontWeight: 'bold'
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  iconActionBtn: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 38,
    minHeight: 38
  },
  deleteIconBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)'
  },
  iconActionBtnDisabled: {
    opacity: 0.4
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 30
  },
  loadingText: {
    color: THEME.colors.textSecondary,
    marginTop: 12
  },
  emptyIcon: {
    fontSize: 54,
    marginBottom: 12
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: THEME.colors.textPrimary,
    marginBottom: 8
  },
  emptySub: {
    fontSize: 14,
    color: THEME.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20
  },
  refreshBtn: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: THEME.colors.primary
  },
  refreshBtnText: {
    color: THEME.colors.primary,
    fontWeight: 'bold'
  },
  listContent: {
    padding: 16,
    paddingBottom: 112,
    gap: 12
  },
  card: {
    backgroundColor: THEME.colors.cardBackground,
    borderRadius: THEME.borderRadius.lg,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: THEME.colors.cardBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  cardSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(56, 189, 248, 0.08)'
  },
  checkboxCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#64748b',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14
  },
  checkboxCircleActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  checkboxCheckmark: {
    color: '#0f172a',
    fontSize: 13,
    fontWeight: 'bold'
  },
  cardContent: {
    flex: 1,
    justifyContent: 'center'
  },
  dateRow: {
    marginBottom: 6
  },
  dateLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  gamesCountBadge: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)'
  },
  gamesCountText: {
    color: THEME.colors.primary,
    fontSize: 12,
    fontWeight: 'bold'
  },
  arrowContainer: {
    paddingLeft: 12
  },
  arrowText: {
    color: THEME.colors.textSecondary,
    fontSize: 22,
    fontWeight: 'bold'
  },

  // --- Detail Page (Full-Screen View) ---
  detailPageContainer: {
    flex: 1,
    backgroundColor: 'transparent'
  },
  detailPageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderColor: THEME.colors.cardBorder,
    backgroundColor: '#0f172a',
    gap: 12
  },
  detailBackBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center'
  },
  detailMenuBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center'
  },
  detailMenuBtnActive: {
    backgroundColor: '#334155',
    borderWidth: 1,
    borderColor: THEME.colors.primary
  },
  detailMenuBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
    paddingTop: 64,
    paddingRight: 16
  },
  detailMenuDropdown: {
    position: 'absolute',
    top: 62,
    right: 16,
    width: 220,
    backgroundColor: '#111c33',
    borderRadius: 14,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#334155',
    zIndex: 30,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 14,
    elevation: 12
  },
  detailMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14
  },
  detailMenuItemDisabled: {
    opacity: 0.55
  },
  detailMenuItemSubtext: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 1
  },
  detailMenuItemText: {
    fontSize: 14,
    fontWeight: '600',
    color: THEME.colors.textPrimary
  },
  detailMenuItemTextDanger: {
    color: '#ef4444'
  },
  detailMenuDivider: {
    height: 1,
    backgroundColor: '#1e293b',
    marginVertical: 4,
    marginHorizontal: 10
  },
  detailModalTitleContainer: {
    flex: 1
  },
  detailTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap'
  },
  detailModalTitle: {
    fontSize: 19,
    fontWeight: 'bold',
    color: THEME.colors.textPrimary
  },
  detailModalSubtitle: {
    fontSize: 13,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  detailModalScroll: {
    flex: 1
  },
  detailModalScrollContent: {
    padding: 16,
    gap: 14
  },
  gameCard: {
    backgroundColor: THEME.colors.glass,
    borderRadius: THEME.borderRadius.lg,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderLeftWidth: 4,
    borderLeftColor: THEME.colors.primary
  },
  gameCardHit: {
    borderLeftColor: '#22c55e'
  },
  gameCardMiss: {
    borderLeftColor: '#ef4444'
  },
  gameCardDivider: {
    height: 1,
    backgroundColor: '#1e293b',
    marginVertical: 12
  },
  gameCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12
  },
  gameCardIndex: {
    fontSize: 12,
    fontWeight: 'bold',
    color: THEME.colors.primary
  },
  competitionBadge: {
    backgroundColor: '#0f172a',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    maxWidth: '55%'
  },
  competitionBadgeText: {
    color: THEME.colors.textSecondary,
    fontSize: 11,
    fontWeight: '600'
  },
  gameKickoffTime: {
    fontSize: 11,
    color: THEME.colors.textSecondary
  },
  teamsDisplayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4
  },
  teamSide: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6
  },
  gameTeamLogo: {
    width: 42,
    height: 42,
    marginBottom: 8
  },
  gameTeamLogoPlaceholder: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8
  },
  gameTeamLogoText: {
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: 'bold'
  },
  teamSideName: {
    color: THEME.colors.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 17
  },
  vsBadge: {
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    marginHorizontal: 6
  },
  vsText: {
    color: THEME.colors.primary,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.4
  },
  scoreHeroBadge: {
    backgroundColor: 'rgba(15, 23, 42, 0.9)',
    borderColor: '#38bdf8',
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingVertical: 7
  },
  scoreHeroText: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: 1
  },
  predictionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  predictionsHeaderLabel: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5
  },
  combinedPredictionBanner: {
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    marginBottom: 8
  },
  combinedPredictionText: {
    color: THEME.colors.primary,
    fontSize: 13,
    fontWeight: 'bold',
    textAlign: 'center'
  },
  chipsRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6
  },
  predictionChip: {
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#475569',
    flexDirection: 'row',
    alignItems: 'center'
  },
  predictionChipHit: {
    backgroundColor: 'rgba(34, 197, 94, 0.14)',
    borderColor: '#22c55e'
  },
  predictionChipMiss: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderColor: '#ef4444'
  },
  predictionChipPending: {
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    borderColor: '#475569'
  },
  predictionChipCategory: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '600'
  },
  predictionChipCategoryHit: {
    color: '#86efac'
  },
  predictionChipCategoryMiss: {
    color: '#fca5a5'
  },
  predictionChipCategoryPending: {
    color: '#64748b'
  },
  predictionChipLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '800'
  },
  predictionChipLabelHit: {
    color: '#22c55e'
  },
  predictionChipLabelMiss: {
    color: '#ef4444'
  },
  predictionChipLabelPending: {
    color: '#94a3b8'
  },
  detailModalFooter: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 10,
    borderTopWidth: 1,
    borderColor: THEME.colors.cardBorder
  },
  watchVideoBtn: {
    width: '100%',
    backgroundColor: '#0284c7',
    paddingVertical: 13,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  watchVideoBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold'
  },
  detailModalBottomRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%'
  },
  deleteHistoryBtn: {
    flex: 1,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    paddingVertical: 12,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#ef4444'
  },
  deleteHistoryBtnText: {
    color: '#ef4444',
    fontSize: 14,
    fontWeight: 'bold'
  },
  shareVideoBtn: {
    flex: 1,
    backgroundColor: '#1e293b',
    paddingVertical: 12,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: THEME.colors.primary
  },
  shareVideoBtnText: {
    color: THEME.colors.primary,
    fontSize: 14,
    fontWeight: 'bold'
  },

  // --- Video Modal ---
  videoModalContainer: {
    flex: 1,
    backgroundColor: '#000000',
    paddingTop: 40
  },
  videoModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 16,
    zIndex: 10
  },
  videoModalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#ffffff'
  },
  videoHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  videoShareHeaderBtn: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  videoShareHeaderInner: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  videoShareHeaderBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: 'bold'
  },
  videoCloseBtn: {
    padding: 8
  },
  videoCloseBtnText: {
    color: THEME.colors.primary,
    fontWeight: 'bold',
    fontSize: 16
  },
  videoPlayerContainer: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center'
  },
  modalVideo: {
    width: '100%',
    height: '100%',
    backgroundColor: '#000000'
  },

  // --- Group Outcome Badges (History Cards & Banners) ---
  groupOutcomeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginLeft: 8,
    borderWidth: 1
  },
  groupOutcomeBadgeHit: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderColor: '#22c55e'
  },
  groupOutcomeBadgeMiss: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: '#ef4444'
  },
  groupOutcomeBadgePending: {
    backgroundColor: 'rgba(100, 116, 139, 0.15)',
    borderColor: '#64748b'
  },
  groupOutcomeBadgeTextHit: {
    color: '#22c55e',
    fontSize: 11,
    fontWeight: 'bold'
  },
  groupOutcomeBadgeTextMiss: {
    color: '#ef4444',
    fontSize: 11,
    fontWeight: 'bold'
  },
  groupOutcomeBadgeTextPending: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: 'bold'
  },

  // Modal Top Outcome Banner
  modalGroupOutcomeBanner: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  modalGroupOutcomeBannerHit: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderColor: '#22c55e'
  },
  modalGroupOutcomeBannerMiss: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: '#ef4444'
  },
  modalGroupOutcomeBannerPending: {
    backgroundColor: 'rgba(100, 116, 139, 0.15)',
    borderColor: '#64748b'
  },
  modalGroupOutcomeBannerText: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5
  },
  modalGroupOutcomeBannerTextHit: {
    color: '#22c55e'
  },
  modalGroupOutcomeBannerTextMiss: {
    color: '#ef4444'
  },
  modalGroupOutcomeBannerTextPending: {
    color: '#94a3b8'
  },

  // Game Real Outcome Badges (Per Game Card)
  gameCardTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1
  },
  gameCardTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  toastContainer: {
    backgroundColor: '#064e3b',
    borderWidth: 1,
    borderColor: '#10b981',
    marginHorizontal: 16,
    marginTop: 6,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center'
  },
  toastText: {
    color: '#34d399',
    fontSize: 12,
    fontWeight: '700'
  },
  outcomeSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#1e293b'
  },
  outcomeSelectorLabel: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5
  },
  scoreStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#1e293b'
  },
  setScoreTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10
  },
  setScoreTriggerText: {
    color: THEME.colors.primary,
    fontSize: 12,
    fontWeight: '700'
  },
  scoreModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20
  },
  scoreModalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: THEME.colors.surfaceLow,
    borderRadius: THEME.borderRadius.xl,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 18,
    elevation: 14
  },
  scoreModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18
  },
  scoreModalTitle: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: '800'
  },
  scoreModalTeamsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  scoreStepperColumn: {
    flex: 1,
    alignItems: 'center'
  },
  scoreStepperTeamName: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    minHeight: 32,
    marginBottom: 10
  },
  stepperBtn: {
    width: 48,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepperBtnDisabled: {
    opacity: 0.45
  },
  stepperValue: {
    color: '#ffffff',
    fontSize: 34,
    fontWeight: '900',
    marginVertical: 10
  },
  scoreModalColon: {
    color: '#64748b',
    fontSize: 28,
    fontWeight: '900',
    marginTop: 58
  },
  scoreModalPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#1e293b'
  },
  scoreModalPreviewLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5
  },
  scoreModalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 18
  },
  scoreModalClearBtn: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)'
  },
  scoreModalClearBtnText: {
    color: '#ef4444',
    fontSize: 13,
    fontWeight: '700'
  },
  scoreModalCancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center'
  },
  scoreModalCancelBtnText: {
    color: '#cbd5e1',
    fontSize: 14,
    fontWeight: '700'
  },
  scoreModalSaveBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: THEME.colors.primary,
    alignItems: 'center'
  },
  scoreModalSaveBtnText: {
    color: '#0f172a',
    fontSize: 14,
    fontWeight: '800'
  },
  computedStatusPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1.5
  },
  computedStatusPillHit: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderColor: '#22c55e'
  },
  computedStatusPillMiss: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: '#ef4444'
  },
  computedStatusPillPending: {
    backgroundColor: '#1e293b',
    borderColor: '#475569'
  },
  computedStatusText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5
  },
  outcomeDropdownWrapper: {
    position: 'relative',
    minWidth: 140
  },
  outcomeDropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1.5,
    backgroundColor: '#1e293b'
  },
  outcomeDropdownBtnHit: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderColor: '#22c55e'
  },
  outcomeDropdownBtnMiss: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: '#ef4444'
  },
  outcomeDropdownBtnPending: {
    backgroundColor: '#1e293b',
    borderColor: '#475569'
  },
  outcomeDropdownBtnText: {
    fontSize: 12,
    fontWeight: '800'
  },
  outcomeDropdownBtnTextHit: {
    color: '#22c55e'
  },
  outcomeDropdownBtnTextMiss: {
    color: '#ef4444'
  },
  outcomeDropdownBtnTextPending: {
    color: '#cbd5e1'
  },
  outcomeDropdownChevron: {
    fontSize: 10,
    marginLeft: 6
  },
  outcomeDropdownMenu: {
    marginTop: 4,
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 6,
    elevation: 8
  },
  outcomeDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b'
  },
  outcomeDropdownItemActive: {
    backgroundColor: '#1e293b'
  },
  outcomeDropdownItemTextPending: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600'
  },
  outcomeDropdownItemTextHit: {
    color: '#22c55e',
    fontSize: 12,
    fontWeight: '700'
  },
  outcomeDropdownItemTextMiss: {
    color: '#ef4444',
    fontSize: 12,
    fontWeight: '700'
  },
  checkmarkIcon: {
    color: '#38bdf8',
    fontSize: 13,
    fontWeight: 'bold'
  },
  gameOutcomeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1
  },
  gameOutcomeBadgeHit: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderColor: '#22c55e'
  },
  gameOutcomeBadgeMiss: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: '#ef4444'
  },
  gameOutcomeBadgePending: {
    backgroundColor: 'rgba(100, 116, 139, 0.15)',
    borderColor: '#64748b'
  },
  gameOutcomeBadgeTextHit: {
    color: '#22c55e',
    fontSize: 11,
    fontWeight: '800'
  },
  gameOutcomeBadgeTextMiss: {
    color: '#ef4444',
    fontSize: 11,
    fontWeight: '800'
  },
  gameOutcomeBadgeTextPending: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '800'
  },

  // Generate Recap Button
  generateRecapBtn: {
    width: '100%',
    backgroundColor: '#059669',
    paddingVertical: 13,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#10b981'
  },
  generateRecapBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold'
  },

  // --- Recap Modal Styles ---
  recapModalContainer: {
    flex: 1,
    backgroundColor: '#020617',
    paddingTop: 44
  },
  recapModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderColor: THEME.colors.cardBorder
  },
  recapModalTitleContainer: {
    flex: 1
  },
  recapModalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#ffffff'
  },
  recapModalSubtitle: {
    fontSize: 12,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  recapCloseBtn: {
    padding: 6,
    borderRadius: 16,
    backgroundColor: '#1e293b'
  },
  recapImageContainer: {
    flex: 1,
    padding: 12,
    justifyContent: 'center',
    alignItems: 'center'
  },
  recapImagePreview: {
    width: '100%',
    height: '100%',
    borderRadius: 16
  },
  recapModalFooter: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 28,
    gap: 12,
    backgroundColor: '#0f172a',
    borderTopWidth: 1,
    borderColor: THEME.colors.cardBorder
  },
  recapDownloadBtn: {
    flex: 1,
    backgroundColor: '#0284c7',
    paddingVertical: 13,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  recapShareBtn: {
    flex: 1,
    backgroundColor: '#059669',
    paddingVertical: 13,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  recapActionBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: 'bold'
  },
  historyTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10
  },
  emptyWrap: {
    padding: 16,
    paddingTop: 32
  },
  floatingBatchBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 84,
    flexDirection: 'row',
    gap: 10,
    padding: 10,
    borderRadius: THEME.borderRadius.lg,
    backgroundColor: THEME.colors.glassHigh,
    borderWidth: 1,
    borderColor: THEME.colors.primaryBorder,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 12
  },
  groupActionsCard: {
    marginTop: 12,
    gap: 10
  },
  groupActionsRow: {
    flexDirection: 'row',
    gap: 10
  },
  detailTrashCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.colors.errorContainer,
    borderWidth: 1,
    borderColor: THEME.colors.errorBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  gameCardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8
  },
  gameCardCompLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.textSecondary,
    flex: 1
  },
  tapToEditLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  detailHeaderActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  detailFetchScoresCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.colors.tertiaryContainer,
    borderWidth: 1,
    borderColor: THEME.colors.tertiaryBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  detailMenuCircleBtn: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center'
  },
  detailMenuSheet: {
    width: 268,
    backgroundColor: THEME.colors.surfaceHigh,
    borderRadius: THEME.borderRadius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    paddingVertical: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 12
  }
});
