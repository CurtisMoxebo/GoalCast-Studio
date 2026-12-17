import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Platform,
  BackHandler,
  Modal,
  Pressable,
  RefreshControl,
  Animated,
  Easing
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView, type VideoSource } from 'expo-video';
import * as ScreenOrientation from 'expo-screen-orientation';
import { THEME } from '../constants/theme';
import { MONO_FONT, GlassCard, StatusBadge } from './ui/FloodlightUI';
import type { XtreamCredentials } from '../services/iptvCredentialsStore';
import {
  buildXtreamStreamUrl,
  iptvService,
  type XtreamLiveStream,
  type XtreamEpgItem,
  type GroupedMatchChannels,
  type IptvLanguageGroup
} from '../services/iptvService';

export interface LiveDayGame {
  id: string;
  homeTeam: string;
  awayTeam: string;
  homeTeamLogo?: string;
  awayTeamLogo?: string;
  competition: string;
  competitionLogo?: string;
  kickoffTime: string;
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED';
  statusDetail: string;
  homeScore: number | null;
  awayScore: number | null;
}

interface IptvPlayerViewProps {
  creds: XtreamCredentials;
  /** When opened from Football tab */
  game?: LiveDayGame | null;
  groupedChannels?: GroupedMatchChannels | null;
  /** When opened directly from Live TV tab */
  directChannel?: XtreamLiveStream | null;
  isRefreshingChannels: boolean;
  onRefreshChannels: () => void;
  onBack: () => void;
}

const LANG_TABS: Array<{ key: IptvLanguageGroup; label: string; flag: string }> = [
  { key: 'FR', label: 'FR', flag: '🇫🇷' },
  { key: 'EN', label: 'EN', flag: '🇬🇧' },
  { key: 'ES', label: 'ES', flag: '🇪🇸' },
  { key: 'OTHER', label: 'Other', flag: '🌐' }
];

const MAX_CHANNEL_ATTEMPTS = 3;
const INITIAL_CONNECT_TIMEOUT_MS = 12000;

