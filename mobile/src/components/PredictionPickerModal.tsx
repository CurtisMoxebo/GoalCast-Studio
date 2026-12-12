import React, { useState, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  TextInput,
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../constants/theme';
import { UpcomingGame, PredictionSelection, BettingOption, MatchAnalyticsResponse } from '../types';
import { getConflictingCodes } from '../utils/predictionUtils';
import { mobileApi } from '../services/api';
import { StudioButton, StatusBadge } from './ui/FloodlightUI';
import { MatchStatsPanel } from './MatchStatsPanel';

export { getConflictingCodes };

interface PredictionPickerModalProps {
  visible: boolean;
  game: UpcomingGame | null;
  currentSelections: PredictionSelection[];
  currentReason: string;
  availableOptions: BettingOption[];
  onClose: () => void;
  onConfirm: (selections: PredictionSelection[]) => void;
  onReasonChange: (reason: string) => void;
}

const GOAL_TOTALS = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5];
const TEAM_GOAL_TOTALS = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5];
const CORNER_TOTALS = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16.5, 17.5, 18.5, 19.5];
const TEAM_CORNER_TOTALS = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5];


const RESULT_FALLBACKS: Record<string, { label: string; spokenTemplate: string }> = {
  '1': { label: 'Home Win', spokenTemplate: '{homeTeam} to win' },
  'X': { label: 'Draw', spokenTemplate: 'A draw between {homeTeam} and {awayTeam}' },
  '2': { label: 'Away Win', spokenTemplate: '{awayTeam} to win' },
  '1X': { label: 'Home or Draw', spokenTemplate: '{homeTeam} to win or draw' },
  'X2': { label: 'Away or Draw', spokenTemplate: '{awayTeam} to win or draw' },
  '12': { label: 'Home or Away', spokenTemplate: 'Either team to win' },
  '1 DNB': { label: 'Home Draw No Bet', spokenTemplate: '{homeTeam} draw no bet' },
  '2 DNB': { label: 'Away Draw No Bet', spokenTemplate: '{awayTeam} draw no bet' }
};

const GOALS_FALLBACKS: Record<string, { label: string; spokenTemplate: string }> = {
  BTTS_YES: { label: 'Both Teams to Score - Yes', spokenTemplate: 'Both teams to score' },
  BTTS_NO: { label: 'Both Teams to Score - No', spokenTemplate: 'Both teams not to score' },
  FIRST_GOAL_HOME: { label: 'Home to Score First', spokenTemplate: '{homeTeam} to score first' },
  FIRST_GOAL_AWAY: { label: 'Away to Score First', spokenTemplate: '{awayTeam} to score first' },
  LAST_GOAL_HOME: { label: 'Home to Score Last', spokenTemplate: '{homeTeam} to score last' },
  LAST_GOAL_AWAY: { label: 'Away to Score Last', spokenTemplate: '{awayTeam} to score last' }
};

for (const val of GOAL_TOTALS) {
  GOALS_FALLBACKS[`OVER_${val}_GOALS`] = {
    label: `Total Goals Over ${val}`,
    spokenTemplate: `Over ${val} total goals`
  };
  GOALS_FALLBACKS[`UNDER_${val}_GOALS`] = {
    label: `Total Goals Under ${val}`,
    spokenTemplate: `Under ${val} total goals`
  };
}

for (const val of TEAM_GOAL_TOTALS) {
  GOALS_FALLBACKS[`HOME_OVER_${val}_GOALS`] = {
    label: `Home Team Over ${val} Goals`,
    spokenTemplate: `{homeTeam} over ${val} goals`
  };
  GOALS_FALLBACKS[`HOME_UNDER_${val}_GOALS`] = {
    label: `Home Team Under ${val} Goals`,
    spokenTemplate: `{homeTeam} under ${val} goals`
  };
  GOALS_FALLBACKS[`AWAY_OVER_${val}_GOALS`] = {
    label: `Away Team Over ${val} Goals`,
    spokenTemplate: `{awayTeam} over ${val} goals`
  };
  GOALS_FALLBACKS[`AWAY_UNDER_${val}_GOALS`] = {
    label: `Away Team Under ${val} Goals`,
    spokenTemplate: `{awayTeam} under ${val} goals`
  };
}

