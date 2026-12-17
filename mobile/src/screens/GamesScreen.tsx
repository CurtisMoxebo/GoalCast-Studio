import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  TextInput,
  Image,
  StyleSheet,
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  BackHandler,
  Modal,
  Animated,
  Easing
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../constants/theme';
import { PROD_API_HOST, LOCAL_DEV_FALLBACK } from '../constants/config';
import { UpcomingGame, PredictionSelection, BettingOption, MediaAsset, VoiceOption, VideoSettings } from '../types';
import { mobileApi } from '../services/api';
import { sessionStore } from '../services/sessionStore';
import {
  draftStorage,
  PersistedVideoSettings,
  extractDateOnly,
  filterDraftByFutureGameDate
} from '../services/draftStorage';
import {
  getUserTimezone,
  getTodayDateString,
  getTomorrowDateString,
  formatNavDisplayDate,
  getNextDayString,
  getPreviousDayString,
  canGoBackDate,
  buildSimulationDefaultDescription
} from '../utils/dateUtils';
import { filterGamesBySearchQuery, groupGamesByCompetition } from '../utils/gameUtils';
import { triggerHaptic } from '../utils/haptics';
import { CompetitionCard } from '../components/CompetitionCard';
import { PredictionPickerModal } from '../components/PredictionPickerModal';
import { CorrectScorePickerModal } from '../components/CorrectScorePickerModal';
import { VideoSettingsWizard } from '../components/VideoSettingsWizard';
import { PreviewModal } from '../components/PreviewModal';
import {
  StudioHeader,
  TaskHeader,
  GlassCard,
  StudioButton,
  StatusBadge,
  EmptyStateCard,
  SearchBarInput,
  DatePillStrip,
  DatePillItem,
  SkeletonFixtureCard,
  MONO_FONT
} from '../components/ui/FloodlightUI';

