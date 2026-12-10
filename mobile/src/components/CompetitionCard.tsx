import React from 'react';
import { View, Text, TouchableOpacity, Pressable, Image, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { UpcomingGame, PredictionSelection } from '../types';
import { THEME } from '../constants/theme';
import { formatMatchTime } from '../utils/dateUtils';
import { CompetitionSection } from '../utils/gameUtils';
import { MONO_FONT } from './ui/FloodlightUI';

export type FixtureCardMode = 'PREDICTION' | 'CORRECT_SCORE' | 'SIMULATION';

interface CompetitionCardProps {
  section: CompetitionSection;
  mode?: FixtureCardMode;
  dateBadgeLabel?: string;
  gameSelections: Record<string, PredictionSelection[]>;
  gameReasons?: Record<string, string>;
  selectionOrder?: string[];
  correctScores?: Record<string, { homeScore: number; awayScore: number }>;
  onChangeCorrectScore?: (gameId: string, homeScore: number, awayScore: number) => void;
  onClearCorrectScore?: (gameId: string) => void;
  selectedGameIdsForAi: string[];
  selectionModeEnabled: boolean;
  onToggleSelectForAi: (gameId: string) => void;
  onLongPressGame: (gameId: string) => void;
  onOpenPicker: (game: UpcomingGame) => void;
  onRemoveSelection: (gameId: string, code: string) => void;
}

const TeamCrestCircle: React.FC<{ name: string; logo?: string; accent?: boolean }> = ({
  name,
  logo,
  accent
}) => {
  if (logo) {
    return (
      <View style={styles.crestCircle}>
        <Image source={{ uri: logo }} style={styles.crestImg} resizeMode="contain" />
      </View>
    );
  }
  const initials = name
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .slice(0, 3)
    .toUpperCase();
  return (
    <View style={[styles.crestCircle, accent && styles.crestCircleAccent]}>
      <Text style={[styles.crestInitials, accent && styles.crestInitialsAccent]}>
        {initials || 'FC'}
      </Text>
    </View>
  );
};

export const CompetitionCard: React.FC<CompetitionCardProps> = ({
  section,
  mode = 'PREDICTION',
  dateBadgeLabel,
  gameSelections,
  gameReasons,
  selectionOrder,
  correctScores,
  onChangeCorrectScore,
  onClearCorrectScore,
  selectedGameIdsForAi,
  selectionModeEnabled,
  onToggleSelectForAi,
  onLongPressGame,
  onOpenPicker,
  onRemoveSelection
}) => {
  return (
    <View style={styles.sectionBlock}>
      {/* Competition Section Eyebrow (Mockups 2 & 4) */}
      <View style={styles.sectionHeader}>
        <Text style={styles.compTitle} numberOfLines={1}>
          {section.title}
        </Text>
        {dateBadgeLabel ? (
          <Text style={styles.compDateLabel}>{dateBadgeLabel.toUpperCase()}</Text>
        ) : (
          <Text style={styles.compDateLabel}>{section.data.length} MATCHES</Text>
        )}
      </View>

      {/* Individual Floodlight Glass Match Cards */}
      <View style={styles.cardsStack}>
        {section.data.map((match) => {
          const matchTime = formatMatchTime(match.kickoffTime);
          const selections = gameSelections[match.id] || [];
          const isSelectedForAi = selectedGameIdsForAi.includes(match.id);
          const hasPredictions = selections.length > 0;
          const orderIdx = selectionOrder ? selectionOrder.indexOf(match.id) : -1;
          const reasonText = gameReasons?.[match.id]?.trim();

          // Flow B: Inline Exact Score Stepper Card (Mockup 4)
          if (mode === 'CORRECT_SCORE') {
            const score = correctScores?.[match.id];
            const isSet = Boolean(score);
            const homeVal = score ? score.homeScore : 0;
            const awayVal = score ? score.awayScore : 0;

            return (
              <Pressable
                key={match.id}
                style={({ pressed }) => [
                  styles.matchCard,
                  isSet && styles.matchCardActive,
                  isSelectedForAi && styles.matchCardAiSelected,
                  pressed && styles.matchCardPressed
                ]}
                onLongPress={() => onLongPressGame(match.id)}
                onPress={() => {
                  if (selectionModeEnabled) {
                    onToggleSelectForAi(match.id);
                  } else if (!isSet) {
                    onChangeCorrectScore?.(match.id, 1, 0);
                  }
                }}
                delayLongPress={280}
              >
                <View style={styles.cardHeaderRow}>
                  <View style={styles.cardHeaderLeft}>
                    {isSet && orderIdx >= 0 && (
                      <View style={styles.orderPill}>
                        <Text style={styles.orderPillText}>#{orderIdx + 1}</Text>
                      </View>
                    )}
                    {isSet && Boolean(reasonText) && (
                      <View style={styles.aiPickPill}>
                        <Text style={styles.aiPickPillText}>AI Pick</Text>
                      </View>
                    )}
                    {isSet && !selectionModeEnabled && onClearCorrectScore && (
                      <TouchableOpacity
                        onPress={() => onClearCorrectScore(match.id)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={styles.clearScoreBtn}
                      >
                        <Ionicons name="close" size={13} color={THEME.colors.textSecondary} />
                      </TouchableOpacity>
                    )}
                  </View>

                  <View style={styles.cardHeaderRight}>
                    <Text style={styles.timeMono}>{matchTime} LOCAL</Text>
                    {selectionModeEnabled && (
                      <View style={[styles.aiCheckbox, isSelectedForAi && styles.aiCheckboxActive]}>
                        {isSelectedForAi && (
                          <Ionicons name="checkmark" size={14} color={THEME.colors.onPrimary} />
                        )}
                      </View>
                    )}
                  </View>
                </View>

                <View style={styles.stepperGrid}>
                  {/* Home Team + Inline Stepper */}
                  <View style={styles.stepperTeamCol}>
                    <Text style={styles.stepperTeamName} numberOfLines={1}>
                      {match.homeTeam}
                    </Text>
                    <View style={styles.stepperBox}>
                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() =>
                          onChangeCorrectScore?.(match.id, Math.max(0, homeVal - 1), awayVal)
                        }
                        activeOpacity={0.75}
                      >
                        <Text style={styles.stepperBtnText}>−</Text>
                      </TouchableOpacity>
                      <Text style={[styles.stepperValue, !isSet && styles.stepperValueMuted]}>
                        {isSet ? homeVal : '–'}
                      </Text>
                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() =>
                          onChangeCorrectScore?.(match.id, Math.min(9, homeVal + 1), awayVal)
                        }
                        activeOpacity={0.75}
                      >
                        <Text style={styles.stepperBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <Text style={styles.stepperColon}>:</Text>

                  {/* Away Team + Inline Stepper */}
                  <View style={styles.stepperTeamCol}>
                    <Text style={styles.stepperTeamName} numberOfLines={1}>
                      {match.awayTeam}
                    </Text>
                    <View style={styles.stepperBox}>
                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() =>
                          onChangeCorrectScore?.(match.id, homeVal, Math.max(0, awayVal - 1))
                        }
                        activeOpacity={0.75}
                      >
                        <Text style={styles.stepperBtnText}>−</Text>
                      </TouchableOpacity>
                      <Text style={[styles.stepperValue, !isSet && styles.stepperValueMuted]}>
                        {isSet ? awayVal : '–'}
                      </Text>
                      <TouchableOpacity
                        style={styles.stepperBtn}
                        onPress={() =>
                          onChangeCorrectScore?.(match.id, homeVal, Math.min(9, awayVal + 1))
                        }
                        activeOpacity={0.75}
                      >
                        <Text style={styles.stepperBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>

                {isSet && Boolean(reasonText) && (
                  <View style={styles.reasonQuoteBox}>
                    <Ionicons
                      name="sparkles"
                      size={14}
                      color={THEME.colors.tertiary}
                      style={{ marginTop: 1 }}
                    />
                    <Text style={styles.reasonQuoteText} numberOfLines={2}>
                      “{reasonText}”
                    </Text>
                  </View>
                )}
              </Pressable>
            );
          }

          // Flow A (Match Predictions) & Flow C (Match Simulator) Card (Mockups 2 & 5)
          return (
            <Pressable
              key={match.id}
              style={({ pressed }) => [
                styles.matchCard,
                hasPredictions && styles.matchCardActive,
                isSelectedForAi && styles.matchCardAiSelected,
                pressed && styles.matchCardPressed
              ]}
              onLongPress={() => onLongPressGame(match.id)}
              onPress={() => {
                if (selectionModeEnabled) {
                  onToggleSelectForAi(match.id);
                } else {
                  onOpenPicker(match);
                }
              }}
              delayLongPress={280}
            >
              {/* Top Meta Row */}
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardHeaderLeft}>
                  {hasPredictions && orderIdx >= 0 && (
                    <View style={styles.orderPill}>
                      <Text style={styles.orderPillText}>#{orderIdx + 1}</Text>
                    </View>
                  )}
                  <Text style={styles.timeMono}>{matchTime} LOCAL</Text>
                </View>

                {selectionModeEnabled ? (
                  <View style={[styles.aiCheckbox, isSelectedForAi && styles.aiCheckboxActive]}>
                    {isSelectedForAi && (
                      <Ionicons name="checkmark" size={14} color={THEME.colors.onPrimary} />
                    )}
                  </View>
                ) : mode === 'SIMULATION' ? (
                  <Text style={styles.simActionLink}>Simulate 60s ›</Text>
                ) : hasPredictions ? (
                  <Text
                    style={[
                      styles.picksCountLabel,
                      selections.length === 2 && { color: THEME.colors.primary }
                    ]}
                  >
                    {selections.length}/2 Picks
                  </Text>
                ) : (
                  <Text style={styles.addMarketLink}>+ Select Markets</Text>
                )}
              </View>

              {/* 3-Column Horizontal Team Matchup Row */}
              <View style={styles.matchupRow}>
                <View style={styles.homeSide}>
                  <TeamCrestCircle name={match.homeTeam} logo={match.homeTeamLogo} />
                  <Text style={styles.teamName} numberOfLines={2}>
                    {match.homeTeam}
                  </Text>
                </View>

                <Text style={styles.vsMono}>VS</Text>

                <View style={styles.awaySide}>
                  <Text style={[styles.teamName, styles.teamNameRight]} numberOfLines={2}>
                    {match.awayTeam}
                  </Text>
                  <TeamCrestCircle name={match.awayTeam} logo={match.awayTeamLogo} accent />
                </View>
              </View>

              {/* Selected Market Chips Row (Mockup 2) */}
              {hasPredictions && (
                <View style={styles.chipsRow}>
                  <View style={styles.chipsWrap}>
                    {selections.map((sel) => (
                      <View key={sel.code} style={styles.pickChip}>
                        <Text style={styles.pickChipText} numberOfLines={1}>
                          {sel.label || sel.code}
                        </Text>
                        <TouchableOpacity
                          onPress={(e) => {
                            // @ts-ignore
                            e?.stopPropagation?.();
                            onRemoveSelection(match.id, sel.code);
                          }}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        >
                          <Ionicons
                            name="close"
                            size={13}
                            color={THEME.colors.onPrimaryContainer}
                          />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                  {selections.length === 1 && !selectionModeEnabled && (
                    <Text style={styles.addMarketLink}>+ Add Market</Text>
                  )}
                </View>
              )}

              {/* AI / Spoken Reasoning Quote Box (Mockup 2) */}
              {hasPredictions && Boolean(reasonText) && (
                <View style={styles.reasonQuoteBox}>
                  <Ionicons
                    name="sparkles"
                    size={14}
                    color={THEME.colors.tertiary}
                    style={{ marginTop: 1 }}
                  />
                  <Text style={styles.reasonQuoteText} numberOfLines={2}>
                    “{reasonText}”
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  sectionBlock: {
    marginBottom: 18,
    gap: 10
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2
  },
  compTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textSecondary,
    flex: 1,
    marginRight: 10
  },
  compDateLabel: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.textMuted,
    letterSpacing: 0.4
  },
  cardsStack: {
    gap: 10
  },
  matchCard: {
    backgroundColor: THEME.colors.glass,
    borderRadius: THEME.borderRadius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    padding: 15,
    gap: 12
  },
  matchCardActive: {
    backgroundColor: THEME.colors.glassHigh,
    borderColor: THEME.colors.primaryBorder
  },
  matchCardAiSelected: {
    borderColor: THEME.colors.tertiary,
    backgroundColor: 'rgba(0, 79, 80, 0.35)'
  },
  matchCardPressed: {
    opacity: 0.9
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  cardHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  orderPill: {
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: THEME.borderRadius.full
  },
  orderPillText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '800',
    color: THEME.colors.onPrimary
  },
  aiPickPill: {
    backgroundColor: THEME.colors.tertiaryContainer,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: THEME.borderRadius.full
  },
  aiPickPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.onTertiaryContainer
  },
  clearScoreBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: THEME.colors.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center'
  },
  timeMono: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.textSecondary
  },
  picksCountLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  addMarketLink: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  simActionLink: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.tertiary
  },
  matchupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  homeSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  awaySide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8
  },
  crestCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.colors.surfaceHighest,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    padding: 3
  },
  crestCircleAccent: {
    backgroundColor: THEME.colors.surfaceHigh
  },
  crestImg: {
    width: 24,
    height: 24
  },
  crestInitials: {
    fontSize: 10,
    fontWeight: '900',
    color: THEME.colors.textPrimary,
    letterSpacing: 0.3
  },
  crestInitialsAccent: {
    color: THEME.colors.tertiary
  },
  teamName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  teamNameRight: {
    textAlign: 'right'
  },
  vsMono: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textMuted
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1
  },
  pickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.colors.primaryContainer,
    borderWidth: 1,
    borderColor: THEME.colors.primaryBorder,
    borderRadius: THEME.borderRadius.full,
    paddingLeft: 10,
    paddingRight: 7,
    paddingVertical: 4
  },
  pickChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.onPrimaryContainer,
    maxWidth: 180
  },
  reasonQuoteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: 'rgba(18, 20, 21, 0.55)',
    borderWidth: 1,
    borderColor: THEME.colors.hairlineSubtle,
    borderRadius: THEME.borderRadius.md,
    padding: 10
  },
  reasonQuoteText: {
    flex: 1,
    fontSize: 12,
    color: THEME.colors.textSecondary,
    lineHeight: 17
  },
  aiCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: THEME.colors.outline,
    alignItems: 'center',
    justifyContent: 'center'
  },
  aiCheckboxActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  stepperGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  stepperTeamCol: {
    flex: 1,
    alignItems: 'center',
    gap: 8
  },
  stepperTeamName: {
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.textPrimary,
    textAlign: 'center'
  },
  stepperBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(18, 20, 21, 0.65)',
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    padding: 4
  },
  stepperBtn: {
    width: 32,
    height: 32,
    borderRadius: THEME.borderRadius.sm,
    backgroundColor: THEME.colors.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepperBtnText: {
    fontSize: 18,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  stepperValue: {
    fontFamily: MONO_FONT,
    fontSize: 20,
    fontWeight: '900',
    color: THEME.colors.primary,
    width: 26,
    textAlign: 'center'
  },
  stepperValueMuted: {
    color: THEME.colors.textMuted
  },
  stepperColon: {
    fontFamily: MONO_FONT,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.textMuted,
    marginTop: 22
  }
});