const CORNERS_FALLBACKS: Record<string, { label: string; spokenTemplate: string }> = {};

for (const val of CORNER_TOTALS) {
  CORNERS_FALLBACKS[`OVER_${val}_CORNERS`] = {
    label: `Total Corners Over ${val}`,
    spokenTemplate: `Over ${val} corners`
  };
  CORNERS_FALLBACKS[`UNDER_${val}_CORNERS`] = {
    label: `Total Corners Under ${val}`,
    spokenTemplate: `Under ${val} corners`
  };
}

for (const val of TEAM_CORNER_TOTALS) {
  CORNERS_FALLBACKS[`HOME_OVER_${val}_CORNERS`] = {
    label: `Home Team Corners Over ${val}`,
    spokenTemplate: `{homeTeam} over ${val} corners`
  };
  CORNERS_FALLBACKS[`HOME_UNDER_${val}_CORNERS`] = {
    label: `Home Team Corners Under ${val}`,
    spokenTemplate: `{homeTeam} under ${val} corners`
  };
  CORNERS_FALLBACKS[`AWAY_OVER_${val}_CORNERS`] = {
    label: `Away Team Corners Over ${val}`,
    spokenTemplate: `{awayTeam} over ${val} corners`
  };
  CORNERS_FALLBACKS[`AWAY_UNDER_${val}_CORNERS`] = {
    label: `Away Team Corners Under ${val}`,
    spokenTemplate: `{awayTeam} under ${val} corners`
  };
}