export const GamesScreen: React.FC<{
  onFocusFlowChange?: (focused: boolean) => void;
}> = ({ onFocusFlowChange }) => {
  const userTimezone = getUserTimezone();

  // Home Hub mode: choose between Normal Predictions, Correct Score, and Match Simulator
  const [homeMode, setHomeMode] = useState<'HUB' | 'NORMAL' | 'CORRECT_SCORE' | 'SIMULATION'>('HUB');
  const isCorrectScoreMode = homeMode === 'CORRECT_SCORE';
  const isSimulationMode = homeMode === 'SIMULATION';
  const [isStartingSimulation, setIsStartingSimulation] = useState(false);
  const [pendingSimGame, setPendingSimGame] = useState<UpcomingGame | null>(null);

  // Correct Score mode state (separate from Normal Predictions draft)
  const [csScores, setCsScores] = useState<
    Record<string, { homeScore: number; awayScore: number }>
  >({});
  const [csSelectionOrder, setCsSelectionOrder] = useState<string[]>([]);
  const [csReasons, setCsReasons] = useState<Record<string, string>>({});

  // Selected date state: defaults to session stored date or strictly to tomorrow
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return sessionStore.getSelectedDate() || getTomorrowDateString();
  });
  const [games, setGames] = useState<UpcomingGame[]>(() => {
    const initialDate = sessionStore.getSelectedDate() || getTomorrowDateString();
    return sessionStore.getGames(initialDate) || [];
  });
  const [isLoadingGames, setIsLoadingGames] = useState(() => {
    const initialDate = sessionStore.getSelectedDate() || getTomorrowDateString();
    return !sessionStore.hasGames(initialDate);
  });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Search filter query & focus state
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  // Predictions map: gameId -> PredictionSelection[] (restored from session store)
  const [gameSelections, setGameSelections] = useState<Record<string, PredictionSelection[]>>(() => {
    return sessionStore.getSelections();
  });

  // Explicit order in which games were selected (avoids JS Object.keys numeric-key sorting)
  const [selectionOrder, setSelectionOrder] = useState<string[]>(() => {
    return sessionStore.getSelectionOrder();
  });

  // Per-game spoken reasons map: gameId -> reason string (restored from session store)
  const [gameReasons, setGameReasons] = useState<Record<string, string>>(() => {
    return sessionStore.getReasons();
  });

  // Per-game date map (YYYY-MM-DD, date-only) so expired games (<= today) are never restored
  const [gameDates, setGameDates] = useState<Record<string, string>>(() => {
    return sessionStore.getGameDates();
  });

  // Persisted video settings draft (restored from session store / device disk)
  const [videoSettingsDraft, setVideoSettingsDraft] = useState<PersistedVideoSettings | null>(() => {
    return sessionStore.getVideoSettingsDraft();
  });

  // Guard so we never overwrite disk draft before hydration completes on app startup
  const [isDraftHydrated, setIsDraftHydrated] = useState(false);

  // Hydrate saved draft from device storage on app startup, dropping any game whose date <= today
  useEffect(() => {
    let isMounted = true;
    (async () => {
      const saved = await draftStorage.loadDraft();
      if (!isMounted) return;

      if (saved) {
        const filtered = filterDraftByFutureGameDate(saved);
        if (filtered.selectedDate) {
          setSelectedDate(filtered.selectedDate);
        }
        setGameSelections(filtered.gameSelections);
        setSelectionOrder(filtered.selectionOrder);
        setGameReasons(filtered.gameReasons);
        setGameDates(filtered.gameDates || {});
        if (filtered.videoSettings) {
          setVideoSettingsDraft(filtered.videoSettings);
        }
      }

      setIsDraftHydrated(true);
    })();

    return () => {
      isMounted = false;
    };
  }, []);

  // Sync selected date, selections, selection order, reasons, gameDates & video settings to sessionStore
  useEffect(() => {
    sessionStore.setSelectedDate(selectedDate);
  }, [selectedDate]);

  useEffect(() => {
    sessionStore.setSelections(gameSelections);
  }, [gameSelections]);

  useEffect(() => {
    sessionStore.setSelectionOrder(selectionOrder);
  }, [selectionOrder]);

  useEffect(() => {
    sessionStore.setReasons(gameReasons);
  }, [gameReasons]);

  useEffect(() => {
    sessionStore.setGameDates(gameDates);
  }, [gameDates]);

  useEffect(() => {
    sessionStore.setVideoSettingsDraft(videoSettingsDraft);
  }, [videoSettingsDraft]);

  // Persist all user selections & video settings to device storage on every change
  useEffect(() => {
    if (!isDraftHydrated) return;

    const hasSelections = Object.values(gameSelections).some((list) => list && list.length > 0);
    const hasReasons = Object.values(gameReasons).some((r) => Boolean(r && r.trim()));
    const hasVideoSettings = videoSettingsDraft !== null;

    if (hasSelections || hasReasons || hasVideoSettings) {
      draftStorage.saveDraft({
        selectedDate,
        gameSelections,
        selectionOrder,
        gameReasons,
        gameDates,
        videoSettings: videoSettingsDraft
      });
    } else {
      draftStorage.clearDraft();
    }
  }, [isDraftHydrated, selectedDate, gameSelections, selectionOrder, gameReasons, gameDates, videoSettingsDraft]);

  // Filter to show only games with predictions
  const [showOnlyPredicted, setShowOnlyPredicted] = useState(false);

  // Total games with at least one prediction, strictly in user selection order
  const gamesWithPredictions = useMemo(() => {
    const ordered = selectionOrder.filter(
      (gId) => (gameSelections[gId] || []).length > 0
    );
    const orderedSet = new Set(ordered);
    const extras = Object.keys(gameSelections).filter(
      (gId) => !orderedSet.has(gId) && (gameSelections[gId] || []).length > 0
    );
    return [...ordered, ...extras];
  }, [gameSelections, selectionOrder]);

  const csSelectionsMap = useMemo<Record<string, PredictionSelection[]>>(() => {
    const out: Record<string, PredictionSelection[]> = {};
    for (const [gId, score] of Object.entries(csScores)) {
      out[gId] = [
        {
          code: `CS_${score.homeScore}_${score.awayScore}`,
          label: `Exact Score ${score.homeScore} - ${score.awayScore}`,
          category: 'RESULT',
          spokenText: `${score.homeScore} to ${score.awayScore}`
        }
      ];
    }
    return out;
  }, [csScores]);

  const csGamesWithPredictions = useMemo(() => {
    const ordered = csSelectionOrder.filter((gId) => Boolean(csScores[gId]));
    const orderedSet = new Set(ordered);
    const extras = Object.keys(csScores).filter((gId) => !orderedSet.has(gId));
    return [...ordered, ...extras];
  }, [csScores, csSelectionOrder]);

  const activeSelectionsMap = isCorrectScoreMode ? csSelectionsMap : gameSelections;
  const activePredictedGameIds = isCorrectScoreMode ? csGamesWithPredictions : gamesWithPredictions;
  const hasAnyPredictions = activePredictedGameIds.length > 0;

  // Auto-disable showOnlyPredicted if all predictions are cleared
  useEffect(() => {
    if (!hasAnyPredictions && showOnlyPredicted) {
      setShowOnlyPredicted(false);
    }
  }, [hasAnyPredictions, showOnlyPredicted]);

  // Selection mode for AI prediction batching
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedGameIdsForAi, setSelectedGameIdsForAi] = useState<string[]>([]);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  // Betting options from backend
  const [bettingOptions, setBettingOptions] = useState<BettingOption[]>([]);

  // Active game for full-page market picker (with slide-up/slide-down transition)
  const [activeGameForPicker, setActiveGameForPicker] = useState<UpcomingGame | null>(null);
  const pickerSlideAnim = useRef(new Animated.Value(0)).current;

  const openGamePicker = (game: UpcomingGame) => {
    triggerHaptic();
    pickerSlideAnim.setValue(0);
    setActiveGameForPicker(game);
    Animated.timing(pickerSlideAnim, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true
    }).start();
  };

  const closeGamePicker = () => {
    Animated.timing(pickerSlideAnim, {
      toValue: 0,
      duration: 220,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true
    }).start(({ finished }) => {
      if (finished) {
        setActiveGameForPicker(null);
      }
    });
  };

  // Filter games based on today's not-yet-started kickoff rule, predictions filter, and search query
  const filteredGames = useMemo(() => {
    let list = games;
    if (selectedDate === getTodayDateString()) {
      const nowMs = Date.now();
      list = list.filter((g) => {
        const kickoffMs = new Date(g.kickoffTime).getTime();
        return !isNaN(kickoffMs) && kickoffMs > nowMs;
      });
    }
    if (showOnlyPredicted) {
      list = list.filter((g) => (activeSelectionsMap[g.id] || []).length > 0);
    }
    return filterGamesBySearchQuery(list, searchQuery);
  }, [games, selectedDate, searchQuery, showOnlyPredicted, activeSelectionsMap]);

  // Group filtered games into sections by competition
  const sections = useMemo(() => {
    return groupGamesByCompetition(filteredGames);
  }, [filteredGames]);

  // Wizard & Preview State
  const [isWizardActive, setIsWizardActive] = useState(false);
  const [availableVideos, setAvailableVideos] = useState<MediaAsset[]>([]);
  const [availableAudio, setAvailableAudio] = useState<MediaAsset[]>([]);
  const [availableVoices, setAvailableVoices] = useState<VoiceOption[]>([]);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);

  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const [previewGroupId, setPreviewGroupId] = useState<string | null>(null);
  const [previewDescription, setPreviewDescription] = useState('');
  const [previewThumbTime, setPreviewThumbTime] = useState(3.0);
  const [previewScheduledTime, setPreviewScheduledTime] = useState<string | undefined>(undefined);
  const [isPreviewModalVisible, setIsPreviewModalVisible] = useState(false);

  // Load betting options and media assets on mount + refresh whenever server resources change
  useEffect(() => {
    mobileApi.fetchBettingOptions().then((res) => {
      setBettingOptions(res.options || []);
    }).catch(console.warn);

    const loadMedia = () => {
      mobileApi.fetchMediaAssets().then((res) => {
        setAvailableVideos(res.backgroundVideos || []);
        setAvailableAudio(res.backgroundAudio || []);
        setAvailableVoices(res.voices || []);
      }).catch(console.warn);
    };

    loadMedia();
    const unsubscribe = mobileApi.onMediaAssetsChanged(loadMedia);
    return unsubscribe;
  }, []);

  // Fetch games whenever selectedDate changes (uses session cache if date is already loaded)
  useEffect(() => {
    loadGamesForDate(selectedDate, true, false);
  }, [selectedDate]);

  // Keep bottom nav bar visible on fixture pages; only hide inside full-screen picker or video wizard
  useEffect(() => {
    onFocusFlowChange?.(isWizardActive || (!isCorrectScoreMode && activeGameForPicker !== null));
  }, [isWizardActive, isCorrectScoreMode, activeGameForPicker, onFocusFlowChange]);

  // Handle device back action: close picker page -> cancel selection mode -> exit wizard -> return to Home Hub
  useEffect(() => {
    if (!activeGameForPicker && !isSelectionMode && !isWizardActive && homeMode === 'HUB') return;

    const onBackPress = () => {
      if (isPreviewModalVisible) {
        return false;
      }
      if (activeGameForPicker) {
        if (isCorrectScoreMode) {
          setActiveGameForPicker(null);
        } else {
          closeGamePicker();
        }
        return true;
      }
      if (isSelectionMode) {
        setIsSelectionMode(false);
        setSelectedGameIdsForAi([]);
        return true;
      }
      if (isWizardActive) {
        setIsWizardActive(false);
        return true;
      }
      if (homeMode !== 'HUB') {
        setShowOnlyPredicted(false);
        setSearchQuery('');
        setHomeMode('HUB');
        return true;
      }
      return false;
    };

    const backSubscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);

    return () => {
      backSubscription.remove();
    };
  }, [activeGameForPicker, isSelectionMode, isWizardActive, isPreviewModalVisible, homeMode]);

  const loadGamesForDate = async (
    dateStr: string,
    showLoadingIndicator = true,
    forceRefresh = false
  ) => {
    // If not forcing refresh and games for this date exist in session cache, use them instantly!
    if (!forceRefresh && sessionStore.hasGames(dateStr)) {
      const cached = sessionStore.getGames(dateStr) || [];
      setGames(cached);
      setFetchError(null);
      setIsLoadingGames(false);
      return;
    }

    if (showLoadingIndicator) {
      setIsLoadingGames(true);
    }
    setFetchError(null);

    try {
      const fetched = await mobileApi.fetchGames(dateStr, userTimezone);
      sessionStore.setGames(dateStr, fetched);
      setGames(fetched);
    } catch (err: any) {
      setFetchError(err?.message || 'Could not load matches from server');
      if (forceRefresh || !sessionStore.hasGames(dateStr)) {
        setGames([]);
      }
    } finally {
      setIsLoadingGames(false);
    }
  };

  const handlePullToRefresh = async () => {
    setIsRefreshing(true);
    await loadGamesForDate(selectedDate, false, true);
    setIsRefreshing(false);
  };

  // Date Navigation (Horizontal Date Pill Strip for Mockups 2, 4, 5)
  const displayDateLabel = formatNavDisplayDate(selectedDate);

  const datePills = useMemo<DatePillItem[]>(() => {
    const items: DatePillItem[] = [];
    const todayStr = getTodayDateString();
    let cursor = todayStr;
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    for (let i = 0; i < 7; i++) {
      const [y, m, d] = cursor.split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      const dow = dayNames[dt.getDay()] || '';
      const shortLabel = `${dow} ${d}`;
      items.push({
        key: cursor,
        label: i === 0 ? `Today · ${shortLabel}` : shortLabel,
        isToday: i === 0
      });
      cursor = getNextDayString(cursor);
    }
    return items;
  }, []);

  const handleSelectDatePill = (dateStr: string) => {
    if (dateStr === selectedDate) return;
    triggerHaptic();
    setSelectedDate(dateStr);
    setSelectedGameIdsForAi([]);
    setIsSelectionMode(false);
    setShowOnlyPredicted(false);
    setSearchQuery('');
  };

  // Long press on a game enables selection mode and selects this game
  const handleLongPressGame = (gameId: string) => {
    triggerHaptic();
    setIsSelectionMode(true);
    setSelectedGameIdsForAi((prev) => {
      if (prev.includes(gameId)) {
        return prev;
      }
      if (prev.length >= 10) {
        Alert.alert('Limit Reached', 'You can select at most 10 games for AI prediction.');
        return prev;
      }
      return [...prev, gameId];
    });
  };

  const handleToggleSelectForAi = (gameId: string) => {
    setSelectedGameIdsForAi((prev) => {
      let next: string[];
      if (prev.includes(gameId)) {
        next = prev.filter((id) => id !== gameId);
      } else {
        if (prev.length >= 10) {
          Alert.alert('Limit Reached', 'You can select at most 10 games for AI prediction.');
          return prev;
        }
        next = [...prev, gameId];
      }

      // When no game is selected, disable selection mode automatically
      if (next.length === 0) {
        setIsSelectionMode(false);
      }
      return next;
    });
  };

  const handleRunAiPrediction = async () => {
    if (selectedGameIdsForAi.length === 0) {
      Alert.alert('Selection Required', 'Please select at least 1 match for AI prediction.');
      return;
    }

    // Preserve exact order in which user tapped games in AI selection mode
    const matchesToPredict = selectedGameIdsForAi
      .map((id) => games.find((g) => g.id === id))
      .filter((g): g is UpcomingGame => Boolean(g));
    setIsGeneratingAi(true);

    try {
      if (isCorrectScoreMode) {
        const aiScores = await mobileApi.requestAiCorrectScores(matchesToPredict);
        const nextScores = { ...csScores };
        const nextReasons = { ...csReasons };
        const predictedIds = new Set<string>();

        for (const item of aiScores) {
          nextScores[item.gameId] = {
            homeScore: item.homeScore,
            awayScore: item.awayScore
          };
          if (item.reason) {
            nextReasons[item.gameId] = item.reason;
          }
          predictedIds.add(item.gameId);
        }

        setCsScores(nextScores);
        setCsReasons(nextReasons);
        setCsSelectionOrder((prev) => {
          const next = [...prev];
          for (const id of selectedGameIdsForAi) {
            if (predictedIds.has(id) && !next.includes(id)) {
              next.push(id);
            }
          }
          return next;
        });
        setIsSelectionMode(false);
        setSelectedGameIdsForAi([]);
        return;
      }

      const predictions = await mobileApi.requestBestValuePicks(matchesToPredict);

      const updatedMap = { ...gameSelections };
      const updatedReasons = { ...gameReasons };
      const predictedIds = new Set<string>();
      for (const item of predictions) {
        const mapped = item.predictions.map((p) => ({
          code: p.code,
          label: p.label,
          category: p.category,
          spokenText: p.spokenText
        }));
        updatedMap[item.gameId] = mapped;
        if (item.reason) {
          updatedReasons[item.gameId] = item.reason;
        }
        if (mapped.length > 0) {
          predictedIds.add(item.gameId);
        }
      }

      setGameSelections(updatedMap);
      setGameReasons(updatedReasons);
      setGameDates((prev) => {
        const next = { ...prev };
        for (const match of matchesToPredict) {
          if (predictedIds.has(match.id)) {
            next[match.id] = extractDateOnly(match.kickoffTime) || selectedDate;
          }
        }
        return next;
      });
      setSelectionOrder((prev) => {
        const next = [...prev];
        for (const id of selectedGameIdsForAi) {
          if (predictedIds.has(id) && !next.includes(id)) {
            next.push(id);
          }
        }
        return next;
      });
      setIsSelectionMode(false);
      setSelectedGameIdsForAi([]);
    } catch (err: any) {
      Alert.alert('AI Error', err?.message || 'Failed to generate AI predictions');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handleRemoveSelection = (gameId: string, code: string) => {
    if (isCorrectScoreMode) {
      setCsScores((prev) => {
        const next = { ...prev };
        delete next[gameId];
        return next;
      });
      setCsSelectionOrder((prev) => prev.filter((id) => id !== gameId));
      setCsReasons((prev) => {
        const next = { ...prev };
        delete next[gameId];
        return next;
      });
      return;
    }

    const current = gameSelections[gameId] || [];
    const remaining = current.filter((s) => s.code !== code);
    setGameSelections({
      ...gameSelections,
      [gameId]: remaining
    });
    if (remaining.length === 0) {
      setSelectionOrder((prev) => prev.filter((id) => id !== gameId));
      setGameDates((prev) => {
        const next = { ...prev };
        delete next[gameId];
        return next;
      });
      if (gameReasons[gameId]) {
        const nextReasons = { ...gameReasons };
        delete nextReasons[gameId];
        setGameReasons(nextReasons);
      }
    }
  };

  const handleConfirmModalSelections = (selections: PredictionSelection[]) => {
    if (!activeGameForPicker) return;
    const gameId = activeGameForPicker.id;
    const gameDate = extractDateOnly(activeGameForPicker.kickoffTime) || selectedDate;
    setGameSelections({
      ...gameSelections,
      [gameId]: selections
    });
    setGameDates((prev) => {
      const next = { ...prev };
      if (selections.length > 0) {
        next[gameId] = gameDate;
      } else {
        delete next[gameId];
      }
      return next;
    });
    setSelectionOrder((prev) => {
      if (selections.length > 0) {
        return prev.includes(gameId) ? prev : [...prev, gameId];
      }
      return prev.filter((id) => id !== gameId);
    });
  };

  const handleModalReasonChange = (reason: string) => {
    if (!activeGameForPicker) return;
    setGameReasons((prev) => ({
      ...prev,
      [activeGameForPicker.id]: reason
    }));
  };

  const handleSaveCorrectScore = (
    score: { homeScore: number; awayScore: number },
    reason: string
  ) => {
    if (!activeGameForPicker) return;
    const gameId = activeGameForPicker.id;
    setCsScores((prev) => ({
      ...prev,
      [gameId]: score
    }));
    setCsSelectionOrder((prev) => (prev.includes(gameId) ? prev : [...prev, gameId]));
    setCsReasons((prev) => {
      const next = { ...prev };
      if (reason) next[gameId] = reason;
      else delete next[gameId];
      return next;
    });
    setActiveGameForPicker(null);
  };

  const handleInlineCorrectScoreChange = (gameId: string, homeScore: number, awayScore: number) => {
    triggerHaptic();
    setCsScores((prev) => ({
      ...prev,
      [gameId]: { homeScore, awayScore }
    }));
    setCsSelectionOrder((prev) => (prev.includes(gameId) ? prev : [...prev, gameId]));
  };

  const handleInlineClearCorrectScore = (gameId: string) => {
    triggerHaptic();
    setCsScores((prev) => {
      const next = { ...prev };
      delete next[gameId];
      return next;
    });
    setCsSelectionOrder((prev) => prev.filter((id) => id !== gameId));
    setCsReasons((prev) => {
      const next = { ...prev };
      delete next[gameId];
      return next;
    });
  };

  const handleClearCorrectScore = () => {
    if (!activeGameForPicker) return;
    const gameId = activeGameForPicker.id;
    setCsScores((prev) => {
      const next = { ...prev };
      delete next[gameId];
      return next;
    });
    setCsSelectionOrder((prev) => prev.filter((id) => id !== gameId));
    setCsReasons((prev) => {
      const next = { ...prev };
      delete next[gameId];
      return next;
    });
    setActiveGameForPicker(null);
  };

  const executeSimulationForGame = async (game: UpcomingGame) => {
    if (isStartingSimulation) return;
    triggerHaptic();
    setIsStartingSimulation(true);
    try {
      const res = await mobileApi.generateSimulationVideo({
        homeTeam: game.homeTeam,
        awayTeam: game.awayTeam,
        homeTeamLogo: game.homeTeamLogo,
        awayTeamLogo: game.awayTeamLogo,
        homeTeamColor: game.homeTeamColor,
        awayTeamColor: game.awayTeamColor,
        competition: game.competition || 'Football',
        competitionLogo: game.competitionLogo,
        targetDate: extractDateOnly(game.kickoffTime) || selectedDate,
        kickoffTime: game.kickoffTime,
        durationSeconds: 60
      });

      setPreviewJobId(res.jobId);
      setPreviewGroupId(null);
      setPreviewDescription(
        buildSimulationDefaultDescription(game.homeTeam, game.awayTeam, game.competition)
      );
      setPreviewThumbTime(30);
      setPreviewScheduledTime(undefined);
      setIsPreviewModalVisible(true);
    } catch (err: any) {
      Alert.alert('Simulation Error', err?.message || 'Could not start match simulation.');
    } finally {
      setIsStartingSimulation(false);
    }
  };

  const handleSimulateGame = (game: UpcomingGame) => {
    if (isStartingSimulation) return;
    triggerHaptic();
    setPendingSimGame(game);
  };

  const handleNextToWizard = () => {
    if (activePredictedGameIds.length === 0) {
      Alert.alert(
        'No Predictions',
        isCorrectScoreMode
          ? 'Please enter an exact score prediction for at least 1 game before proceeding.'
          : 'Please make predictions for at least 1 game before proceeding.'
      );
      return;
    }
    if (activePredictedGameIds.length > 10) {
      Alert.alert('Limit Exceeded', 'A maximum of 10 games can be included in the video.');
      return;
    }
    setIsWizardActive(true);
  };

  const handleStartGeneration = async (settings: VideoSettings) => {
    setIsPreviewLoading(true);

    try {
      if (isCorrectScoreMode) {
        const csPayloadGames = activePredictedGameIds
          .map((gameId) => {
            const g = games.find((m) => m.id === gameId);
            const sc = csScores[gameId];
            if (!sc) return null;
            const trimmedReason = csReasons[gameId]?.trim();
            return {
              homeTeam: g?.homeTeam || 'Home',
              homeTeamLogo: g?.homeTeamLogo,
              awayTeam: g?.awayTeam || 'Away',
              awayTeamLogo: g?.awayTeamLogo,
              competition: g?.competition || 'Competition',
              competitionLogo: g?.competitionLogo,
              kickoffTime: g?.kickoffTime || new Date().toISOString(),
              predictedHomeScore: sc.homeScore,
              predictedAwayScore: sc.awayScore,
              reason: trimmedReason || undefined
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        const res = await mobileApi.generateCorrectScoreVideo({
          targetDate: selectedDate,
          games: csPayloadGames,
          backgroundVideo: settings.backgroundVideo,
          backgroundAudio: settings.backgroundAudio,
          voiceActor: settings.voiceActor,
          customIntroSpeech: settings.customIntroSpeech,
          thumbnailTimestamp: settings.thumbnailTimestamp,
          description: settings.description,
          scheduledPostTime: settings.scheduledPostTime
        });

        setPreviewJobId(res.jobId);
        setPreviewGroupId(res.groupId);
        setPreviewDescription(settings.description);
        setPreviewThumbTime(settings.thumbnailTimestamp);
        setPreviewScheduledTime(settings.scheduledPostTime);
        setIsPreviewModalVisible(true);
        return;
      }

      const formattedPayloadGames = gamesWithPredictions.map((gameId) => {
        const g = games.find((m) => m.id === gameId);
        const trimmedReason = gameReasons[gameId]?.trim();
        return {
          homeTeam: g?.homeTeam || 'Home',
          homeTeamLogo: g?.homeTeamLogo,
          awayTeam: g?.awayTeam || 'Away',
          awayTeamLogo: g?.awayTeamLogo,
          competition: g?.competition || 'Competition',
          competitionLogo: g?.competitionLogo,
          kickoffTime: g?.kickoffTime || new Date().toISOString(),
          selections: gameSelections[gameId] || [],
          reason: trimmedReason || undefined
        };
      });

      const res = await mobileApi.generatePreviewVideo({
        targetDate: selectedDate,
        games: formattedPayloadGames,
        backgroundVideo: settings.backgroundVideo,
        backgroundAudio: settings.backgroundAudio,
        voiceActor: settings.voiceActor,
        customIntroSpeech: settings.customIntroSpeech,
        thumbnailTimestamp: settings.thumbnailTimestamp,
        description: settings.description,
        scheduledPostTime: settings.scheduledPostTime
      });

      setPreviewJobId(res.jobId);
      setPreviewGroupId(res.groupId);
      setPreviewDescription(settings.description);
      setPreviewThumbTime(settings.thumbnailTimestamp);
      setPreviewScheduledTime(settings.scheduledPostTime);
      setIsPreviewModalVisible(true);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not start video generation');
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleDiscardDraft = () => {
    if (isCorrectScoreMode) {
      setCsScores({});
      setCsSelectionOrder([]);
      setCsReasons({});
      return;
    }
    setGameSelections({});
    setSelectionOrder([]);
    setGameReasons({});
    setGameDates({});
    setVideoSettingsDraft(null);
    sessionStore.clearDraftSelections();
    draftStorage.clearDraft();
  };

  if (homeMode === 'HUB') {
    const savedDraftFixturesCount = Object.keys(gameSelections).filter(
      (id) => (gameSelections[id]?.length || 0) > 0
    ).length;
    const savedDraftPicksCount = Object.values(gameSelections).reduce(
      (sum, arr) => sum + (arr?.length || 0),
      0
    );
    const leagueCount = new Set(games.map((g) => g.competition).filter(Boolean)).size;

    return (
      <View style={styles.screen}>
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.hubContainer}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.hubHeader}>
            <Text style={styles.hubTitle}>CREATE MATCHDAY REEL</Text>
            <Text style={styles.hubSubtitle}>
              Pick a production workflow powered by live football fixtures. Ready for 9:16 export across 4 platforms.
            </Text>
          </View>

          {/* Saved Draft Ready Card (Mockup 1) */}
          {savedDraftFixturesCount > 0 && (
            <GlassCard variant="primary" style={styles.draftCard}>
              <View style={styles.draftHeaderRow}>
                <View style={styles.draftTitleRow}>
                  <Ionicons name="create-outline" size={20} color={THEME.colors.primary} />
                  <Text style={styles.draftTitle}>Saved Draft Ready</Text>
                </View>
                <StatusBadge
                  label={`${savedDraftFixturesCount} FIXTURE${savedDraftFixturesCount === 1 ? '' : 'S'}`}
                  tone="primary"
                  mono
                />
              </View>
              <Text style={styles.draftDesc}>
                Match Predictions · {savedDraftPicksCount} pick{savedDraftPicksCount === 1 ? '' : 's'} saved locally.
              </Text>
              <View style={styles.draftFooterRow}>
                <StudioButton
                  label="Discard Draft"
                  variant="ghost"
                  compact
                  onPress={() => {
                    triggerHaptic();
                    handleDiscardDraft();
                  }}
                />
                <StudioButton
                  label="Resume Draft"
                  variant="primary"
                  compact
                  onPress={() => {
                    triggerHaptic();
                    setHomeMode('NORMAL');
                  }}
                />
              </View>
            </GlassCard>
          )}

          <Text style={styles.hubSectionLabel}>Production Workflows</Text>

          <TouchableOpacity
            onPress={() => {
              triggerHaptic();
              setHomeMode('NORMAL');
            }}
            activeOpacity={0.82}
          >
            <GlassCard style={styles.hubOptionCard}>
              <View style={[styles.hubIconCircle, styles.hubIconNormal]}>
                <Ionicons name="analytics-outline" size={24} color={THEME.colors.onPrimaryContainer} />
              </View>
              <View style={styles.hubOptionBody}>
                <View style={styles.hubOptionTitleRow}>
                  <Text style={styles.hubOptionTitle}>Match Predictions Reel</Text>
                  <Ionicons name="chevron-forward" size={20} color={THEME.colors.textSecondary} />
                </View>
                <Text style={styles.hubOptionDesc}>
                  Select multiple fixtures, assign 1–2 market picks per match, or run AI Auto-Predict with spoken reasoning.
                </Text>
              </View>
            </GlassCard>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              triggerHaptic();
              setHomeMode('CORRECT_SCORE');
            }}
            activeOpacity={0.82}
          >
            <GlassCard style={styles.hubOptionCard}>
              <View style={[styles.hubIconCircle, styles.hubIconCorrectScore]}>
                <Ionicons name="trophy-outline" size={24} color={THEME.colors.primary} />
              </View>
              <View style={styles.hubOptionBody}>
                <View style={styles.hubOptionTitleRow}>
                  <Text style={styles.hubOptionTitle}>Correct Score Reel</Text>
                  <Ionicons name="chevron-forward" size={20} color={THEME.colors.textSecondary} />
                </View>
                <Text style={styles.hubOptionDesc}>
                  Lock exact 0–9 scorelines per fixture manually or generate AI Correct Score predictions in one tap.
                </Text>
              </View>
            </GlassCard>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              triggerHaptic();
              setHomeMode('SIMULATION');
            }}
            activeOpacity={0.82}
          >
            <GlassCard style={styles.hubOptionCard}>
              <View style={[styles.hubIconCircle, styles.hubIconSimulation]}>
                <Ionicons name="play-circle-outline" size={24} color={THEME.colors.onTertiaryContainer} />
              </View>
              <View style={styles.hubOptionBody}>
                <View style={styles.hubOptionTitleRow}>
                  <Text style={styles.hubOptionTitle}>Match Simulator Reel</Text>
                  <Ionicons name="chevron-forward" size={20} color={THEME.colors.textSecondary} />
                </View>
                <Text style={styles.hubOptionDesc}>
                  Pick one headline fixture to render a 60-second physics-based match simulation video directly.
                </Text>
              </View>
            </GlassCard>
          </TouchableOpacity>

          {/* Today's Slate Summary Card (Mockup 1) */}
          <GlassCard style={styles.slateCard}>
            <View>
              <Text style={styles.slateEyebrow}>UPCOMING SLATE</Text>
              <Text style={styles.slateValue}>
                {isLoadingGames
                  ? 'Syncing live fixtures...'
                  : `${games.length} Fixtures Across ${Math.max(leagueCount, games.length > 0 ? 1 : 0)} Leagues`}
              </Text>
            </View>
            <Text style={styles.slateSynced}>
              {isLoadingGames ? 'SYNCING' : 'SYNCED'}
            </Text>
          </GlassCard>
        </ScrollView>
      </View>
    );
  }

  if (isWizardActive) {
    return (
      <View style={styles.screen}>
        <VideoSettingsWizard
          targetDate={selectedDate}
          selectedMatchesCount={activePredictedGameIds.length}
          videoType={isCorrectScoreMode ? 'CORRECT_SCORE' : 'PREDICTION'}
          availableVideos={availableVideos}
          availableAudio={availableAudio}
          availableVoices={availableVoices}
          initialSettings={isCorrectScoreMode ? null : videoSettingsDraft}
          onSettingsChange={isCorrectScoreMode ? undefined : setVideoSettingsDraft}
          onBack={() => setIsWizardActive(false)}
          onPreview={handleStartGeneration}
          isLoading={isPreviewLoading}
        />

        <PreviewModal
          visible={isPreviewModalVisible}
          jobId={previewJobId}
          groupId={previewGroupId}
          videoType={isCorrectScoreMode ? 'CORRECT_SCORE' : 'PREDICTION'}
          description={previewDescription}
          thumbnailTimestamp={previewThumbTime}
          scheduledPostTime={previewScheduledTime}
          onModify={() => setIsPreviewModalVisible(false)}
          onCancelled={() => {
            handleDiscardDraft();
            setIsPreviewModalVisible(false);
            setIsWizardActive(false);
          }}
          onAccepted={() => {
            // Discard persisted selections & video settings once accepted; keep modal open for sharing
            handleDiscardDraft();
          }}
        />
      </View>
    );
  }

  if (!isCorrectScoreMode && activeGameForPicker !== null) {
    return (
      <Animated.View
        style={[
          styles.screen,
          {
            opacity: pickerSlideAnim,
            transform: [
              {
                translateY: pickerSlideAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [120, 0]
                })
              }
            ]
          }
        ]}
      >
        <PredictionPickerModal
          visible={true}
          game={activeGameForPicker}
          currentSelections={gameSelections[activeGameForPicker.id] || []}
          currentReason={gameReasons[activeGameForPicker.id] || ''}
          availableOptions={bettingOptions}
          onClose={closeGamePicker}
          onConfirm={handleConfirmModalSelections}
          onReasonChange={handleModalReasonChange}
        />
      </Animated.View>
    );
  }

  return (
    <View style={styles.screen}>
      {/* Frosted Glass Task Flow Header */}
      <TaskHeader
        title={
          isSimulationMode
            ? 'MATCH SIMULATOR'
            : isCorrectScoreMode
              ? 'CORRECT SCORE'
              : 'MATCH PREDICTIONS'
        }
        subtitle={
          isSimulationMode
            ? 'Flow C · Pick 1 Headline Fixture'
            : isCorrectScoreMode
              ? 'Flow B · Exact Scoreline (0–9)'
              : 'Flow A · Select 1+ Fixtures'
        }
        onBack={() => {
          triggerHaptic();
          setIsSelectionMode(false);
          setSelectedGameIdsForAi([]);
          setShowOnlyPredicted(false);
          setSearchQuery('');
          setHomeMode('HUB');
        }}
        rightSlot={
          isCorrectScoreMode ? (
            <View style={styles.headerRightGroup}>
              <StudioButton
                label={isSelectionMode ? `AI (${selectedGameIdsForAi.length})` : 'AI Scores'}
                variant="tertiary"
                icon="sparkles"
                compact
                loading={isGeneratingAi}
                onPress={() => {
                  triggerHaptic();
                  if (isSelectionMode && selectedGameIdsForAi.length > 0) {
                    handleRunAiPrediction();
                  } else {
                    setIsSelectionMode((prev) => !prev);
                    setSelectedGameIdsForAi([]);
                  }
                }}
              />
            </View>
          ) : undefined
        }
      />

      {/* Horizontal Date Selector Pills + Glass Search + Broadcast Cyan AI Bar (Mockups 2, 4, 5) */}
      <View style={styles.discoveryToolbar}>
        <DatePillStrip
          dates={datePills}
          selectedKey={selectedDate}
          onSelect={handleSelectDatePill}
        />

        {!isLoadingGames && !fetchError && games.length > 0 && (
          <View style={styles.searchFilterRow}>
            <SearchBarInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search team or competition..."
              style={{ flex: 1 }}
            />
            {!isSimulationMode && (
              <TouchableOpacity
                style={[
                  styles.filterPredictedBtn,
                  showOnlyPredicted && styles.filterPredictedBtnActive,
                  !hasAnyPredictions && styles.filterPredictedBtnDisabled
                ]}
                onPress={() => {
                  if (hasAnyPredictions) {
                    triggerHaptic();
                    setShowOnlyPredicted(!showOnlyPredicted);
                  }
                }}
                activeOpacity={hasAnyPredictions ? 0.75 : 0.9}
              >
                <Ionicons
                  name="checkmark-circle"
                  size={15}
                  color={
                    showOnlyPredicted
                      ? THEME.colors.onPrimary
                      : hasAnyPredictions
                      ? THEME.colors.primary
                      : THEME.colors.textMuted
                  }
                />
                <Text
                  style={[
                    styles.filterPredictedText,
                    showOnlyPredicted && styles.filterPredictedTextActive,
                    !hasAnyPredictions && styles.filterPredictedTextDisabled
                  ]}
                >
                  {activePredictedGameIds.length}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Active Long-Press Selection Bar (only shown while user is actively multi-selecting games) */}
        {!isSimulationMode && !isCorrectScoreMode && isSelectionMode && !isLoadingGames && !fetchError && games.length > 0 && (
          <GlassCard variant="tertiary" style={styles.aiBannerCard}>
            <View style={styles.aiBannerLeft}>
              <Ionicons name="stats-chart" size={18} color={THEME.colors.tertiary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.aiBannerTitle}>
                  {`${selectedGameIdsForAi.length} Match${selectedGameIdsForAi.length === 1 ? '' : 'es'} Selected`}
                </Text>
                <Text style={styles.aiBannerSub} numberOfLines={1}>
                  Tap fixtures below, then compute best betting value
                </Text>
              </View>
            </View>
            <View style={styles.aiBannerActions}>
              <TouchableOpacity
                style={styles.aiCancelBtn}
                onPress={() => {
                  setIsSelectionMode(false);
                  setSelectedGameIdsForAi([]);
                }}
              >
                <Ionicons name="close" size={16} color={THEME.colors.onTertiaryContainer} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.aiGeneratePill,
                  (isGeneratingAi || selectedGameIdsForAi.length === 0) && { opacity: 0.45 }
                ]}
                onPress={handleRunAiPrediction}
                disabled={isGeneratingAi || selectedGameIdsForAi.length === 0}
              >
                {isGeneratingAi ? (
                  <ActivityIndicator size="small" color={THEME.colors.onTertiary} />
                ) : (
                  <Text style={styles.aiGeneratePillText}>
                    Best Value ({selectedGameIdsForAi.length})
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </GlassCard>
        )}
      </View>

      {/* Main Content: Loading Skeleton, Error, Empty List, Search Empty, or FlatList (Mockup 6) */}
      {isLoadingGames ? (
        <ScrollView contentContainerStyle={styles.skeletonContainer}>
          <Text style={styles.skeletonEyebrow}>SYNCING LIVE FIXTURES · {displayDateLabel.toUpperCase()}</Text>
          <SkeletonFixtureCard count={4} />
        </ScrollView>
      ) : fetchError ? (
        <ScrollView
          contentContainerStyle={styles.stateContainer}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handlePullToRefresh}
              tintColor={THEME.colors.primary}
              colors={[THEME.colors.primary]}
            />
          }
        >
          <EmptyStateCard
            icon="cloud-offline-outline"
            tone="error"
            title="Unable to Reach Fixture Server"
            message={`${fetchError}\nTarget: ${mobileApi.getBaseUrl()}`}
            actionLabel="Retry Connection"
            onAction={() => loadGamesForDate(selectedDate, true, true)}
          />
          <View style={styles.serverSwitchRow}>
            <StudioButton
              label="Production Server"
              variant="secondary"
              icon="globe-outline"
              compact
              style={{ flex: 1 }}
              onPress={() => {
                mobileApi.setBaseUrl(PROD_API_HOST);
                setFetchError(null);
                loadGamesForDate(selectedDate, true, true);
              }}
            />
            <StudioButton
              label="Local Wi-Fi IP"
              variant="secondary"
              icon="wifi-outline"
              compact
              style={{ flex: 1 }}
              onPress={() => {
                mobileApi.setBaseUrl(LOCAL_DEV_FALLBACK);
                setFetchError(null);
                loadGamesForDate(selectedDate, true, true);
              }}
            />
          </View>
        </ScrollView>
      ) : games.length === 0 ? (
        <ScrollView
          contentContainerStyle={styles.stateContainer}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handlePullToRefresh}
              tintColor={THEME.colors.primary}
              colors={[THEME.colors.primary]}
            />
          }
        >
          <EmptyStateCard
            icon="calendar-outline"
            title={`No Unstarted Fixtures on ${displayDateLabel}`}
            message="All scheduled competitions are between matchdays. Switch to another date pill above or pull to refresh."
            actionLabel="Refresh Fixtures"
            onAction={() => loadGamesForDate(selectedDate, true, true)}
          />
        </ScrollView>
      ) : filteredGames.length === 0 ? (
        <ScrollView
          contentContainerStyle={styles.stateContainer}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handlePullToRefresh}
              tintColor={THEME.colors.primary}
              colors={[THEME.colors.primary]}
            />
          }
        >
          {showOnlyPredicted ? (
            <EmptyStateCard
              icon="checkmark-circle-outline"
              title="No Predicted Fixtures"
              message={
                searchQuery.length > 0
                  ? `No predicted matches found for "${searchQuery}".`
                  : 'No matches have predictions yet for this date.'
              }
              actionLabel="Show All Fixtures"
              onAction={() => {
                setShowOnlyPredicted(false);
                setSearchQuery('');
              }}
            />
          ) : (
            <EmptyStateCard
              icon="search-outline"
              title={`No matches for "${searchQuery}"`}
              message="Clear your search filter or switch to an upcoming matchday."
              actionLabel="Clear Search"
              onAction={() => setSearchQuery('')}
            />
          )}
        </ScrollView>
      ) : (
        <FlatList
          data={sections}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handlePullToRefresh}
              tintColor={THEME.colors.primary}
              colors={[THEME.colors.primary]}
            />
          }
          renderItem={({ item }) => (
            <CompetitionCard
              section={item}
              mode={isSimulationMode ? 'SIMULATION' : isCorrectScoreMode ? 'CORRECT_SCORE' : 'PREDICTION'}
              dateBadgeLabel={displayDateLabel}
              gameSelections={isSimulationMode ? {} : activeSelectionsMap}
              gameReasons={isSimulationMode ? {} : isCorrectScoreMode ? csReasons : gameReasons}
              selectionOrder={isSimulationMode ? [] : activePredictedGameIds}
              correctScores={isCorrectScoreMode ? csScores : undefined}
              onChangeCorrectScore={isCorrectScoreMode ? handleInlineCorrectScoreChange : undefined}
              onClearCorrectScore={isCorrectScoreMode ? handleInlineClearCorrectScore : undefined}
              selectedGameIdsForAi={isSimulationMode ? [] : selectedGameIdsForAi}
              selectionModeEnabled={isSimulationMode ? false : isSelectionMode}
              onToggleSelectForAi={isSimulationMode ? () => {} : handleToggleSelectForAi}
              onLongPressGame={isSimulationMode ? () => {} : handleLongPressGame}
              onOpenPicker={
                isSimulationMode
                  ? handleSimulateGame
                  : isCorrectScoreMode
                  ? setActiveGameForPicker
                  : openGamePicker
              }
              onRemoveSelection={isSimulationMode ? () => {} : handleRemoveSelection}
            />
          )}
        />
      )}

      {/* Floating Glass Action Bar (Mockups 2 & 4) */}
      {!isSimulationMode && activePredictedGameIds.length > 0 && (
        <View style={styles.bottomBar}>
          <View>
            <Text style={styles.bottomBarCount}>
              {isCorrectScoreMode
                ? `${activePredictedGameIds.length} SCORELINE${activePredictedGameIds.length === 1 ? '' : 'S'} SET`
                : `${activePredictedGameIds.length} MATCH${activePredictedGameIds.length === 1 ? '' : 'ES'} · ${activePredictedGameIds.reduce((sum, id) => sum + (activeSelectionsMap[id]?.length || 0), 0)} PICKS`}
            </Text>
            <Text style={styles.bottomBarSub}>
              {isCorrectScoreMode ? 'Ready for customization' : 'Draft auto-saved'}
            </Text>
          </View>
          <StudioButton
            label="Continue to Customize"
            variant="primary"
            compact
            onPress={handleNextToWizard}
          />
        </View>
      )}

      {/* Picker Modal: Exact Score Stepper (Normal Betting Markets now opens as a full page above) */}
      {isCorrectScoreMode && (
        <CorrectScorePickerModal
          visible={activeGameForPicker !== null}
          game={activeGameForPicker}
          initialScore={activeGameForPicker ? csScores[activeGameForPicker.id] || null : null}
          initialReason={activeGameForPicker ? csReasons[activeGameForPicker.id] || '' : ''}
          onClose={() => setActiveGameForPicker(null)}
          onSave={handleSaveCorrectScore}
          onClear={handleClearCorrectScore}
        />
      )}

      {/* Simulation Video Preview Modal (direct from games list, not saved in history) */}
      {isSimulationMode && (
        <PreviewModal
          visible={isPreviewModalVisible}
          jobId={previewJobId}
          groupId={null}
          videoType="SIMULATION"
          description={previewDescription}
          thumbnailTimestamp={previewThumbTime}
          scheduledPostTime={previewScheduledTime}
          onModify={() => setIsPreviewModalVisible(false)}
          onCancelled={() => setIsPreviewModalVisible(false)}
          onAccepted={() => {
            // Keep modal open for downloading, sharing, or social publishing
          }}
        />
      )}

      {/* Flow C: Match Simulator Confirmation Modal (Mockup 5) */}
      <Modal
        visible={pendingSimGame !== null}
        transparent={true}
        animationType="fade"
        statusBarTranslucent={true}
        onRequestClose={() => setPendingSimGame(null)}
      >
        <View style={styles.aiLoadingOverlay}>
          <GlassCard variant="high" style={styles.simConfirmCard}>
            <View style={styles.simConfirmHeader}>
              <StatusBadge label="60s Physics Simulation" tone="tertiary" dot />
              <Text style={styles.simConfirmTime}>
                {pendingSimGame?.kickoffTime
                  ? new Date(pendingSimGame.kickoffTime).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false
                    })
                  : 'LIVE ENGINE'}
              </Text>
            </View>

            <Text style={styles.simConfirmLeague}>
              {(pendingSimGame?.competition || 'FOOTBALL').toUpperCase()}
            </Text>
            <Text style={styles.simConfirmMatchup}>
              {pendingSimGame?.homeTeam} VS {pendingSimGame?.awayTeam}
            </Text>

            <View style={styles.simInfoBox}>
              <Ionicons name="information-circle-outline" size={18} color={THEME.colors.warning} />
              <Text style={styles.simInfoText}>
                Simulation reels are ephemeral and will not be saved to Prediction History. You can still download, share, or publish them directly.
              </Text>
            </View>

            <View style={styles.simActions}>
              <StudioButton
                label="Start 60s Simulation"
                icon="play"
                variant="primary"
                loading={isStartingSimulation}
                onPress={() => {
                  const target = pendingSimGame;
                  setPendingSimGame(null);
                  if (target) executeSimulationForGame(target);
                }}
              />
              <StudioButton
                label="Choose Another Match"
                variant="secondary"
                onPress={() => setPendingSimGame(null)}
              />
            </View>
          </GlassCard>
        </View>
      </Modal>

      {/* AI Loading Overlay */}
      <Modal
        visible={isGeneratingAi}
        transparent={true}
        animationType="fade"
        statusBarTranslucent={true}
        onRequestClose={() => {}}
      >
        <View style={styles.aiLoadingOverlay}>
          <View style={styles.aiLoadingCard}>
            <View style={styles.aiLoadingIconContainer}>
              <Ionicons name="sparkles" size={30} color={THEME.colors.primary} />
            </View>
            <ActivityIndicator size="large" color={THEME.colors.primary} style={styles.aiLoadingSpinner} />
            <Text style={styles.aiLoadingTitle}>
              {isCorrectScoreMode ? 'Generating AI Correct Scores' : 'Calculating Best Betting Value'}
            </Text>
            <Text style={styles.aiLoadingSubtitle}>
              {isCorrectScoreMode
                ? 'Analyzing team stats and scoreline models...'
                : 'Analyzing recent matches, xG, standings & live odds...'}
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
  topControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderBottomWidth: 1,
    borderColor: THEME.colors.hairlineSubtle
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: THEME.colors.background,
    borderBottomWidth: 1,
    borderColor: THEME.colors.hairlineSubtle
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 14,
    height: 44,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  searchBarFocused: {
    borderColor: THEME.colors.primary,
    backgroundColor: THEME.colors.surfaceHigh
  },
  searchIcon: {
    fontSize: 15,
    marginRight: 10,
    opacity: 0.7
  },
  searchIconFocused: {
    opacity: 1
  },
  searchInput: {
    flex: 1,
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '500',
    paddingVertical: 0
  },
  searchRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  searchCountBadge: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#334155'
  },
  searchCountText: {
    color: THEME.colors.primary,
    fontSize: 11,
    fontWeight: 'bold'
  },
  clearSearchBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center'
  },
  clearSearchText: {
    color: '#f8fafc',
    fontSize: 11,
    fontWeight: '900',
    lineHeight: 13
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceLow,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginTop: 8,
    marginBottom: 4,
    borderRadius: THEME.borderRadius.sm,
    borderLeftWidth: 3,
    borderLeftColor: THEME.colors.primary,
    borderWidth: 1,
    borderColor: THEME.colors.hairlineSubtle
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 6
  },
  sectionLogo: {
    width: 15,
    height: 15,
    marginRight: 5
  },
  sectionTrophy: {
    fontSize: 12,
    marginRight: 5
  },
  sectionTitle: {
    color: '#f8fafc',
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1
  },
  sectionBadge: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#334155'
  },
  sectionBadgeText: {
    color: THEME.colors.primary,
    fontSize: 9,
    fontWeight: 'bold'
  },
  dateNavSection: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0
  },
  arrowButton: {
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center'
  },
  arrowButtonDisabled: {
    opacity: 0.35
  },
  arrowText: {
    color: THEME.colors.primary,
    fontSize: 13,
    fontWeight: 'bold'
  },
  arrowTextDisabled: {
    color: THEME.colors.textMuted
  },
  dateBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 92
  },
  dateBadgeText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
    textAlign: 'center'
  },
  selectionSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  cancelSelectionBtn: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#334155'
  },
  cancelSelectionText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: 'bold'
  },
  filterPredictedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#1e293b',
    gap: 6
  },
  filterPredictedBtnActive: {
    backgroundColor: '#0369a1',
    borderColor: THEME.colors.primary
  },
  filterPredictedBtnDisabled: {
    backgroundColor: '#090e1a',
    borderColor: '#141d2e',
    opacity: 0.4
  },
  filterPredictedIcon: {
    fontSize: 13
  },
  filterPredictedText: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '700'
  },
  filterPredictedTextActive: {
    color: '#ffffff'
  },
  filterPredictedTextDisabled: {
    color: '#475569'
  },
  filterPredictedBadge: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#334155'
  },
  filterPredictedBadgeActive: {
    backgroundColor: '#0284c7',
    borderColor: '#7dd3fc'
  },
  filterPredictedBadgeText: {
    color: THEME.colors.primary,
    fontSize: 10,
    fontWeight: 'bold'
  },
  filterPredictedBadgeTextActive: {
    color: '#ffffff'
  },
  modeBtn: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#334155'
  },
  modeBtnActive: {
    backgroundColor: '#334155',
    borderColor: '#f87171'
  },
  modeBtnText: {
    color: THEME.colors.primary,
    fontSize: 12,
    fontWeight: 'bold'
  },
  modeBtnTextActive: {
    color: '#f87171'
  },
  aiPredictBtn: {
    backgroundColor: THEME.colors.accentGold,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8
  },
  aiPredictBtnDisabled: {
    opacity: 0.4
  },
  aiPredictBtnText: {
    color: '#020617',
    fontSize: 12,
    fontWeight: '900'
  },
  listContent: {
    padding: 6,
    paddingBottom: 185
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24
  },
  loadingText: {
    color: THEME.colors.textSecondary,
    marginTop: 12,
    fontSize: 14,
    textAlign: 'center'
  },
  errorIcon: {
    fontSize: 48,
    marginBottom: 12
  },
  errorTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 8,
    textAlign: 'center'
  },
  errorDetails: {
    color: '#f87171',
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 18,
    maxWidth: 320
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12
  },
  emptyTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 8,
    textAlign: 'center'
  },
  emptyText: {
    color: THEME.colors.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 20,
    maxWidth: 300
  },
  errorServerTarget: {
    color: '#94a3b8',
    fontSize: 12,
    marginBottom: 16,
    textAlign: 'center'
  },
  serverSwitchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
    marginBottom: 16
  },
  serverSwitchBtn: {
    backgroundColor: '#1e293b',
    borderColor: '#38bdf8',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12
  },
  serverSwitchBtnText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '600'
  },
  pullHint: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginTop: 16
  },
  retryBtn: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: THEME.colors.primary
  },
  retryBtnText: {
    color: THEME.colors.primary,
    fontWeight: 'bold',
    fontSize: 14
  },
  bottomBar: {
    position: 'absolute',
    bottom: 92,
    left: 16,
    right: 16,
    backgroundColor: THEME.colors.glassLow,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 18,
    elevation: 14
  },
  bottomBarCount: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '800',
    color: THEME.colors.textPrimary,
    letterSpacing: 0.3
  },
  bottomBarSub: {
    fontSize: 11,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  nextBtn: {
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: THEME.borderRadius.md
  },
  nextBtnText: {
    color: THEME.colors.onPrimary,
    fontSize: 13,
    fontWeight: '900'
  },
  aiLoadingOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24
  },
  aiLoadingCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: '#0f172a',
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 12
  },
  aiLoadingIconContainer: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)'
  },
  aiLoadingSpinner: {
    marginVertical: 14
  },
  aiLoadingTitle: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 6
  },
  aiLoadingSubtitle: {
    color: '#94a3b8',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18
  },
  hubContainer: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 112,
    gap: 14
  },
  hubHeader: {
    marginBottom: 4
  },
  hubEyebrow: {
    color: THEME.colors.primary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 6
  },
  hubTitle: {
    color: THEME.colors.textPrimary,
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: 0.5,
    marginBottom: 6
  },
  hubSubtitle: {
    color: THEME.colors.textSecondary,
    fontSize: 13,
    lineHeight: 19
  },
  hubSectionLabel: {
    color: THEME.colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.3,
    marginTop: 4
  },
  draftCard: {
    gap: 10
  },
  draftHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  draftTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  draftTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  draftDesc: {
    fontSize: 13,
    color: THEME.colors.textSecondary,
    lineHeight: 18
  },
  draftFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2
  },
  hubOptionCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12
  },
  hubOptionCardGold: {
    borderColor: THEME.colors.primaryBorder
  },
  hubOptionCardNeon: {
    borderColor: THEME.colors.tertiaryBorder
  },
  hubIconCircle: {
    width: 44,
    height: 44,
    borderRadius: THEME.borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center'
  },
  hubIconNormal: {
    backgroundColor: THEME.colors.primaryContainer,
    borderWidth: 1,
    borderColor: THEME.colors.primaryBorder
  },
  hubIconCorrectScore: {
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  hubIconSimulation: {
    backgroundColor: THEME.colors.tertiaryContainer,
    borderWidth: 1,
    borderColor: THEME.colors.tertiaryBorder
  },
  hubOptionBody: {
    flex: 1
  },
  hubOptionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4
  },
  hubOptionTitle: {
    color: THEME.colors.textPrimary,
    fontSize: 16,
    fontWeight: '800'
  },
  hubOptionDesc: {
    color: THEME.colors.textSecondary,
    fontSize: 13,
    lineHeight: 18
  },
  slateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4
  },
  slateEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary,
    letterSpacing: 0.4,
    marginBottom: 2
  },
  slateValue: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  slateSynced: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.primary,
    letterSpacing: 0.5
  },
  refreshCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center',
    justifyContent: 'center'
  },
  hubNewBadge: {
    backgroundColor: 'rgba(251, 191, 36, 0.2)',
    borderWidth: 1,
    borderColor: '#fbbf24',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 4
  },
  hubNewBadgeText: {
    color: '#fbbf24',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6
  },
  hubNeonBadge: {
    backgroundColor: 'rgba(192, 132, 252, 0.2)',
    borderColor: '#c084fc'
  },
  hubNeonBadgeText: {
    color: '#d8b4fe'
  },
  modeHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 10
  },
  modeBackBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center'
  },
  modeHeaderTitle: {
    color: THEME.colors.textPrimary,
    fontSize: 16,
    fontWeight: '800',
    flex: 1
  },
  modeHeaderHint: {
    color: '#c084fc',
    fontSize: 11.5,
    fontWeight: '700'
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  discoveryToolbar: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
    backgroundColor: THEME.colors.background,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.hairlineSubtle
  },
  searchFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  aiBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 10
  },
  aiBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1
  },
  aiBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: THEME.colors.onTertiaryContainer
  },
  aiBannerSub: {
    fontSize: 11,
    color: THEME.colors.onTertiaryContainer,
    opacity: 0.85,
    marginTop: 1
  },
  aiBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  aiCancelBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  aiGeneratePill: {
    backgroundColor: THEME.colors.tertiary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: THEME.borderRadius.full
  },
  aiGeneratePillText: {
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.onTertiary
  },
  skeletonContainer: {
    padding: 16,
    gap: 12
  },
  skeletonEyebrow: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textMuted,
    letterSpacing: 0.6
  },
  stateContainer: {
    padding: 16,
    paddingTop: 28,
    gap: 12
  },
  simConfirmCard: {
    width: '90%',
    maxWidth: 380,
    gap: 12
  },
  simConfirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  simConfirmTime: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  simConfirmLeague: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    color: THEME.colors.textSecondary
  },
  simConfirmMatchup: {
    fontSize: 22,
    fontWeight: '900',
    color: THEME.colors.textPrimary,
    letterSpacing: 0.3
  },
  simInfoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    padding: 12
  },
  simInfoText: {
    flex: 1,
    fontSize: 12,
    color: THEME.colors.textSecondary,
    lineHeight: 18
  },
  simActions: {
    gap: 8,
    marginTop: 4
  }
});