const LiveVideoPlayer: React.FC<{
  streamUrl: string;
  format: 'm3u8' | 'ts';
  fallbackExhausted: boolean;
  attemptNumber?: number;
  maxAttempts?: number;
  onStreamError: () => void;
  onRetry: () => void;
  onToggleFormat: () => void;
}> = ({
  streamUrl,
  format,
  fallbackExhausted,
  attemptNumber = 1,
  maxAttempts = 1,
  onStreamError,
  onRetry,
  onToggleFormat
}) => {
  const [playerState, setPlayerState] = useState<'loading' | 'rebuffering' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isAtLiveEdge, setIsAtLiveEdge] = useState<boolean>(true);
  const hasPlayedRef = useRef(false);
  const baselineLiveOffsetRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onErrorRef = useRef(onStreamError);
  onErrorRef.current = onStreamError;

  const source = useMemo<VideoSource>(
    () => ({
      uri: streamUrl,
      contentType: format === 'm3u8' ? 'hls' : 'auto',
      headers: {
        'User-Agent': 'GoalCastStudio/1.0'
      }
    }),
    [streamUrl, format]
  );

  const player = useVideoPlayer(source, (p) => {
    p.keepScreenOnWhilePlaying = true;
    p.staysActiveInBackground = true;
    p.timeUpdateEventInterval = 1;
    p.play();
  });

  const handleJumpToLive = () => {
    try {
      baselineLiveOffsetRef.current = null;
      setPlayerState('rebuffering');
      player.replace(source);
      player.play();
      setIsAtLiveEdge(true);
    } catch {
      onRetry();
    }
  };

  useEffect(() => {
    let connectTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!hasPlayedRef.current) {
        setErrorMsg('Stream timed out while connecting.');
        setPlayerState('error');
        setIsAtLiveEdge(false);
        onErrorRef.current();
      }
    }, INITIAL_CONNECT_TIMEOUT_MS);

    const clearConnectTimeout = () => {
      if (connectTimeout) {
        clearTimeout(connectTimeout);
        connectTimeout = null;
      }
    };

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const scheduleAutoReconnect = () => {
      clearReconnectTimer();
      baselineLiveOffsetRef.current = null;
      setPlayerState('rebuffering');
      setIsAtLiveEdge(false);
      reconnectTimerRef.current = setTimeout(() => {
        try {
          player.replace(source);
          player.play();
        } catch {
          // ignore if player is tearing down
        }
      }, 2000);
    };

    const statusSub = player.addListener('statusChange', (ev: any) => {
      if (ev?.status === 'readyToPlay') {
        clearConnectTimeout();
        clearReconnectTimer();
        hasPlayedRef.current = true;
        baselineLiveOffsetRef.current = null;
        setPlayerState('ready');
        setIsAtLiveEdge(true);
        setErrorMsg('');
        // Always auto-resume playback immediately when signal/buffer returns
        try {
          player.play();
        } catch {
          // ignore
        }
      } else if (ev?.status === 'loading') {
        setPlayerState(hasPlayedRef.current ? 'rebuffering' : 'loading');
      } else if (ev?.status === 'error') {
        clearConnectTimeout();
        setErrorMsg(ev?.error?.message || 'Unable to play this stream.');
        if (hasPlayedRef.current) {
          // Stream was already playing and hit a lag/signal drop — keep loading & auto-reconnect!
          scheduleAutoReconnect();
        } else {
          setPlayerState('error');
          setIsAtLiveEdge(false);
          onErrorRef.current();
        }
      }
    });

    const timeSub = player.addListener('timeUpdate', () => {
      try {
        if (!player.playing) {
          setIsAtLiveEdge(false);
          return;
        }
        const offset = player.currentOffsetFromLive;
        if (typeof offset === 'number' && Number.isFinite(offset) && offset >= 0) {
          // IPTV HLS streams naturally sit 15-45s behind wall-clock due to server transcoding + player buffer.
          // Capture the stream's natural live baseline on start, and only flag "GO LIVE" if we drift > 15s behind it.
          if (baselineLiveOffsetRef.current === null || offset < baselineLiveOffsetRef.current) {
            baselineLiveOffsetRef.current = offset;
          }
          setIsAtLiveEdge(offset - baselineLiveOffsetRef.current <= 15);
        } else if (player.duration > 0 && Number.isFinite(player.duration)) {
          const behind = player.duration - player.currentTime;
          setIsAtLiveEdge(behind <= 25);
        } else {
          setIsAtLiveEdge(true);
        }
      } catch {
        // ignore
      }
    });

    // If a live stream unexpectedly ends (dropped TS socket / stalled HLS playlist), auto-reconnect
    const endSub = player.addListener('playToEnd', () => {
      if (hasPlayedRef.current) {
        scheduleAutoReconnect();
      }
    });

    return () => {
      clearConnectTimeout();
      clearReconnectTimer();
      statusSub.remove();
      timeSub.remove();
      endSub.remove();
      try {
        player.pause();
      } catch {
        // ignore native teardown races
      }
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, [player, source]);

  return (
    <View style={styles.playerBox}>
      <VideoView
        player={player}
        style={styles.videoView}
        nativeControls={true}
        contentFit="contain"
        allowsPictureInPicture={true}
        startsPictureInPictureAutomatically={true}
        surfaceType={Platform.OS === 'android' ? 'textureView' : undefined}
        onFullscreenEnter={() => {
          ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
        }}
        onFullscreenExit={() => {
          ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        }}
      />

      {playerState === 'loading' || playerState === 'rebuffering' ? (
        <View pointerEvents="none" style={styles.playerOverlay}>
          <ActivityIndicator size="large" color={THEME.colors.primary} />
          <Text style={styles.overlayText}>
            {playerState === 'rebuffering'
              ? 'Signal lagging — reconnecting...'
              : maxAttempts > 1
                ? `Connecting (${format.toUpperCase()} · Try ${attemptNumber}/${maxAttempts})...`
                : `Connecting (${format.toUpperCase()})...`}
          </Text>
        </View>
      ) : null}

      {playerState === 'error' && fallbackExhausted ? (
        <View style={styles.playerOverlay}>
          <Ionicons name="alert-circle-outline" size={32} color={THEME.colors.error} />
          <Text style={styles.overlayTitle}>Stream Unavailable</Text>
          <Text style={styles.overlaySub} numberOfLines={2}>
            {errorMsg || 'Failed to load both HLS (.m3u8) and MPEG-TS (.ts) streams.'}
          </Text>
          <View style={styles.overlayActions}>
            <TouchableOpacity style={styles.overlayBtnPrimary} onPress={onRetry} activeOpacity={0.8}>
              <Ionicons name="refresh" size={14} color={THEME.colors.onPrimary} />
              <Text style={styles.overlayBtnPrimaryText}>Retry</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.overlayBtnSecondary} onPress={onToggleFormat} activeOpacity={0.8}>
              <Text style={styles.overlayBtnSecondaryText}>
                Try {format === 'm3u8' ? 'TS' : 'HLS'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      <TouchableOpacity
        style={[
          styles.livePill,
          playerState === 'ready' && isAtLiveEdge ? styles.livePillActive : styles.livePillBehind
        ]}
        onPress={handleJumpToLive}
        activeOpacity={0.8}
      >
        <View
          style={[
            styles.liveDot,
            playerState === 'ready' && isAtLiveEdge ? styles.liveDotActive : styles.liveDotBehind
          ]}
        />
        <Text
          style={[
            styles.livePillText,
            playerState === 'ready' && isAtLiveEdge
              ? styles.livePillTextActive
              : styles.livePillTextBehind
          ]}
        >
          {playerState === 'ready' && isAtLiveEdge ? 'LIVE' : 'GO LIVE'}
        </Text>
      </TouchableOpacity>
    </View>
  );
};

export const IptvPlayerView: React.FC<IptvPlayerViewProps> = ({
  creds,
  game,
  groupedChannels,
  directChannel,
  isRefreshingChannels,
  onRefreshChannels,
  onBack
}) => {
  const defaultLang = useMemo<IptvLanguageGroup>(() => {
    if (!groupedChannels) return 'FR';
    for (const tab of LANG_TABS) {
      if (groupedChannels[tab.key].length > 0) return tab.key;
    }
    return 'FR';
  }, [groupedChannels]);

  const [selectedLang, setSelectedLang] = useState<IptvLanguageGroup>(defaultLang);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [selectedStream, setSelectedStream] = useState<XtreamLiveStream | null>(() => {
    if (directChannel) return directChannel;
    if (groupedChannels) {
      const first = groupedChannels[defaultLang]?.[0]?.stream;
      if (first) return first;
    }
    return null;
  });
  const [streamFormat, setStreamFormat] = useState<'m3u8' | 'ts'>('ts');
  const [fallbackTried, setFallbackTried] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [channelAttempt, setChannelAttempt] = useState(1);
  const [allChannelsExhausted, setAllChannelsExhausted] = useState(false);
  const triedStreamIdsRef = useRef<Set<number>>(new Set());
  const [epgItems, setEpgItems] = useState<XtreamEpgItem[]>([]);
  const [isLoadingEpg, setIsLoadingEpg] = useState(false);

  // Flat ordered list of all football match channels across FR -> EN -> ES -> Other for auto-failover
  const orderedFootballChannels = useMemo(() => {
    if (!game || !groupedChannels) return [];
    const list: Array<{ lang: IptvLanguageGroup; stream: XtreamLiveStream }> = [];
    for (const tab of LANG_TABS) {
      for (const item of groupedChannels[tab.key] || []) {
        list.push({ lang: tab.key, stream: item.stream });
      }
    }
    return list;
  }, [game, groupedChannels]);
  const [showEpg, setShowEpg] = useState(false);
  const [epgMounted, setEpgMounted] = useState(false);
  const epgAnim = useRef(new Animated.Value(0)).current;

  const toggleEpg = () => {
    if (!showEpg) {
      setShowEpg(true);
      setEpgMounted(true);
      Animated.timing(epgAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false
      }).start();
    } else {
      setShowEpg(false);
      Animated.timing(epgAnim, {
        toValue: 0,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false
      }).start(({ finished }) => {
        if (finished) {
          setEpgMounted(false);
        }
      });
    }
  };

  // Android hardware back button closes player back to the games / Live TV list
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  // Sync default channel when groupedChannels refreshes and no stream is selected yet
  useEffect(() => {
    if (directChannel) {
      setSelectedStream(directChannel);
      return;
    }
    if (!selectedStream && groupedChannels) {
      const list = groupedChannels[selectedLang];
      if (list && list.length > 0) {
        setSelectedStream(list[0].stream);
      } else {
        for (const tab of LANG_TABS) {
          if (groupedChannels[tab.key].length > 0) {
            setSelectedLang(tab.key);
            setSelectedStream(groupedChannels[tab.key][0].stream);
            break;
          }
        }
      }
    }
  }, [directChannel, groupedChannels, selectedLang, selectedStream]);

  const loadEpg = useCallback(
    async (streamId: number) => {
      setIsLoadingEpg(true);
      try {
        const items = await iptvService.fetchShortEpg(creds, streamId);
        setEpgItems(items);
      } finally {
        setIsLoadingEpg(false);
      }
    },
    [creds]
  );

  // Reset to .ts first whenever channel changes, and load its EPG
  useEffect(() => {
    setStreamFormat('ts');
    setFallbackTried(false);
    setRetryNonce(0);
    setChannelAttempt(1);
    setAllChannelsExhausted(false);
    if (!selectedStream) {
      setEpgItems([]);
      return;
    }
    loadEpg(selectedStream.stream_id);
  }, [selectedStream?.stream_id, loadEpg]);

  const streamUrl = useMemo(() => {
    if (!selectedStream) return null;
    return buildXtreamStreamUrl(creds, selectedStream.stream_id, streamFormat);
  }, [creds, selectedStream, streamFormat]);

  const handleStreamError = useCallback(() => {
    // 1. Within the current attempt, try TS first then fall back to HLS (.m3u8)
    if (streamFormat === 'ts' && !fallbackTried) {
      setFallbackTried(true);
      setStreamFormat('m3u8');
      return;
    }

    // 2. Football TV auto-retry & auto-failover (3 total tries per channel, then next channel / next language)
    if (game && orderedFootballChannels.length > 0 && selectedStream) {
      if (channelAttempt < MAX_CHANNEL_ATTEMPTS) {
        setChannelAttempt((prev) => prev + 1);
        setStreamFormat('ts');
        setFallbackTried(false);
        setRetryNonce((n) => n + 1);
        return;
      }

      // All 3 attempts failed on this channel — mark it tried and advance to the next untried channel
      triedStreamIdsRef.current.add(selectedStream.stream_id);

      const currentIdx = orderedFootballChannels.findIndex(
        (c) => c.stream.stream_id === selectedStream.stream_id
      );
      const total = orderedFootballChannels.length;
      let nextCandidate: { lang: IptvLanguageGroup; stream: XtreamLiveStream } | null = null;

      for (let offset = 1; offset <= total; offset++) {
        const idx = ((currentIdx >= 0 ? currentIdx : 0) + offset) % total;
        const cand = orderedFootballChannels[idx];
        if (!triedStreamIdsRef.current.has(cand.stream.stream_id)) {
          nextCandidate = cand;
          break;
        }
      }

      if (nextCandidate) {
        setSelectedLang(nextCandidate.lang);
        setSelectedStream(nextCandidate.stream);
        return;
      }

      // Every available channel across all languages has been tried 3 times
      setAllChannelsExhausted(true);
      setFallbackTried(true);
      return;
    }

    // 3. Direct Live TV channel (non-football): mark fallback exhausted
    setFallbackTried(true);
  }, [streamFormat, fallbackTried, game, orderedFootballChannels, selectedStream, channelAttempt]);

  const handleRefreshAll = () => {
    onRefreshChannels();
    if (selectedStream) {
      loadEpg(selectedStream.stream_id);
    }
  };

  const activeChannels = groupedChannels ? groupedChannels[selectedLang] || [] : [];

  const formatEpgTime = (raw: string) => {
    const match = raw.match(/\b(\d{2}:\d{2})/);
    return match ? match[1] : raw;
  };

  return (
    <View style={styles.screen}>
      {/* Video Player (spans all the way up to the status/notification bar) */}
      <View style={styles.playerWrapper}>
        {streamUrl ? (
          <LiveVideoPlayer
            key={`${selectedStream?.stream_id}_${streamFormat}_${channelAttempt}_${retryNonce}`}
            streamUrl={streamUrl}
            format={streamFormat}
            fallbackExhausted={
              game
                ? allChannelsExhausted
                : fallbackTried && streamFormat === 'm3u8'
            }
            attemptNumber={channelAttempt}
            maxAttempts={game ? MAX_CHANNEL_ATTEMPTS : 1}
            onStreamError={handleStreamError}
            onRetry={() => {
              triedStreamIdsRef.current.clear();
              setAllChannelsExhausted(false);
              setChannelAttempt(1);
              setFallbackTried(false);
              setStreamFormat('ts');
              setRetryNonce((n) => n + 1);
            }}
            onToggleFormat={() => {
              setStreamFormat((prev) => (prev === 'm3u8' ? 'ts' : 'm3u8'));
              setRetryNonce((n) => n + 1);
            }}
          />
        ) : (
          <View style={styles.emptyPlayer}>
            <Ionicons name="tv-outline" size={40} color={THEME.colors.textMuted} />
            <Text style={styles.emptyPlayerText}>
              {game
                ? 'No matching channel found yet. Select one below or pull down to refresh.'
                : 'Select a channel to start streaming.'}
            </Text>
          </View>
        )}

        <TouchableOpacity
          onPress={onBack}
          style={styles.floatingBackBtn}
          activeOpacity={0.75}
        >
          <Ionicons name="arrow-back" size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      {/* Stream Info + Manual Format Switch */}
      {selectedStream ? (
        <View style={styles.nowPlayingBar}>
          <View style={{ flex: 1 }}>
            {!game ? <Text style={styles.nowPlayingLabel}>NOW PLAYING</Text> : null}
            <Text style={styles.nowPlayingName} numberOfLines={1}>
              {game ? `${game.homeTeam} vs ${game.awayTeam}` : selectedStream.name}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.formatSwitchBtn}
            onPress={() => {
              setFallbackTried(true);
              setStreamFormat((prev) => (prev === 'm3u8' ? 'ts' : 'm3u8'));
              setRetryNonce((n) => n + 1);
            }}
            activeOpacity={0.8}
          >
            <Text style={styles.formatSwitchText}>
              {streamFormat === 'm3u8' ? 'Switch to TS' : 'Switch to HLS'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.epgToggleBtn}
            onPress={toggleEpg}
            activeOpacity={0.8}
          >
            <Animated.View
              style={{
                transform: [
                  {
                    rotate: epgAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: ['0deg', '180deg']
                    })
                  }
                ]
              }}
            >
              <Ionicons
                name="chevron-down"
                size={18}
                color={showEpg ? THEME.colors.primary : THEME.colors.textSecondary}
              />
            </Animated.View>
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshingChannels || isLoadingEpg}
            onRefresh={handleRefreshAll}
            tintColor={THEME.colors.primary}
          />
        }
      >
        {/* Collapsible EPG Section (smoothly animated on reveal/hide) */}
        {epgMounted ? (
          <Animated.View
            style={{
              overflow: 'hidden',
              opacity: epgAnim,
              maxHeight: epgAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 560]
              }),
              transform: [
                {
                  translateY: epgAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-10, 0]
                  })
                }
              ]
            }}
          >
            <GlassCard style={styles.card}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>EPG · PROGRAMME GUIDE</Text>
                {isLoadingEpg ? <ActivityIndicator size="small" color={THEME.colors.primary} /> : null}
              </View>

              {!isLoadingEpg && epgItems.length === 0 ? (
                <Text style={styles.emptyListText}>No EPG programme data available for this channel.</Text>
              ) : (
                <View style={styles.epgList}>
                  {epgItems.map((item) => (
                    <View key={item.id} style={[styles.epgRow, item.isLive && styles.epgRowLive]}>
                      <View style={styles.epgTop}>
                        <Text style={styles.epgTime}>
                          {formatEpgTime(item.start)} – {formatEpgTime(item.end)}
                        </Text>
                        {item.isLive ? <StatusBadge label="ON NOW" tone="success" dot mono /> : null}
                      </View>
                      <Text style={styles.epgTitle}>{item.title || 'Untitled Programme'}</Text>
                      {item.description ? (
                        <Text style={styles.epgDesc} numberOfLines={2}>
                          {item.description}
                        </Text>
                      ) : null}
                    </View>
                  ))}
                </View>
              )}
            </GlassCard>
          </Animated.View>
        ) : null}

        {/* Channel Selector (Football Match Mode) */}
        {game && groupedChannels ? (
          <GlassCard style={styles.card}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>MATCH CHANNELS</Text>
              <TouchableOpacity
                style={styles.langDropdownBtn}
                onPress={() => setLangMenuOpen(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.langDropdownFlag}>
                  {LANG_TABS.find((t) => t.key === selectedLang)?.flag || '🌐'}
                </Text>
                <Text style={styles.langDropdownText}>
                  {LANG_TABS.find((t) => t.key === selectedLang)?.label || 'FR'}
                </Text>
                <Ionicons name="chevron-down" size={14} color={THEME.colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {activeChannels.length === 0 ? (
              <Text style={styles.emptyListText}>
                No {selectedLang === 'OTHER' ? 'Other' : selectedLang} channels matched this game.
              </Text>
            ) : (
              <View style={styles.channelList}>
                {activeChannels.map(({ stream, parsed }) => {
                  const isSelected = selectedStream?.stream_id === stream.stream_id;
                  return (
                    <TouchableOpacity
                      key={stream.stream_id}
                      style={[styles.channelRow, isSelected && styles.channelRowActive]}
                      onPress={() => {
                        triedStreamIdsRef.current.clear();
                        setAllChannelsExhausted(false);
                        setChannelAttempt(1);
                        setSelectedStream(stream);
                      }}
                      activeOpacity={0.8}
                    >
                      <View style={{ flex: 1 }}>
                        <View style={styles.channelTopRow}>
                          <StatusBadge
                            label={parsed.status}
                            tone={parsed.status === 'LIVE' ? 'success' : 'warning'}
                            dot
                            mono
                          />
                          <Text style={styles.channelLabel} numberOfLines={1}>
                            {parsed.channelLabel}
                          </Text>
                        </View>
                        <Text style={styles.channelRaw} numberOfLines={1}>
                          {parsed.teamA} vs {parsed.teamB}
                        </Text>
                      </View>
                      <Ionicons
                        name={isSelected ? 'radio-button-on' : 'play-circle-outline'}
                        size={22}
                        color={isSelected ? THEME.colors.primary : THEME.colors.textSecondary}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </GlassCard>
        ) : null}
      </ScrollView>
      {/* Language Dropdown Modal */}
      {groupedChannels ? (
        <Modal
          visible={langMenuOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setLangMenuOpen(false)}
        >
          <Pressable style={styles.langModalBackdrop} onPress={() => setLangMenuOpen(false)}>
            <Pressable style={styles.langModalCard} onPress={() => {}}>
              <Text style={styles.langModalTitle}>SELECT LANGUAGE</Text>
              {LANG_TABS.map((tab) => {
                const active = selectedLang === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[styles.langOptionRow, active && styles.langOptionRowActive]}
                    onPress={() => {
                      setSelectedLang(tab.key);
                      setLangMenuOpen(false);
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.langOptionFlag}>{tab.flag}</Text>
                    <Text style={[styles.langOptionLabel, active && styles.langOptionLabelActive]}>
                      {tab.label}
                    </Text>
                    {active ? (
                      <Ionicons name="checkmark" size={16} color={THEME.colors.primary} />
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    justifyContent: 'center',
    alignItems: 'center'
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  headerSub: {
    fontSize: 11,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  playerWrapper: {
    width: '100%',
    position: 'relative'
  },
  floatingBackBtn: {
    position: 'absolute',
    top: 10,
    left: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(10, 14, 18, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    justifyContent: 'center',
    alignItems: 'center'
  },
  playerBox: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000',
    position: 'relative'
  },
  videoView: {
    width: '100%',
    height: '100%'
  },
  playerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(6, 9, 14, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 22,
    gap: 8
  },
  overlayText: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    color: THEME.colors.textPrimary
  },
  overlayTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  overlaySub: {
    fontSize: 12,
    color: THEME.colors.textSecondary,
    textAlign: 'center'
  },
  overlayActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4
  },
  overlayBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: THEME.colors.primary
  },
  overlayBtnPrimaryText: {
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.onPrimary
  },
  overlayBtnSecondary: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  overlayBtnSecondaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  livePill: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1
  },
  livePillActive: {
    backgroundColor: 'rgba(10, 14, 18, 0.78)',
    borderColor: 'rgba(239, 68, 68, 0.7)'
  },
  livePillBehind: {
    backgroundColor: 'rgba(10, 14, 18, 0.78)',
    borderColor: 'rgba(255, 255, 255, 0.28)'
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  liveDotActive: {
    backgroundColor: '#EF4444'
  },
  liveDotBehind: {
    backgroundColor: THEME.colors.textMuted
  },
  livePillText: {
    fontSize: 10,
    fontWeight: '900',
    fontFamily: MONO_FONT,
    letterSpacing: 0.6
  },
  livePillTextActive: {
    color: '#FFFFFF'
  },
  livePillTextBehind: {
    color: THEME.colors.textSecondary
  },
  emptyPlayer: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#090B0E',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    gap: 10
  },
  emptyPlayerText: {
    fontSize: 13,
    color: THEME.colors.textMuted,
    textAlign: 'center'
  },
  nowPlayingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.outlineVariant
  },
  nowPlayingLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
    color: THEME.colors.primary
  },
  nowPlayingName: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textPrimary,
    marginTop: 1
  },
  formatSwitchBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  formatSwitchText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  epgToggleBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    justifyContent: 'center',
    alignItems: 'center'
  },
  scroll: {
    flex: 1
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 110,
    gap: 14
  },
  card: {
    padding: 14,
    gap: 12
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
    color: THEME.colors.textPrimary
  },
  sectionCount: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted
  },
  langDropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  langDropdownFlag: {
    fontSize: 14
  },
  langDropdownText: {
    fontSize: 12,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    color: THEME.colors.textPrimary
  },
  langModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28
  },
  langModalCard: {
    width: '100%',
    maxWidth: 300,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    padding: 14,
    gap: 8
  },
  langModalTitle: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    color: THEME.colors.textMuted,
    marginBottom: 4
  },
  langOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  langOptionRowActive: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(243, 231, 0, 0.1)'
  },
  langOptionFlag: {
    fontSize: 16
  },
  langOptionLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  langOptionLabelActive: {
    color: THEME.colors.primary
  },
  langOptionCount: {
    fontSize: 12,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  channelList: {
    gap: 8
  },
  channelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  channelRowActive: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(243, 231, 0, 0.08)'
  },
  channelTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  channelLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  channelRaw: {
    fontSize: 11,
    color: THEME.colors.textMuted,
    marginTop: 4
  },
  emptyListText: {
    fontSize: 12,
    color: THEME.colors.textMuted,
    textAlign: 'center',
    paddingVertical: 12
  },
  epgList: {
    gap: 8
  },
  epgRow: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    gap: 4
  },
  epgRowLive: {
    borderColor: THEME.colors.success
  },
  epgTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  epgTime: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    color: THEME.colors.primary,
    fontWeight: '700'
  },
  epgTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  epgDesc: {
    fontSize: 11,
    color: THEME.colors.textSecondary,
    lineHeight: 16
  }
});
