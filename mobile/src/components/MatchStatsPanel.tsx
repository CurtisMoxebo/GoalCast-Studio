import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../constants/theme';
import {
  MatchAnalyticsResponse,
  MarketProbabilityItem,
  RecentMatchStat
} from '../types';
import { GlassCard, StatusBadge, StudioButton, MONO_FONT } from './ui/FloodlightUI';

type StatsTab = 'PROBABILITIES' | 'LAST10' | 'COMPARE';
type SortMode = 'VALUE' | 'HIGH_PROB' | 'LOW_PROB';

interface MatchStatsPanelProps {
  analytics: MatchAnalyticsResponse | null;
  loading: boolean;
  error: string | null;
  selectedCodes: string[];
  onRetry: () => void;
  onToggleMarket?: (code: string) => void;
}

const formatShortDate = (iso: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const ComparisonBarRow: React.FC<{
  label: string;
  homeVal: number | null;
  awayVal: number | null;
  suffix?: string;
  decimals?: number;
}> = ({ label, homeVal, awayVal, suffix = '', decimals = 1 }) => {
  const h = homeVal ?? 0;
  const a = awayVal ?? 0;
  const sum = h + a;
  const hPct = sum > 0 ? Math.max(8, Math.min(92, (h / sum) * 100)) : 50;
  const fmt = (v: number | null) =>
    v === null ? '—' : `${decimals === 0 ? Math.round(v) : v.toFixed(decimals)}${suffix}`;

  return (
    <View style={styles.compareRow}>
      <View style={styles.compareHeaderRow}>
        <Text style={styles.compareValHome}>{fmt(homeVal)}</Text>
        <Text style={styles.compareLabel}>{label}</Text>
        <Text style={styles.compareValAway}>{fmt(awayVal)}</Text>
      </View>
      <View style={styles.compareBarTrack}>
        <View style={[styles.compareBarHome, { width: `${hPct}%` }]} />
        <View style={[styles.compareBarAway, { width: `${100 - hPct}%` }]} />
      </View>
    </View>
  );
};

export const MatchStatsPanel: React.FC<MatchStatsPanelProps> = ({
  analytics,
  loading,
  error,
  selectedCodes,
  onRetry,
  onToggleMarket
}) => {
  const [activeTab, setActiveTab] = useState<StatsTab>('PROBABILITIES');
  const [sortMode, setSortMode] = useState<SortMode>('VALUE');
  const [recentSide, setRecentSide] = useState<'HOME' | 'AWAY'>('HOME');

  const sortedMarkets = useMemo<MarketProbabilityItem[]>(() => {
    if (!analytics?.markets) return [];
    const copy = [...analytics.markets];
    if (sortMode === 'VALUE') {
      copy.sort((a, b) => b.valueScore - a.valueScore || b.probability - a.probability);
    } else if (sortMode === 'HIGH_PROB') {
      copy.sort((a, b) => b.probability - a.probability);
    } else {
      copy.sort((a, b) => a.probability - b.probability);
    }
    return copy;
  }, [analytics, sortMode]);

  if (loading) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator size="large" color={THEME.colors.primary} />
        <Text style={styles.loadingTitle}>Analyzing Last 10 Matches &amp; Live Odds</Text>
        <Text style={styles.loadingSub}>
          Computing Dixon-Coles probabilities, possession &amp; shot quality...
        </Text>
      </View>
    );
  }

  if (error || !analytics) {
    return (
      <View style={styles.centerBox}>
        <Ionicons name="analytics-outline" size={32} color={THEME.colors.error} />
        <Text style={styles.errorTitle}>Could Not Load Match Statistics</Text>
        <Text style={styles.loadingSub}>{error || 'No analytics data returned.'}</Text>
        <StudioButton
          label="Retry"
          variant="primary"
          compact
          onPress={onRetry}
          style={{ marginTop: 10, minWidth: 120 }}
        />
      </View>
    );
  }

  const activeRecentGames: RecentMatchStat[] =
    recentSide === 'HOME' ? analytics.homeRecentGames : analytics.awayRecentGames;

  return (
    <View style={styles.wrapper}>
      {/* 3-Tab Navigation Bar */}
      <View style={styles.tabBar}>
        {(
          [
            { id: 'PROBABILITIES', label: 'Probabilities' },
            { id: 'LAST10', label: 'Last 10' },
            { id: 'COMPARE', label: 'Stats' }
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              style={[styles.tabPill, active && styles.tabPillActive]}
              onPress={() => setActiveTab(tab.id)}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* TAB 1: Probabilities & Best Betting Value */}
      {activeTab === 'PROBABILITIES' && (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {/* Model Expected Goals Summary */}
          <GlassCard variant="high" style={styles.xgCard}>
            <View style={styles.xgRow}>
              <View style={styles.xgCol}>
                <Text style={styles.xgTeam} numberOfLines={1}>
                  {analytics.homeTeam}
                </Text>
                <Text style={styles.xgNum}>{analytics.expectedGoals.home.toFixed(2)}</Text>
                <Text style={styles.xgSub}>Model xG</Text>
              </View>
              <View style={styles.xgMid}>
                <StatusBadge
                  label={`TOTAL ${analytics.expectedGoals.total.toFixed(2)}`}
                  tone="tertiary"
                  mono
                />
                {analytics.oddsProvider ? (
                  <Text style={styles.providerMono}>{analytics.oddsProvider} Odds</Text>
                ) : (
                  <Text style={styles.providerMono}>Model Only</Text>
                )}
              </View>
              <View style={styles.xgCol}>
                <Text style={styles.xgTeam} numberOfLines={1}>
                  {analytics.awayTeam}
                </Text>
                <Text style={styles.xgNum}>{analytics.expectedGoals.away.toFixed(2)}</Text>
                <Text style={styles.xgSub}>Model xG</Text>
              </View>
            </View>
          </GlassCard>

          {/* Sort Controls (Default: Best Value) */}
          <View style={styles.sortRow}>
            {(
              [
                { id: 'VALUE', label: 'Best Value' },
                { id: 'HIGH_PROB', label: 'Highest %' },
                { id: 'LOW_PROB', label: 'Lowest %' }
              ] as const
            ).map((opt) => {
              const active = sortMode === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={[styles.sortChip, active && styles.sortChipActive]}
                  onPress={() => setSortMode(opt.id)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Markets List: Probability + Decimal Odd + EV Badge */}
          <View style={styles.marketList}>
            {sortedMarkets.map((item, idx) => {
              const isSelected = selectedCodes.includes(item.code);
              const pct = Math.round(item.probability * 100);
              const evPct = item.expectedValue !== null ? item.expectedValue * 100 : null;
              const isPositiveEv = evPct !== null && evPct > 0;

              return (
                <TouchableOpacity
                  key={item.code}
                  style={[
                    styles.marketRow,
                    isSelected && styles.marketRowSelected,
                    idx === 0 && sortMode === 'VALUE' && styles.marketRowTopValue
                  ]}
                  onPress={() => onToggleMarket?.(item.code)}
                  activeOpacity={0.8}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <View style={styles.marketTitleLine}>
                      {idx === 0 && sortMode === 'VALUE' && (
                        <View style={styles.topBadge}>
                          <Text style={styles.topBadgeText}>BEST VALUE</Text>
                        </View>
                      )}
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={14} color={THEME.colors.primary} />
                      )}
                      <Text style={styles.marketLabel} numberOfLines={1}>
                        {item.label}
                      </Text>
                    </View>

                    {/* Probability Progress Bar */}
                    <View style={styles.probBarTrack}>
                      <View
                        style={[
                          styles.probBarFill,
                          {
                            width: `${Math.max(4, Math.min(100, pct))}%`,
                            backgroundColor: isPositiveEv
                              ? THEME.colors.success
                              : THEME.colors.primary
                          }
                        ]}
                      />
                    </View>
                  </View>

                  {/* Right Side: Probability % + Odd beside it + EV */}
                  <View style={styles.marketRightMetrics}>
                    <View style={styles.probAndOddRow}>
                      <Text style={styles.probValueMono}>{pct}%</Text>
                      <View
                        style={[
                          styles.oddBadge,
                          item.oddsSource === 'live' && styles.oddBadgeLive
                        ]}
                      >
                        <Text
                          style={[
                            styles.oddBadgeText,
                            item.oddsSource === 'live' && styles.oddBadgeTextLive
                          ]}
                        >
                          {item.decimalOdds !== null
                            ? `${item.oddsSource === 'calibrated' ? '~' : ''}${item.decimalOdds.toFixed(2)}`
                            : 'N/A'}
                        </Text>
                      </View>
                    </View>
                    {evPct !== null && (
                      <Text
                        style={[
                          styles.evText,
                          isPositiveEv ? styles.evTextPos : styles.evTextNeg
                        ]}
                      >
                        {isPositiveEv ? '+' : ''}
                        {evPct.toFixed(1)}% EV
                      </Text>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      )}

      {/* TAB 2: Last 10 Games Results for Each Team */}
      {activeTab === 'LAST10' && (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          <View style={styles.teamToggleRow}>
            <TouchableOpacity
              style={[styles.teamToggleBtn, recentSide === 'HOME' && styles.teamToggleBtnActive]}
              onPress={() => setRecentSide('HOME')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.teamToggleText,
                  recentSide === 'HOME' && styles.teamToggleTextActive
                ]}
                numberOfLines={1}
              >
                {analytics.homeTeam} ({analytics.homeStats.wins}W-{analytics.homeStats.draws}D-
                {analytics.homeStats.losses}L)
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.teamToggleBtn, recentSide === 'AWAY' && styles.teamToggleBtnActive]}
              onPress={() => setRecentSide('AWAY')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.teamToggleText,
                  recentSide === 'AWAY' && styles.teamToggleTextActive
                ]}
                numberOfLines={1}
              >
                {analytics.awayTeam} ({analytics.awayStats.wins}W-{analytics.awayStats.draws}D-
                {analytics.awayStats.losses}L)
              </Text>
            </TouchableOpacity>
          </View>

          {activeRecentGames.length === 0 ? (
            <View style={styles.emptyRecentBox}>
              <Text style={styles.loadingSub}>No recent completed matches found for this team.</Text>
            </View>
          ) : (
            <View style={styles.marketList}>
              {activeRecentGames.map((m, idx) => {
                const resColor =
                  m.result === 'W'
                    ? THEME.colors.success
                    : m.result === 'L'
                    ? THEME.colors.error
                    : THEME.colors.warning;
                const resBg =
                  m.result === 'W'
                    ? THEME.colors.successContainer
                    : m.result === 'L'
                    ? THEME.colors.errorContainer
                    : THEME.colors.warningContainer;

                return (
                  <View key={`${m.eventId}_${idx}`} style={styles.recentCard}>
                    <View style={[styles.resultBadge, { backgroundColor: resBg }]}>
                      <Text style={[styles.resultBadgeText, { color: resColor }]}>{m.result}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={styles.recentTopLine}>
                        <Text style={styles.venueTag}>{m.isHome ? 'H' : 'A'}</Text>
                        <Text style={styles.recentOppName} numberOfLines={1}>
                          vs {m.opponent}
                        </Text>
                        <Text style={styles.recentDate}>{formatShortDate(m.date)}</Text>
                      </View>
                      <View style={styles.recentStatsLine}>
                        {typeof m.possessionPct === 'number' && (
                          <Text style={styles.miniStat}>Poss {Math.round(m.possessionPct)}%</Text>
                        )}
                        {typeof m.shotsOnTarget === 'number' && (
                          <Text style={styles.miniStat}>SOT {m.shotsOnTarget}</Text>
                        )}
                        {typeof m.totalShots === 'number' && (
                          <Text style={styles.miniStat}>Shots {m.totalShots}</Text>
                        )}
                        {typeof m.corners === 'number' && (
                          <Text style={styles.miniStat}>Cor {m.corners}</Text>
                        )}
                      </View>
                    </View>
                    <View style={styles.recentScoreBox}>
                      <Text style={styles.recentScoreText}>
                        {m.teamGoals} - {m.opponentGoals}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}

      {/* TAB 3: Team Stats Comparison (Last 10 Games) */}
      {activeTab === 'COMPARE' && (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          <GlassCard style={styles.compareCard}>
            <View style={styles.compareTeamsHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.compareTeamName} numberOfLines={1}>
                  {analytics.homeTeam}
                </Text>
                <View style={styles.formDotsRow}>
                  {analytics.homeStats.form.map((f, i) => (
                    <View
                      key={i}
                      style={[
                        styles.formDot,
                        f === 'W'
                          ? { backgroundColor: THEME.colors.successContainer }
                          : f === 'L'
                          ? { backgroundColor: THEME.colors.errorContainer }
                          : { backgroundColor: THEME.colors.warningContainer }
                      ]}
                    >
                      <Text
                        style={[
                          styles.formDotText,
                          f === 'W'
                            ? { color: THEME.colors.success }
                            : f === 'L'
                            ? { color: THEME.colors.error }
                            : { color: THEME.colors.warning }
                        ]}
                      >
                        {f}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>

              <View style={{ flex: 1, alignItems: 'flex-end' }}>
                <Text style={[styles.compareTeamName, { textAlign: 'right' }]} numberOfLines={1}>
                  {analytics.awayTeam}
                </Text>
                <View style={styles.formDotsRow}>
                  {analytics.awayStats.form.map((f, i) => (
                    <View
                      key={i}
                      style={[
                        styles.formDot,
                        f === 'W'
                          ? { backgroundColor: THEME.colors.successContainer }
                          : f === 'L'
                          ? { backgroundColor: THEME.colors.errorContainer }
                          : { backgroundColor: THEME.colors.warningContainer }
                      ]}
                    >
                      <Text
                        style={[
                          styles.formDotText,
                          f === 'W'
                            ? { color: THEME.colors.success }
                            : f === 'L'
                            ? { color: THEME.colors.error }
                            : { color: THEME.colors.warning }
                        ]}
                      >
                        {f}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>

            <ComparisonBarRow
              label="Avg Goals Scored"
              homeVal={analytics.homeStats.avgGoalsFor}
              awayVal={analytics.awayStats.avgGoalsFor}
              decimals={2}
            />
            <ComparisonBarRow
              label="Avg Goals Conceded"
              homeVal={analytics.homeStats.avgGoalsAgainst}
              awayVal={analytics.awayStats.avgGoalsAgainst}
              decimals={2}
            />
            <ComparisonBarRow
              label="Avg Possession"
              homeVal={analytics.homeStats.avgPossessionPct}
              awayVal={analytics.awayStats.avgPossessionPct}
              suffix="%"
              decimals={0}
            />
            <ComparisonBarRow
              label="Avg Shots on Target"
              homeVal={analytics.homeStats.avgShotsOnTarget}
              awayVal={analytics.awayStats.avgShotsOnTarget}
              decimals={1}
            />
            <ComparisonBarRow
              label="Avg Total Shots"
              homeVal={analytics.homeStats.avgShots}
              awayVal={analytics.awayStats.avgShots}
              decimals={1}
            />
            <ComparisonBarRow
              label="Avg Corners"
              homeVal={analytics.homeStats.avgCorners}
              awayVal={analytics.awayStats.avgCorners}
              decimals={1}
            />
            <ComparisonBarRow
              label="Clean Sheets (Last 10)"
              homeVal={analytics.homeStats.cleanSheets}
              awayVal={analytics.awayStats.cleanSheets}
              decimals={0}
            />
            <ComparisonBarRow
              label="BTTS Hit Rate"
              homeVal={Math.round(analytics.homeStats.bttsRate * 100)}
              awayVal={Math.round(analytics.awayStats.bttsRate * 100)}
              suffix="%"
              decimals={0}
            />
            <ComparisonBarRow
              label="Over 2.5 Hit Rate"
              homeVal={Math.round(analytics.homeStats.over25Rate * 100)}
              awayVal={Math.round(analytics.awayStats.over25Rate * 100)}
              suffix="%"
              decimals={0}
            />
          </GlassCard>
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    minHeight: 390
  },
  centerBox: {
    paddingVertical: 44,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  loadingTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: THEME.colors.textPrimary,
    textAlign: 'center',
    marginTop: 6
  },
  errorTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: THEME.colors.error,
    textAlign: 'center'
  },
  loadingSub: {
    fontSize: 12,
    color: THEME.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18
  },
  tabBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    marginBottom: 10
  },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: THEME.borderRadius.full,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center'
  },
  tabPillActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  tabPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  tabPillTextActive: {
    color: THEME.colors.onPrimary,
    fontWeight: '800'
  },
  scroll: {
    maxHeight: 420,
    paddingHorizontal: 16
  },
  scrollContent: {
    paddingBottom: 20,
    gap: 10
  },
  xgCard: {
    padding: 12
  },
  xgRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  xgCol: {
    flex: 1,
    alignItems: 'center'
  },
  xgMid: {
    alignItems: 'center',
    gap: 4
  },
  xgTeam: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  xgNum: {
    fontFamily: MONO_FONT,
    fontSize: 22,
    fontWeight: '900',
    color: THEME.colors.primary,
    marginTop: 2
  },
  xgSub: {
    fontSize: 10,
    color: THEME.colors.textMuted,
    fontWeight: '600'
  },
  providerMono: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    color: THEME.colors.textMuted
  },
  sortRow: {
    flexDirection: 'row',
    gap: 6
  },
  sortChip: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: THEME.borderRadius.sm,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center'
  },
  sortChipActive: {
    backgroundColor: THEME.colors.tertiaryContainer,
    borderColor: THEME.colors.tertiaryBorder
  },
  sortChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  sortChipTextActive: {
    color: THEME.colors.onTertiaryContainer
  },
  marketList: {
    gap: 8
  },
  marketRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  marketRowSelected: {
    borderColor: THEME.colors.primary,
    backgroundColor: THEME.colors.glassHigh
  },
  marketRowTopValue: {
    borderColor: THEME.colors.successBorder
  },
  marketTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6
  },
  topBadge: {
    backgroundColor: THEME.colors.successContainer,
    borderRadius: THEME.borderRadius.full,
    paddingHorizontal: 6,
    paddingVertical: 1
  },
  topBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 9,
    fontWeight: '800',
    color: THEME.colors.onSuccessContainer
  },
  marketLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textPrimary,
    flex: 1
  },
  probBarTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: THEME.colors.surfaceHighest,
    overflow: 'hidden'
  },
  probBarFill: {
    height: '100%',
    borderRadius: 2
  },
  marketRightMetrics: {
    alignItems: 'flex-end',
    gap: 3
  },
  probAndOddRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  probValueMono: {
    fontFamily: MONO_FONT,
    fontSize: 14,
    fontWeight: '900',
    color: THEME.colors.textPrimary
  },
  oddBadge: {
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2
  },
  oddBadgeLive: {
    backgroundColor: THEME.colors.primarySoft,
    borderColor: THEME.colors.primaryBorder
  },
  oddBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.textSecondary
  },
  oddBadgeTextLive: {
    color: THEME.colors.primary
  },
  evText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '700'
  },
  evTextPos: {
    color: THEME.colors.success
  },
  evTextNeg: {
    color: THEME.colors.textMuted
  },
  teamToggleRow: {
    flexDirection: 'row',
    gap: 8
  },
  teamToggleBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: THEME.borderRadius.md,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center'
  },
  teamToggleBtnActive: {
    backgroundColor: THEME.colors.glassHigh,
    borderColor: THEME.colors.primaryBorder
  },
  teamToggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  teamToggleTextActive: {
    color: THEME.colors.primary
  },
  emptyRecentBox: {
    paddingVertical: 28,
    alignItems: 'center'
  },
  recentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 10,
    paddingVertical: 9
  },
  resultBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center'
  },
  resultBadgeText: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '900'
  },
  recentTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  venueTag: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '800',
    color: THEME.colors.tertiary,
    backgroundColor: THEME.colors.tertiarySoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4
  },
  recentOppName: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.textPrimary,
    flex: 1
  },
  recentDate: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    color: THEME.colors.textMuted
  },
  recentStatsLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4
  },
  miniStat: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    color: THEME.colors.textSecondary
  },
  recentScoreBox: {
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5
  },
  recentScoreText: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '900',
    color: THEME.colors.textPrimary
  },
  compareCard: {
    gap: 14
  },
  compareTeamsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.hairlineSubtle
  },
  compareTeamName: {
    fontSize: 14,
    fontWeight: '800',
    color: THEME.colors.textPrimary,
    marginBottom: 5
  },
  formDotsRow: {
    flexDirection: 'row',
    gap: 4
  },
  formDot: {
    width: 20,
    height: 20,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center'
  },
  formDotText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '900'
  },
  compareRow: {
    gap: 5
  },
  compareHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  compareLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  compareValHome: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.primary
  },
  compareValAway: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.tertiary
  },
  compareBarTrack: {
    flexDirection: 'row',
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: THEME.colors.surfaceHighest,
    gap: 2
  },
  compareBarHome: {
    height: '100%',
    backgroundColor: THEME.colors.primary,
    borderRadius: 3
  },
  compareBarAway: {
    height: '100%',
    backgroundColor: THEME.colors.tertiary,
    borderRadius: 3
  }
});
