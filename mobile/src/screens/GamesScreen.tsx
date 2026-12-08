import React, { useState, useEffect, useMemo } from 'react';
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
  Modal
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

export const GamesScreen: React.FC = () => {
  const userTimezone = getUserTimezone();

  // Home Hub mode: choose between Normal Predictions, Correct Score, and Match Simulator
  const [homeMode, setHomeMode] = useState<'HUB' | 'NORMAL' | 'CORRECT_SCORE' | 'SIMULATION'>('HUB');
  const isCorrectScoreMode = homeMode === 'CORRECT_SCORE';
  const isSimulationMode = homeMode === 'SIMULATION';
  const [isStartingSimulation, setIsStartingSimulation] = useState(false);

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

  // Active game for modal picker
  const [activeGameForPicker, setActiveGameForPicker] = useState<UpcomingGame | null>(null);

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

  // Load betting options and media assets on mount
  useEffect(() => {
    mobileApi.fetchBettingOptions().then((res) => {
      setBettingOptions(res.options || []);
    }).catch(console.warn);

    mobileApi.fetchMediaAssets().then((res) => {
      setAvailableVideos(res.backgroundVideos || []);
      setAvailableAudio(res.backgroundAudio || []);
      setAvailableVoices(res.voices || []);
    }).catch(console.warn);
  }, []);

  // Fetch games whenever selectedDate changes (uses session cache if date is already loaded)
  useEffect(() => {
    loadGamesForDate(selectedDate, true, false);
  }, [selectedDate]);

  // Handle device back action: cancel selection mode -> exit wizard -> return to Home Hub
  useEffect(() => {
    if (!isSelectionMode && !isWizardActive && homeMode === 'HUB') return;

    const onBackPress = () => {
      if (isPreviewModalVisible) {
        return false;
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
  }, [isSelectionMode, isWizardActive, isPreviewModalVisible, homeMode]);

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

  // Date Navigation
  const isLeftArrowBlocked = !canGoBackDate(selectedDate);
  const displayDateLabel = formatNavDisplayDate(selectedDate);

  const handlePreviousDay = () => {
    if (canGoBackDate(selectedDate)) {
      setSelectedDate(getPreviousDayString(selectedDate));
      setSelectedGameIdsForAi([]);
      setIsSelectionMode(false);
      setShowOnlyPredicted(false);
      setSearchQuery('');
    }
  };

  const handleNextDay = () => {
    setSelectedDate(getNextDayString(selectedDate));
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

      const predictions = await mobileApi.requestAiPredictions(matchesToPredict);

      const updatedMap = { ...gameSelections };
      const predictedIds = new Set<string>();
      for (const item of predictions) {
        const mapped = item.predictions.map((p) => ({
          code: p.code,
          label: p.label,
          category: p.category,
          spokenText: p.spokenText
        }));
        updatedMap[item.gameId] = mapped;
        if (mapped.length > 0) {
          predictedIds.add(item.gameId);
        }
      }

      setGameSelections(updatedMap);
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
    Alert.alert(
      'Simulate Match?',
      `Generate a 60-second neon match simulation for:\n\n${game.homeTeam} vs ${game.awayTeam}${
        game.competition ? `\n(${game.competition})` : ''
      }`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Generate Video',
          onPress: () => {
            executeSimulationForGame(game);
          }
        }
      ]
    );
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
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.hubContainer}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hubHeader}>
          <Text style={styles.hubEyebrow}>GOALCAST STUDIO</Text>
          <Text style={styles.hubTitle}>Create Predictions</Text>
          <Text style={styles.hubSubtitle}>
            Choose a video prediction format to load upcoming fixtures
          </Text>
        </View>

        <TouchableOpacity
          style={styles.hubOptionCard}
          onPress={() => {
            triggerHaptic();
            setHomeMode('NORMAL');
          }}
          activeOpacity={0.82}
        >
          <View style={[styles.hubIconCircle, styles.hubIconNormal]}>
            <Ionicons name="football-outline" size={28} color="#38bdf8" />
          </View>
          <View style={styles.hubOptionBody}>
            <Text style={styles.hubOptionTitle}>Normal Predictions</Text>
            <Text style={styles.hubOptionDesc}>
              Match result (1X2), BTTS, Over/Under goals, Double Chance & Draw No Bet
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={22} color="#64748b" />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.hubOptionCard, styles.hubOptionCardGold]}
          onPress={() => {
            triggerHaptic();
            setHomeMode('CORRECT_SCORE');
          }}
          activeOpacity={0.82}
        >
          <View style={[styles.hubIconCircle, styles.hubIconCorrectScore]}>
            <Ionicons name="trophy-outline" size={28} color="#fbbf24" />
          </View>
          <View style={styles.hubOptionBody}>
            <View style={styles.hubOptionTitleRow}>
              <Text style={styles.hubOptionTitle}>Correct Score Predictions</Text>
            </View>
            <Text style={styles.hubOptionDesc}>
              Predict exact final scorelines with quick score pickers or AI exact-score picks
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={22} color="#fbbf24" />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.hubOptionCard, styles.hubOptionCardNeon]}
          onPress={() => {
            triggerHaptic();
            setHomeMode('SIMULATION');
          }}
          activeOpacity={0.82}
        >
          <View style={[styles.hubIconCircle, styles.hubIconSimulation]}>
            <Ionicons name="flash-outline" size={28} color="#c084fc" />
          </View>
          <View style={styles.hubOptionBody}>
            <View style={styles.hubOptionTitleRow}>
              <Text style={styles.hubOptionTitle}>Match Simulator</Text>
              <View style={[styles.hubNewBadge, styles.hubNeonBadge]}>
                <Text style={[styles.hubNewBadgeText, styles.hubNeonBadgeText]}>NEW</Text>
              </View>
            </View>
            <Text style={styles.hubOptionDesc}>
              Pick a game to simulate a 60s neon physics match video (not saved in history)
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={22} color="#c084fc" />
        </TouchableOpacity>
      </ScrollView>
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

  return (
    <View style={styles.screen}>
      {/* Mode Navigation Header */}
      <View style={styles.modeHeaderBar}>
        <TouchableOpacity
          style={styles.modeBackBtn}
          onPress={() => {
            triggerHaptic();
            setIsSelectionMode(false);
            setSelectedGameIdsForAi([]);
            setShowOnlyPredicted(false);
            setSearchQuery('');
            setHomeMode('HUB');
          }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="arrow-back" size={20} color={THEME.colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.modeHeaderTitle}>
          {isSimulationMode
            ? 'Match Simulator'
            : isCorrectScoreMode
              ? 'Correct Score Predictions'
              : 'Normal Predictions'}
        </Text>
        {isSimulationMode && (
          <Text style={styles.modeHeaderHint}>Tap a match to simulate</Text>
        )}
      </View>

      {/* Search Bar: Placed at the top */}
      {!isLoadingGames && !fetchError && games.length > 0 && (
        <View style={styles.searchContainer}>
          <View style={[styles.searchBar, isSearchFocused && styles.searchBarFocused]}>
            <Text style={[styles.searchIcon, isSearchFocused && styles.searchIconFocused]}>🔍</Text>
            <TextInput
              style={styles.searchInput}
              placeholder="Search teams, clubs or leagues..."
              placeholderTextColor="#64748b"
              value={searchQuery}
              onChangeText={setSearchQuery}
              onFocus={() => setIsSearchFocused(true)}
              onBlur={() => setIsSearchFocused(false)}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
            />
            {searchQuery.length > 0 && (
              <View style={styles.searchRightActions}>
                <View style={styles.searchCountBadge}>
                  <Text style={styles.searchCountText}>
                    {filteredGames.length}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.clearSearchBtn}
                  onPress={() => setSearchQuery('')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.clearSearchText}>✕</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      )}

      {/* Top Controls Row: Date Navigation on Left, Selection AI Actions on Right */}
      <View style={styles.topControlsRow}>
        {/* Date Change Section with Left/Right Arrows */}
        <View style={styles.dateNavSection}>
          <TouchableOpacity
            style={[styles.arrowButton, isLeftArrowBlocked && styles.arrowButtonDisabled]}
            onPress={handlePreviousDay}
            disabled={isLeftArrowBlocked}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            activeOpacity={0.6}
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={isLeftArrowBlocked ? THEME.colors.textMuted : THEME.colors.primary}
            />
          </TouchableOpacity>

          <View style={styles.dateBadge}>
            <Text style={styles.dateBadgeText}>{displayDateLabel}</Text>
          </View>

          <TouchableOpacity
            style={styles.arrowButton}
            onPress={handleNextDay}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            activeOpacity={0.6}
          >
            <Ionicons
              name="chevron-forward"
              size={22}
              color={THEME.colors.primary}
            />
          </TouchableOpacity>
        </View>

        {/* Right Section: When selecting, show Cancel + AI; otherwise show Filter Predicted button */}
        {isSelectionMode ? (
          <View style={styles.selectionSection}>
            <TouchableOpacity
              style={styles.cancelSelectionBtn}
              onPress={() => {
                setIsSelectionMode(false);
                setSelectedGameIdsForAi([]);
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.cancelSelectionText}>✕ Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.aiPredictBtn,
                (isGeneratingAi || selectedGameIdsForAi.length === 0) && styles.aiPredictBtnDisabled
              ]}
              onPress={handleRunAiPrediction}
              disabled={isGeneratingAi || selectedGameIdsForAi.length === 0}
            >
              {isGeneratingAi ? (
                <ActivityIndicator color="#020617" size="small" />
              ) : (
                <Text style={styles.aiPredictBtnText}>
                  ✨ AI ({selectedGameIdsForAi.length})
                </Text>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.selectionSection}>
            <TouchableOpacity
              style={[
                styles.filterPredictedBtn,
                showOnlyPredicted && styles.filterPredictedBtnActive,
                !hasAnyPredictions && styles.filterPredictedBtnDisabled
              ]}
              onPress={() => {
                if (hasAnyPredictions) {
                  setShowOnlyPredicted(!showOnlyPredicted);
                }
              }}
              onLongPress={() => {
                triggerHaptic();
                setIsSelectionMode(true);
              }}
              delayLongPress={300}
              activeOpacity={hasAnyPredictions ? 0.7 : 0.9}
            >
              <Text style={styles.filterPredictedIcon}>🎯</Text>
              <Text
                style={[
                  styles.filterPredictedText,
                  showOnlyPredicted && styles.filterPredictedTextActive,
                  !hasAnyPredictions && styles.filterPredictedTextDisabled
                ]}
              >
                {showOnlyPredicted ? 'Predicted' : 'Predicted'}
              </Text>
              {hasAnyPredictions && (
                <View
                  style={[
                    styles.filterPredictedBadge,
                    showOnlyPredicted && styles.filterPredictedBadgeActive
                  ]}
                >
                  <Text
                    style={[
                      styles.filterPredictedBadgeText,
                      showOnlyPredicted && styles.filterPredictedBadgeTextActive
                    ]}
                  >
                    {gamesWithPredictions.length}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Main Content: Loading, Error, Empty List, Search Empty, or SectionList */}
      {isLoadingGames ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={THEME.colors.primary} />
          <Text style={styles.loadingText}>Loading scheduled matches...</Text>
        </View>
      ) : fetchError ? (
        <ScrollView
          contentContainerStyle={styles.centerContainer}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handlePullToRefresh}
              tintColor={THEME.colors.primary}
              colors={[THEME.colors.primary]}
            />
          }
        >
          <Text style={styles.errorIcon}>⚠️</Text>
          <Text style={styles.errorTitle}>Error Loading Matches</Text>
          <Text style={styles.errorDetails}>{fetchError}</Text>
          <Text style={styles.errorServerTarget}>Target: {mobileApi.getBaseUrl()}</Text>

          <View style={styles.serverSwitchRow}>
            <TouchableOpacity
              style={styles.serverSwitchBtn}
              onPress={() => {
                mobileApi.setBaseUrl(PROD_API_HOST);
                setFetchError(null);
                loadGamesForDate(selectedDate, true, true);
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.serverSwitchBtnText}>🌐 Switch to Production</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.serverSwitchBtn}
              onPress={() => {
                mobileApi.setBaseUrl(LOCAL_DEV_FALLBACK);
                setFetchError(null);
                loadGamesForDate(selectedDate, true, true);
              }}
              activeOpacity={0.7}
            >
              <Text style={styles.serverSwitchBtnText}>💻 Switch to Wi-Fi IP</Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => loadGamesForDate(selectedDate, true, true)}
            activeOpacity={0.7}
          >
            <Text style={styles.retryBtnText}>🔄 Retry Query</Text>
          </TouchableOpacity>
          <Text style={styles.pullHint}>Or pull down to refresh</Text>
        </ScrollView>
      ) : games.length === 0 ? (
        <ScrollView
          contentContainerStyle={styles.centerContainer}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handlePullToRefresh}
              tintColor={THEME.colors.primary}
              colors={[THEME.colors.primary]}
            />
          }
        >
          <Text style={styles.emptyIcon}>⚽</Text>
          <Text style={styles.emptyTitle}>No Matches Scheduled</Text>
          <Text style={styles.emptyText}>
            No matches found for {displayDateLabel}. Use the right arrow above to check upcoming match days.
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => loadGamesForDate(selectedDate, true, true)}
            activeOpacity={0.7}
          >
            <Text style={styles.retryBtnText}>🔄 Refresh Fixtures</Text>
          </TouchableOpacity>
          <Text style={styles.pullHint}>Or pull down to refresh</Text>
        </ScrollView>
      ) : filteredGames.length === 0 ? (
        <ScrollView
          contentContainerStyle={styles.centerContainer}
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
            <>
              <Text style={styles.emptyIcon}>🎯</Text>
              <Text style={styles.emptyTitle}>No Predictions Found</Text>
              <Text style={styles.emptyText}>
                {searchQuery.length > 0
                  ? `No predictions match "${searchQuery}".`
                  : 'No matches have predictions yet for this date.'}
              </Text>
              <TouchableOpacity
                style={styles.retryBtn}
                onPress={() => {
                  setShowOnlyPredicted(false);
                  setSearchQuery('');
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.retryBtnText}>Show All Fixtures</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.emptyIcon}>🔍</Text>
              <Text style={styles.emptyTitle}>No Matches Found</Text>
              <Text style={styles.emptyText}>
                No fixtures matching "{searchQuery}". Try searching for another team or league.
              </Text>
              <TouchableOpacity
                style={styles.retryBtn}
                onPress={() => setSearchQuery('')}
                activeOpacity={0.7}
              >
                <Text style={styles.retryBtnText}>✕ Clear Search</Text>
              </TouchableOpacity>
            </>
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
              gameSelections={isSimulationMode ? {} : activeSelectionsMap}
              selectedGameIdsForAi={isSimulationMode ? [] : selectedGameIdsForAi}
              selectionModeEnabled={isSimulationMode ? false : isSelectionMode}
              onToggleSelectForAi={isSimulationMode ? () => {} : handleToggleSelectForAi}
              onLongPressGame={isSimulationMode ? () => {} : handleLongPressGame}
              onOpenPicker={isSimulationMode ? handleSimulateGame : setActiveGameForPicker}
              onRemoveSelection={isSimulationMode ? () => {} : handleRemoveSelection}
            />
          )}
        />
      )}

      {/* Bottom Sticky Action: Next to Video Settings (hidden in Simulation mode) */}
      {!isSimulationMode && activePredictedGameIds.length > 0 && (
        <View style={styles.bottomBar}>
          <View>
            <Text style={styles.bottomBarCount}>
              {activePredictedGameIds.length}/10 matches predicted
            </Text>
            <Text style={styles.bottomBarSub}>
              {isCorrectScoreMode ? 'Ready for Exact Score Reel' : 'Ready to generate Reel'}
            </Text>
          </View>
          <TouchableOpacity style={styles.nextBtn} onPress={handleNextToWizard}>
            <Text style={styles.nextBtnText}>Next: Video Setup →</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Picker Modal: Exact Score Stepper OR Normal Betting Markets */}
      {isCorrectScoreMode ? (
        <CorrectScorePickerModal
          visible={activeGameForPicker !== null}
          game={activeGameForPicker}
          initialScore={activeGameForPicker ? csScores[activeGameForPicker.id] || null : null}
          initialReason={activeGameForPicker ? csReasons[activeGameForPicker.id] || '' : ''}
          onClose={() => setActiveGameForPicker(null)}
          onSave={handleSaveCorrectScore}
          onClear={handleClearCorrectScore}
        />
      ) : (
        <PredictionPickerModal
          visible={activeGameForPicker !== null}
          game={activeGameForPicker}
          currentSelections={activeGameForPicker ? gameSelections[activeGameForPicker.id] || [] : []}
          currentReason={activeGameForPicker ? gameReasons[activeGameForPicker.id] || '' : ''}
          availableOptions={bettingOptions}
          onClose={() => setActiveGameForPicker(null)}
          onConfirm={handleConfirmModalSelections}
          onReasonChange={handleModalReasonChange}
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
            <Text style={styles.aiLoadingTitle}>Generating AI Predictions</Text>
            <Text style={styles.aiLoadingSubtitle}>
              Analyzing team stats and statistical betting models...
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
    backgroundColor: THEME.colors.background
  },
  topControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#0a0f1d',
    borderBottomWidth: 1,
    borderColor: THEME.colors.cardBorder
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#070b16',
    borderBottomWidth: 1,
    borderColor: '#17223b'
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 24,
    paddingHorizontal: 14,
    height: 44,
    borderWidth: 1.5,
    borderColor: '#1e293b'
  },
  searchBarFocused: {
    borderColor: THEME.colors.primary,
    backgroundColor: '#111e38'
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
    backgroundColor: '#0f172a',
    paddingVertical: 3,
    paddingHorizontal: 8,
    marginTop: 5,
    marginBottom: 3,
    borderRadius: 5,
    borderLeftWidth: 2.5,
    borderLeftColor: THEME.colors.primary,
    borderWidth: 1,
    borderColor: '#1e293b'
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
    paddingBottom: 80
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
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#0f172a',
    borderTopWidth: 1,
    borderColor: THEME.colors.cardBorder,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14
  },
  bottomBarCount: {
    fontSize: 15,
    fontWeight: 'bold',
    color: THEME.colors.accentGold
  },
  bottomBarSub: {
    fontSize: 12,
    color: THEME.colors.textSecondary
  },
  nextBtn: {
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12
  },
  nextBtnText: {
    color: '#020617',
    fontSize: 14,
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
    paddingHorizontal: 18,
    paddingTop: 28,
    paddingBottom: 32,
    gap: 16
  },
  hubHeader: {
    marginBottom: 8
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
    marginBottom: 6
  },
  hubSubtitle: {
    color: '#94a3b8',
    fontSize: 14,
    lineHeight: 20
  },
  hubOptionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    padding: 18,
    gap: 14
  },
  hubOptionCardGold: {
    borderColor: 'rgba(251, 191, 36, 0.45)'
  },
  hubOptionCardNeon: {
    borderColor: 'rgba(192, 132, 252, 0.5)'
  },
  hubIconCircle: {
    width: 54,
    height: 54,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center'
  },
  hubIconNormal: {
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)'
  },
  hubIconCorrectScore: {
    backgroundColor: 'rgba(251, 191, 36, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.35)'
  },
  hubIconSimulation: {
    backgroundColor: 'rgba(192, 132, 252, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.4)'
  },
  hubOptionBody: {
    flex: 1
  },
  hubOptionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  hubOptionTitle: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4
  },
  hubOptionDesc: {
    color: '#94a3b8',
    fontSize: 12.5,
    lineHeight: 18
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
  }
});