export const PredictionPickerModal: React.FC<PredictionPickerModalProps> = ({
  visible,
  game,
  currentSelections,
  currentReason,
  availableOptions,
  onClose,
  onConfirm,
  onReasonChange
}) => {
  const [activeTab, setActiveTab] = useState<'RESULT' | 'GOALS' | 'CORNERS'>('RESULT');
  const [selectedCodes, setSelectedCodes] = useState<string[]>(
    currentSelections.map((s) => s.code)
  );
  const [isGeneratingReason, setIsGeneratingReason] = useState(false);

  // Animated in-modal Statistics View state
  const [showStatsView, setShowStatsView] = useState(false);
  const [analyticsData, setAnalyticsData] = useState<MatchAnalyticsResponse | null>(null);
  const [isLoadingStats, setIsLoadingStats] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const viewAnim = useRef(new Animated.Value(0)).current;

  const animateViewTransition = (toStats: boolean) => {
    setShowStatsView(toStats);
    viewAnim.setValue(0);
    Animated.timing(viewAnim, {
      toValue: 1,
      duration: 240,
      useNativeDriver: true
    }).start();
  };

  const loadMatchStats = async (targetGame: UpcomingGame) => {
    setIsLoadingStats(true);
    setStatsError(null);
    try {
      const data = await mobileApi.fetchMatchAnalytics(targetGame);
      setAnalyticsData(data);
    } catch (err: any) {
      setStatsError(err?.message || 'Failed to load statistics');
    } finally {
      setIsLoadingStats(false);
    }
  };

  const handleToggleStatsView = () => {
    if (!game) return;
    if (showStatsView) {
      animateViewTransition(false);
    } else {
      animateViewTransition(true);
      if (!analyticsData || analyticsData.gameId !== game.id) {
        loadMatchStats(game);
      }
    }
  };

  // Sync state when modal becomes visible
  React.useEffect(() => {
    if (visible) {
      setSelectedCodes(currentSelections.map((s) => s.code));
      setIsGeneratingReason(false);
      setShowStatsView(false);
      viewAnim.setValue(1);
      if (game && analyticsData?.gameId !== game.id) {
        setAnalyticsData(null);
        setStatsError(null);
      }
    }
  }, [visible, currentSelections, game?.id]);

  if (!game) return null;

  const buildSelections = (codes: string[]): PredictionSelection[] => {
    return codes.map((code) => {
      const opt = availableOptions.find((o) => o.code === code);
      const resFallback = RESULT_FALLBACKS[code];
      const goalFallback = GOALS_FALLBACKS[code];
      const cornerFallback = CORNERS_FALLBACKS[code];
      const label = opt?.label || resFallback?.label || goalFallback?.label || cornerFallback?.label || code;
      const category: 'RESULT' | 'GOALS' | 'CORNERS' =
        opt?.category ||
        (code in RESULT_FALLBACKS
          ? 'RESULT'
          : code in GOALS_FALLBACKS
          ? 'GOALS'
          : 'CORNERS');

      let spokenText = opt?.spokenTemplate || resFallback?.spokenTemplate || goalFallback?.spokenTemplate || cornerFallback?.spokenTemplate || label;
      spokenText = spokenText
        .replace('{homeTeam}', game.homeTeam)
        .replace('{awayTeam}', game.awayTeam);

      return {
        code,
        label,
        category,
        spokenText
      };
    });
  };

  const updateSelectionsAndSave = (nextCodes: string[]) => {
    setSelectedCodes(nextCodes);
    onConfirm(buildSelections(nextCodes));
    if (nextCodes.length === 0 && currentReason) {
      onReasonChange('');
    }
  };

  const hasSelections = selectedCodes.length > 0;

  const handleGenerateAiReason = async () => {
    if (!hasSelections) {
      Alert.alert(
        'Prediction Required',
        'Please select at least 1 prediction before generating an AI reason.'
      );
      return;
    }

    setIsGeneratingReason(true);
    try {
      const selections = buildSelections(selectedCodes);
      const generatedReason = await mobileApi.requestPredictionReason(game, selections);
      if (generatedReason) {
        onReasonChange(generatedReason);
      }
    } catch (err: any) {
      Alert.alert('AI Reason Error', err?.message || 'Failed to generate AI reason');
    } finally {
      setIsGeneratingReason(false);
    }
  };

  const spokenPreview = (() => {
    const trimmed = currentReason.trim();
    if (!hasSelections || !trimmed) return '';
    const built = buildSelections(selectedCodes);
    const predText =
      built.length === 1
        ? built[0].spokenText
        : `${built[0].spokenText} and ${built[1].spokenText}`;
    const cleanedReason = trimmed.replace(/^because\s+/i, '');
    return `We expect ${predText} because ${cleanedReason}`;
  })();

  const toggleSelection = (code: string) => {
    // If already selected, deselect it
    if (selectedCodes.includes(code)) {
      const next = selectedCodes.filter((c) => c !== code);
      updateSelectionsAndSave(next);
      return;
    }

    // Find any conflicting selections (column-level in tables, or group-level in binary/result markets)
    const conflicts = getConflictingCodes(code, selectedCodes);
    if (conflicts.length > 0) {
      // Replace conflicting selection(s) without increasing total count
      const next = selectedCodes.filter((c) => !conflicts.includes(c)).concat(code);
      updateSelectionsAndSave(next);
      return;
    }

    // Not replacing an existing in-group selection; check 2-selection limit
    if (selectedCodes.length >= 2) {
      Alert.alert(
        'Maximum Reached',
        'You can make at most 2 betting predictions per match. Please deselect one first.'
      );
      return;
    }

    const next = [...selectedCodes, code];
    updateSelectionsAndSave(next);
  };

  const filteredOptions = availableOptions.filter((opt) => opt.category === activeTab);

  const renderOverUnderTable = (
    title: string,
    totals: number[],
    prefix: string,
    suffix: string = '_GOALS'
  ) => (
    <View style={styles.groupSection}>
      <Text style={styles.groupSectionTitle}>{title}</Text>
      <View style={styles.tableHeaderRow}>
        <View style={styles.tableHeaderCol}>
          <Text style={styles.tableHeaderTextOver}>OVER ↑</Text>
        </View>
        <View style={styles.tableHeaderCol}>
          <Text style={styles.tableHeaderTextUnder}>UNDER ↓</Text>
        </View>
      </View>

      {totals.map((val) => {
        const overCode = `${prefix}OVER_${val}${suffix}`;
        const underCode = `${prefix}UNDER_${val}${suffix}`;
        const isOverSelected = selectedCodes.includes(overCode);
        const isUnderSelected = selectedCodes.includes(underCode);

        return (
          <View key={val} style={styles.tableRow}>
            <TouchableOpacity
              style={[styles.tableCellBtn, isOverSelected && styles.tableCellBtnSelected]}
              onPress={() => toggleSelection(overCode)}
              activeOpacity={0.7}
            >
              <Text style={[styles.tableCellText, isOverSelected && styles.tableCellTextSelected]}>
                {val}
              </Text>
              {isOverSelected && <View style={styles.tableCellActiveDot} />}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tableCellBtn, isUnderSelected && styles.tableCellBtnSelected]}
              onPress={() => toggleSelection(underCode)}
              activeOpacity={0.7}
            >
              <Text style={[styles.tableCellText, isUnderSelected && styles.tableCellTextSelected]}>
                {val}
              </Text>
              {isUnderSelected && <View style={styles.tableCellActiveDot} />}
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );

  return (
    <Modal visible={visible} animationType="slide" transparent={true} onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.container}>
          {/* Top Drag Handle (Mockup 3) */}
          <View style={styles.dragHandleWrap}>
            <View style={styles.dragHandle} />
          </View>

          {/* Header with Stats Toggle Button */}
          <View style={styles.header}>
            {showStatsView && (
              <TouchableOpacity
                onPress={() => animateViewTransition(false)}
                style={styles.backToMarketsBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="arrow-back" size={18} color={THEME.colors.textPrimary} />
              </TouchableOpacity>
            )}
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.title} numberOfLines={1}>
                {game.homeTeam.toUpperCase()} VS {game.awayTeam.toUpperCase()}
              </Text>
              <Text style={styles.subtitle}>
                {showStatsView
                  ? 'Last 10 Games · Probabilities & Live Odds'
                  : 'Select up to 2 betting markets · Conflicts auto-resolve'}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.statsToggleBtn, showStatsView && styles.statsToggleBtnActive]}
              onPress={handleToggleStatsView}
              activeOpacity={0.8}
            >
              <Ionicons
                name={showStatsView ? 'options-outline' : 'stats-chart'}
                size={14}
                color={showStatsView ? THEME.colors.onPrimary : THEME.colors.onTertiaryContainer}
              />
              <Text
                style={[
                  styles.statsToggleBtnText,
                  showStatsView && styles.statsToggleBtnTextActive
                ]}
              >
                {showStatsView ? 'Markets' : 'Stats'}
              </Text>
            </TouchableOpacity>
            <StatusBadge label={`${selectedCodes.length}/2`} tone="primary" mono style={{ marginRight: 6 }} />
            <TouchableOpacity onPress={onClose} style={styles.closeButton}>
              <Ionicons name="close" size={18} color={THEME.colors.textPrimary} />
            </TouchableOpacity>
          </View>

          {showStatsView ? (
            <Animated.View
              style={{
                opacity: viewAnim,
                transform: [
                  {
                    translateX: viewAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [28, 0]
                    })
                  }
                ]
              }}
            >
              <MatchStatsPanel
                analytics={analyticsData}
                loading={isLoadingStats}
                error={statsError}
                selectedCodes={selectedCodes}
                onRetry={() => loadMatchStats(game)}
                onToggleMarket={toggleSelection}
              />
            </Animated.View>
          ) : (
            <Animated.View
              style={{
                opacity: viewAnim,
                transform: [
                  {
                    translateX: viewAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-20, 0]
                    })
                  }
                ]
              }}
            >

          {/* Reason for Prediction (Spoken in Video) */}
          <View style={[styles.reasonCard, !hasSelections && styles.reasonCardDisabled]}>
            <View style={styles.reasonHeaderRow}>
              <Text style={styles.reasonTitle}>💬 Reason (Spoken in Video)</Text>
              <TouchableOpacity
                style={[
                  styles.aiReasonBtn,
                  (!hasSelections || isGeneratingReason) && styles.aiReasonBtnDisabled
                ]}
                onPress={handleGenerateAiReason}
                disabled={!hasSelections || isGeneratingReason}
                activeOpacity={0.75}
              >
                {isGeneratingReason ? (
                  <ActivityIndicator size="small" color="#000000" />
                ) : (
                  <>
                    <Ionicons
                      name="sparkles"
                      size={13}
                      color={hasSelections ? '#000000' : THEME.colors.textMuted}
                    />
                    <Text
                      style={[
                        styles.aiReasonBtnText,
                        !hasSelections && styles.aiReasonBtnTextDisabled
                      ]}
                    >
                      AI Reason
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {!hasSelections ? (
              <View style={styles.reasonLockedBox}>
                <Ionicons name="lock-closed-outline" size={14} color={THEME.colors.textMuted} />
                <Text style={styles.reasonLockedText}>
                  Select at least 1 prediction to write or generate a reason
                </Text>
              </View>
            ) : (
              <>
                <View style={styles.reasonInputWrapper}>
                  <TextInput
                    style={styles.reasonInput}
                    value={currentReason}
                    onChangeText={onReasonChange}
                    placeholder="Optional: e.g. Arsenal have scored in 8 straight home matches"
                    placeholderTextColor={THEME.colors.textMuted}
                    multiline={true}
                    maxLength={240}
                    editable={hasSelections && !isGeneratingReason}
                  />
                  {currentReason.length > 0 && !isGeneratingReason && (
                    <TouchableOpacity
                      style={styles.reasonClearBtn}
                      onPress={() => onReasonChange('')}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close-circle" size={18} color={THEME.colors.textMuted} />
                    </TouchableOpacity>
                  )}
                </View>
                {spokenPreview ? (
                  <Text style={styles.reasonPreviewText} numberOfLines={2}>
                    🗣️ "{spokenPreview}"
                  </Text>
                ) : null}
              </>
            )}
          </View>

          {/* Category Tabs: Result, Goals, Corners */}
          <View style={styles.tabBar}>
            {(['RESULT', 'GOALS', 'CORNERS'] as const).map((tab) => {
              const isActive = activeTab === tab;
              return (
                <TouchableOpacity
                  key={tab}
                  style={[styles.tabButton, isActive && styles.tabButtonActive]}
                  onPress={() => setActiveTab(tab)}
                >
                  <Text style={[styles.tabText, isActive && styles.tabTextActive]}>
                    {tab === 'RESULT' ? '🏆 Result' : tab === 'GOALS' ? '⚽ Goals' : '🚩 Corners'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Options Content */}
          <ScrollView style={styles.optionsList} contentContainerStyle={styles.optionsListContent}>
            {activeTab === 'RESULT' ? (
              <View style={styles.resultGroupsContainer}>
                {/* 1. Match Result (1X2) - 3 Buttons: [Home Win | Draw | Away Win] */}
                <View style={styles.groupSection}>
                  <Text style={styles.groupSectionTitle}>Match Result</Text>
                  <View style={styles.segmentedRow}>
                    {[
                      { code: '1', title: 'Home Win', subtitle: game.homeTeam },
                      { code: 'X', title: 'Draw', subtitle: 'Draw' },
                      { code: '2', title: 'Away Win', subtitle: game.awayTeam }
                    ].map((item) => {
                      const isSelected = selectedCodes.includes(item.code);
                      return (
                        <TouchableOpacity
                          key={item.code}
                          style={[styles.segmentBtn, isSelected && styles.segmentBtnSelected]}
                          onPress={() => toggleSelection(item.code)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.segmentTitle, isSelected && styles.segmentTitleSelected]}
                            numberOfLines={2}
                          >
                            {item.title}
                          </Text>
                          <Text
                            style={[styles.segmentSubtitle, isSelected && styles.segmentSubtitleSelected]}
                            numberOfLines={1}
                          >
                            {item.subtitle}
                          </Text>
                          {isSelected && <View style={styles.segmentActiveDot} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* 2. Double Chance - 3 Buttons: [Home or Draw | Away or Draw | Home or Away] */}
                <View style={styles.groupSection}>
                  <Text style={styles.groupSectionTitle}>Double Chance</Text>
                  <View style={styles.segmentedRow}>
                    {[
                      { code: '1X', title: 'Home or Draw', codeBadge: '1X' },
                      { code: 'X2', title: 'Away or Draw', codeBadge: 'X2' },
                      { code: '12', title: 'Home or Away', codeBadge: '12' }
                    ].map((item) => {
                      const isSelected = selectedCodes.includes(item.code);
                      return (
                        <TouchableOpacity
                          key={item.code}
                          style={[styles.segmentBtn, isSelected && styles.segmentBtnSelected]}
                          onPress={() => toggleSelection(item.code)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.segmentTitle, isSelected && styles.segmentTitleSelected]}
                            numberOfLines={2}
                          >
                            {item.title}
                          </Text>
                          <Text
                            style={[styles.segmentSubtitle, isSelected && styles.segmentSubtitleSelected]}
                            numberOfLines={1}
                          >
                            {item.codeBadge}
                          </Text>
                          {isSelected && <View style={styles.segmentActiveDot} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* 3. Draw No Bet - 2 Buttons: [Home Draw No Bet | Away Draw No Bet] */}
                <View style={styles.groupSection}>
                  <Text style={styles.groupSectionTitle}>Draw No Bet (DNB)</Text>
                  <View style={styles.segmentedRow}>
                    {[
                      { code: '1 DNB', title: 'Home Draw No Bet', subtitle: `${game.homeTeam}` },
                      { code: '2 DNB', title: 'Away Draw No Bet', subtitle: `${game.awayTeam}` }
                    ].map((item) => {
                      const isSelected = selectedCodes.includes(item.code);
                      return (
                        <TouchableOpacity
                          key={item.code}
                          style={[styles.segmentBtn, isSelected && styles.segmentBtnSelected]}
                          onPress={() => toggleSelection(item.code)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.segmentTitle, isSelected && styles.segmentTitleSelected]}
                            numberOfLines={2}
                          >
                            {item.title}
                          </Text>
                          <Text
                            style={[styles.segmentSubtitle, isSelected && styles.segmentSubtitleSelected]}
                            numberOfLines={1}
                          >
                            {item.subtitle}
                          </Text>
                          {isSelected && <View style={styles.segmentActiveDot} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </View>
            ) : activeTab === 'GOALS' ? (
              <View style={styles.resultGroupsContainer}>
                {/* 1. Both Teams to Score (BTTS) - 2 Buttons: [Yes | No] */}
                <View style={styles.groupSection}>
                  <Text style={styles.groupSectionTitle}>Both Teams to Score (BTTS)</Text>
                  <View style={styles.segmentedRow}>
                    {[
                      { code: 'BTTS_YES', title: 'Yes', subtitle: 'Both score' },
                      { code: 'BTTS_NO', title: 'No', subtitle: 'Clean sheet' }
                    ].map((item) => {
                      const isSelected = selectedCodes.includes(item.code);
                      return (
                        <TouchableOpacity
                          key={item.code}
                          style={[styles.segmentBtn, isSelected && styles.segmentBtnSelected]}
                          onPress={() => toggleSelection(item.code)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.segmentTitle, isSelected && styles.segmentTitleSelected]}
                            numberOfLines={1}
                          >
                            {item.title}
                          </Text>
                          <Text
                            style={[styles.segmentSubtitle, isSelected && styles.segmentSubtitleSelected]}
                            numberOfLines={1}
                          >
                            {item.subtitle}
                          </Text>
                          {isSelected && <View style={styles.segmentActiveDot} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* 2. Team to Score First - 2 Buttons: [Home | Away] */}
                <View style={styles.groupSection}>
                  <Text style={styles.groupSectionTitle}>Team to Score First</Text>
                  <View style={styles.segmentedRow}>
                    {[
                      { code: 'FIRST_GOAL_HOME', title: 'Home', subtitle: game.homeTeam },
                      { code: 'FIRST_GOAL_AWAY', title: 'Away', subtitle: game.awayTeam }
                    ].map((item) => {
                      const isSelected = selectedCodes.includes(item.code);
                      return (
                        <TouchableOpacity
                          key={item.code}
                          style={[styles.segmentBtn, isSelected && styles.segmentBtnSelected]}
                          onPress={() => toggleSelection(item.code)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.segmentTitle, isSelected && styles.segmentTitleSelected]}
                            numberOfLines={1}
                          >
                            {item.title}
                          </Text>
                          <Text
                            style={[styles.segmentSubtitle, isSelected && styles.segmentSubtitleSelected]}
                            numberOfLines={1}
                          >
                            {item.subtitle}
                          </Text>
                          {isSelected && <View style={styles.segmentActiveDot} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* 3. Team to Score Last - 2 Buttons: [Home | Away] */}
                <View style={styles.groupSection}>
                  <Text style={styles.groupSectionTitle}>Team to Score Last</Text>
                  <View style={styles.segmentedRow}>
                    {[
                      { code: 'LAST_GOAL_HOME', title: 'Home', subtitle: game.homeTeam },
                      { code: 'LAST_GOAL_AWAY', title: 'Away', subtitle: game.awayTeam }
                    ].map((item) => {
                      const isSelected = selectedCodes.includes(item.code);
                      return (
                        <TouchableOpacity
                          key={item.code}
                          style={[styles.segmentBtn, isSelected && styles.segmentBtnSelected]}
                          onPress={() => toggleSelection(item.code)}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[styles.segmentTitle, isSelected && styles.segmentTitleSelected]}
                            numberOfLines={1}
                          >
                            {item.title}
                          </Text>
                          <Text
                            style={[styles.segmentSubtitle, isSelected && styles.segmentSubtitleSelected]}
                            numberOfLines={1}
                          >
                            {item.subtitle}
                          </Text>
                          {isSelected && <View style={styles.segmentActiveDot} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* 4. Total Goals Over / Under Table */}
                {renderOverUnderTable('Total Goals (Over / Under)', GOAL_TOTALS, '')}

                {/* 5. Home Team Goals Over / Under Table */}
                {renderOverUnderTable(`${game.homeTeam} Goals (Over / Under)`, TEAM_GOAL_TOTALS, 'HOME_')}

                {/* 6. Away Team Goals Over / Under Table */}
                {renderOverUnderTable(`${game.awayTeam} Goals (Over / Under)`, TEAM_GOAL_TOTALS, 'AWAY_')}
              </View>
            ) : (
              <View style={styles.resultGroupsContainer}>
                {/* 1. Total Corners (Over / Under) Table */}
                {renderOverUnderTable('Total Corners (Over / Under)', CORNER_TOTALS, '', '_CORNERS')}

                {/* 2. Home Team Corners Over / Under Table */}
                {renderOverUnderTable(`${game.homeTeam} Corners (Over / Under)`, TEAM_CORNER_TOTALS, 'HOME_', '_CORNERS')}

                {/* 3. Away Team Corners Over / Under Table */}
                {renderOverUnderTable(`${game.awayTeam} Corners (Over / Under)`, TEAM_CORNER_TOTALS, 'AWAY_', '_CORNERS')}
              </View>
            )}
          </ScrollView>
            </Animated.View>
          )}

          {/* Bottom Sheet Footer (Mockup 3) */}
          <View style={styles.sheetFooter}>
            <StudioButton
              label="Clear Picks"
              variant="secondary"
              compact
              disabled={selectedCodes.length === 0}
              onPress={() => updateSelectionsAndSave([])}
              style={{ flex: 1 }}
            />
            <StudioButton
              label={
                selectedCodes.length > 0
                  ? `Confirm ${selectedCodes.length} Pick${selectedCodes.length === 1 ? '' : 's'}`
                  : 'Done'
              }
              variant="primary"
              compact
              onPress={onClose}
              style={{ flex: 1.5 }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end'
  },
  backdropTouch: {
    ...StyleSheet.absoluteFill
  },
  container: {
    backgroundColor: THEME.colors.surfaceLow,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
    paddingTop: 10,
    paddingBottom: 20,
    borderTopWidth: 1,
    borderColor: THEME.colors.hairline
  },
  dragHandleWrap: {
    alignItems: 'center',
    paddingBottom: 10
  },
  dragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(226, 226, 227, 0.22)'
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    marginBottom: 12
  },
  title: {
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: 0.3,
    color: THEME.colors.textPrimary
  },
  subtitle: {
    fontSize: 12,
    color: THEME.colors.textSecondary,
    marginTop: 2
  },
  closeButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    justifyContent: 'center',
    alignItems: 'center'
  },
  closeButtonText: {
    color: THEME.colors.textPrimary,
    fontSize: 16,
    fontWeight: 'bold'
  },
  sheetFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.hairlineSubtle
  },
  counterRow: {
    paddingHorizontal: 20,
    marginBottom: 12
  },
  counterText: {
    fontSize: 13,
    color: THEME.colors.textSecondary
  },
  counterHighlight: {
    color: THEME.colors.accentGold,
    fontWeight: 'bold'
  },
  tabBar: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderColor: THEME.colors.cardBorder
  },
  tabButton: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderBottomWidth: 2,
    borderColor: 'transparent'
  },
  tabButtonActive: {
    borderColor: THEME.colors.primary
  },
  tabText: {
    fontSize: 14,
    fontWeight: '600',
    color: THEME.colors.textMuted
  },
  tabTextActive: {
    color: THEME.colors.primary,
    fontWeight: 'bold'
  },
  optionsList: {
    maxHeight: 380,
    paddingHorizontal: 16
  },
  optionsListContent: {
    paddingBottom: 20
  },
  resultGroupsContainer: {
    paddingBottom: 8
  },
  groupSection: {
    marginBottom: 16
  },
  groupSectionTitle: {
    color: THEME.colors.textSecondary,
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginBottom: 8
  },
  segmentedRow: {
    flexDirection: 'row',
    gap: 8
  },
  segmentBtn: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: THEME.borderRadius.md,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 62,
    position: 'relative'
  },
  segmentBtnSelected: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  segmentTitle: {
    color: THEME.colors.textPrimary,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 3
  },
  segmentTitleSelected: {
    color: THEME.colors.onPrimary,
    fontWeight: '800'
  },
  segmentSubtitle: {
    color: THEME.colors.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center'
  },
  segmentSubtitleSelected: {
    color: THEME.colors.onPrimary,
    opacity: 0.85
  },
  segmentActiveDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: THEME.colors.onPrimary
  },
  tableHeaderRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
    paddingHorizontal: 2
  },
  tableHeaderCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4
  },
  tableHeaderTextOver: {
    color: THEME.colors.tertiary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5
  },
  tableHeaderTextUnder: {
    color: THEME.colors.error,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5
  },
  tableRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6
  },
  tableCellBtn: {
    flex: 1,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    position: 'relative'
  },
  tableCellBtnSelected: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  tableCellText: {
    color: THEME.colors.textPrimary,
    fontSize: 14,
    fontWeight: '800'
  },
  tableCellTextSelected: {
    color: THEME.colors.onPrimary
  },
  tableCellActiveDot: {
    position: 'absolute',
    top: 5,
    right: 8,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: THEME.colors.onPrimary
  },
  optionCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1.5,
    borderColor: 'transparent'
  },
  optionCardSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: '#0c4a6e'
  },
  optionInfo: {
    flex: 1,
    marginRight: 10
  },
  optionLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: THEME.colors.textPrimary
  },
  optionLabelSelected: {
    color: '#38bdf8'
  },
  optionCode: {
    fontSize: 12,
    color: THEME.colors.textMuted,
    marginTop: 2
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: THEME.colors.textMuted,
    justifyContent: 'center',
    alignItems: 'center'
  },
  checkboxSelected: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  checkmark: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900'
  },
  reasonCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  reasonCardDisabled: {
    opacity: 0.72
  },
  reasonHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8
  },
  reasonTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: THEME.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6
  },
  aiReasonBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.colors.tertiary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.borderRadius.full,
    minWidth: 88,
    justifyContent: 'center'
  },
  aiReasonBtnDisabled: {
    backgroundColor: THEME.colors.surfaceHigh
  },
  aiReasonBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.onTertiary
  },
  aiReasonBtnTextDisabled: {
    color: THEME.colors.textMuted
  },
  reasonLockedBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.colors.surfaceLow,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9
  },
  reasonLockedText: {
    fontSize: 12,
    color: THEME.colors.textMuted,
    flex: 1
  },
  reasonInputWrapper: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: THEME.colors.surfaceLow,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  reasonInput: {
    flex: 1,
    color: THEME.colors.textPrimary,
    fontSize: 13,
    lineHeight: 18,
    minHeight: 36,
    maxHeight: 74,
    padding: 0,
    textAlignVertical: 'top'
  },
  reasonClearBtn: {
    marginLeft: 6,
    marginTop: 2
  },
  reasonPreviewText: {
    marginTop: 6,
    fontSize: 11,
    color: THEME.colors.tertiary,
    fontStyle: 'italic'
  },
  backToMarketsBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8
  },
  statsToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.colors.tertiaryContainer,
    borderWidth: 1,
    borderColor: THEME.colors.tertiaryBorder,
    borderRadius: THEME.borderRadius.full,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 6
  },
  statsToggleBtnActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  statsToggleBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: THEME.colors.onTertiaryContainer
  },
  statsToggleBtnTextActive: {
    color: THEME.colors.onPrimary
  }
});
