import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Pressable,
  ScrollView,
  SectionList,
  Modal,
  Image,
  RefreshControl,
  StyleSheet,
  ActivityIndicator,
  Alert
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../constants/theme';
import { GlassCard, StudioButton, StatusBadge, MONO_FONT } from '../components/ui/FloodlightUI';
import { mobileApi } from '../services/api';
import { iptvCredentialsStore, type XtreamCredentials } from '../services/iptvCredentialsStore';
import {
  iptvService,
  indexMatchChannels,
  matchIndexedChannelsForGame,
  normalizeXtreamServerUrl,
  type XtreamCategory,
  type XtreamLiveStream
} from '../services/iptvService';
import { IptvPlayerView, type LiveDayGame } from '../components/IptvPlayerView';

type TvSection = 'FOOTBALL' | 'LIVE_TV';

function formatLocalDateYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDateYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalDateYmd(dt);
}

function formatDateLabel(ymd: string): string {
  const today = formatLocalDateYmd(new Date());
  if (ymd === today) return 'Today';
  if (ymd === shiftDateYmd(today, 1)) return 'Tomorrow';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  if (isNaN(dt.getTime())) return ymd;
  return dt
    .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    .replace(',', '');
}

function formatKickoffLocal(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function getTeamMonogram(teamName: string): string {
  const words = teamName
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'FC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

const TeamLogoBadge: React.FC<{
  uri?: string;
  teamName: string;
  onPressMissingLogo?: (teamName: string) => void;
}> = ({ uri, teamName, onPressMissingLogo }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={styles.teamLogo}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <TouchableOpacity
      style={styles.teamLogoFallback}
      onPress={(e) => {
        e.stopPropagation();
        onPressMissingLogo?.(teamName);
      }}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      activeOpacity={0.75}
    >
      <Text style={styles.teamLogoFallbackText} numberOfLines={1}>
        {getTeamMonogram(teamName)}
      </Text>
    </TouchableOpacity>
  );
};

interface LiveTvScreenProps {
  isActive?: boolean;
  onFocusFlowChange?: (focused: boolean) => void;
}

export const LiveTvScreen: React.FC<LiveTvScreenProps> = ({
  isActive = true,
  onFocusFlowChange
}) => {
  const [isHydrating, setIsHydrating] = useState(true);
  const [accounts, setAccounts] = useState<XtreamCredentials[]>([]);
  const [creds, setCreds] = useState<XtreamCredentials | null>(null);
  const [showAddAccountForm, setShowAddAccountForm] = useState(false);

  // Login form state
  const [playlistName, setPlaylistName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isTestingLogin, setIsTestingLogin] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Navigation & menu state
  const [activeSection, setActiveSection] = useState<TvSection>('FOOTBALL');
  const [menuOpen, setMenuOpen] = useState(false);

  // IPTV channels & categories state (categories start collapsed for 60fps with 20k+ channels)
  const [categories, setCategories] = useState<XtreamCategory[]>([]);
  const [streams, setStreams] = useState<XtreamLiveStream[]>([]);
  const [isLoadingChannels, setIsLoadingChannels] = useState(false);
  const [channelSearch, setChannelSearch] = useState('');
  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({});

  // Football games state
  const [selectedDate, setSelectedDate] = useState<string>(() => formatLocalDateYmd(new Date()));
  const [liveOnly, setLiveOnly] = useState(false);
  const [games, setGames] = useState<LiveDayGame[]>([]);
  const [isLoadingGames, setIsLoadingGames] = useState(false);
  const [gameSearch, setGameSearch] = useState('');

  // Player state
  const [selectedGame, setSelectedGame] = useState<LiveDayGame | null>(null);
  const [directChannel, setDirectChannel] = useState<XtreamLiveStream | null>(null);

  // Manual team logo URL modal state
  const [logoEditTeam, setLogoEditTeam] = useState<string | null>(null);
  const [logoEditUrl, setLogoEditUrl] = useState('');
  const [isSavingLogo, setIsSavingLogo] = useState(false);

  const handleSaveCustomLogo = async () => {
    if (!logoEditTeam) return;
    const cleaned = logoEditUrl.trim();
    if (!/^https?:\/\/.+/i.test(cleaned)) {
      Alert.alert('Invalid URL', 'Please enter a valid image URL starting with http:// or https://');
      return;
    }
    setIsSavingLogo(true);
    try {
      await mobileApi.saveCustomTeamLogo(logoEditTeam, cleaned);
      const targetLower = logoEditTeam.trim().toLowerCase();
      setGames((prev) =>
        prev.map((g) => ({
          ...g,
          homeTeamLogo: g.homeTeam.trim().toLowerCase() === targetLower ? cleaned : g.homeTeamLogo,
          awayTeamLogo: g.awayTeam.trim().toLowerCase() === targetLower ? cleaned : g.awayTeamLogo
        }))
      );
      setLogoEditTeam(null);
      setLogoEditUrl('');
    } catch (err: any) {
      Alert.alert('Save Failed', err?.message || 'Could not save team logo URL.');
    } finally {
      setIsSavingLogo(false);
    }
  };

  const isPlayerOpen = Boolean(selectedGame || directChannel);

  useEffect(() => {
    if (!isActive) return;
    onFocusFlowChange?.(isPlayerOpen);
  }, [isActive, isPlayerOpen, onFocusFlowChange]);

  const loadIptvData = useCallback(async (activeCreds: XtreamCredentials, forceRefresh = false) => {
    setIsLoadingChannels(true);
    try {
      const [cats, liveStreams] = await Promise.all([
        iptvService.fetchCategories(activeCreds, forceRefresh),
        iptvService.fetchLiveStreams(activeCreds, forceRefresh)
      ]);
      setCategories(cats);
      setStreams(liveStreams);
    } catch (err: any) {
      Alert.alert('IPTV Refresh Error', err?.message || 'Could not load IPTV channels.');
    } finally {
      setIsLoadingChannels(false);
    }
  }, []);

  const loadGamesForDate = useCallback(async (dateStr: string) => {
    setIsLoadingGames(true);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const list = await mobileApi.fetchLiveDayGames(dateStr, tz);
      setGames(list);
      setSelectedGame((prev) => {
        if (!prev) return prev;
        return list.find((g) => g.id === prev.id) || prev;
      });
    } catch (err: any) {
      console.warn('[LiveTvScreen] Failed to load games:', err);
      setGames([]);
    } finally {
      setIsLoadingGames(false);
    }
  }, []);

  // Hydrate saved credentials on mount
  useEffect(() => {
    (async () => {
      const { accounts: savedAccounts, activeAccount } = await iptvCredentialsStore.load();
      setAccounts(savedAccounts);
      if (activeAccount) {
        setCreds(activeAccount);
        loadIptvData(activeAccount, false);
      }
      setIsHydrating(false);
    })();
  }, [loadIptvData]);

  // Single authoritative effect to fetch football games whenever logged in or date changes
  useEffect(() => {
    if (creds) {
      loadGamesForDate(selectedDate);
    }
  }, [creds, selectedDate, loadGamesForDate]);

  const handleLogin = async () => {
    setLoginError('');
    const trimmedName = playlistName.trim();
    if (!trimmedName) {
      setLoginError('Please enter a Playlist Name so you can identify this account.');
      return;
    }
    const candidate = {
      id: '',
      playlistName: trimmedName,
      serverUrl: normalizeXtreamServerUrl(serverUrl),
      username: username.trim(),
      password
    };
    setIsTestingLogin(true);
    try {
      const check = await iptvService.testConnection(candidate);
      if (!check.ok) {
        setLoginError(check.error || 'Connection failed. Please check your Xtream credentials.');
        return;
      }
      const { accounts: updatedAccounts, activeAccount } =
        await iptvCredentialsStore.saveAccount(candidate);
      iptvService.clearCache();
      setAccounts(updatedAccounts);
      setCreds(activeAccount);
      setShowAddAccountForm(false);
      setPlaylistName('');
      setServerUrl('');
      setUsername('');
      setPassword('');
      setExpandedCats({});
      setActiveSection('FOOTBALL');
      loadIptvData(activeAccount, true);
    } finally {
      setIsTestingLogin(false);
    }
  };

  const handleSwitchAccount = async (account: XtreamCredentials) => {
    setMenuOpen(false);
    setShowAddAccountForm(false);
    setSelectedGame(null);
    setDirectChannel(null);
    setExpandedCats({});
    iptvService.clearCache();
    const active = await iptvCredentialsStore.setActiveAccount(account.id);
    if (active) {
      setCreds(active);
      loadIptvData(active, true);
    }
  };

  const handleRemoveAccount = (account: XtreamCredentials) => {
    Alert.alert(
      'Remove Playlist',
      `Remove "${account.playlistName}" (${account.username}) from this device?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setMenuOpen(false);
            iptvService.clearCache();
            const { accounts: nextAccounts, activeAccount } =
              await iptvCredentialsStore.removeAccount(account.id);
            setAccounts(nextAccounts);
            setCreds(activeAccount);
            setSelectedGame(null);
            setDirectChannel(null);
            setExpandedCats({});
            if (activeAccount) {
              loadIptvData(activeAccount, true);
            } else {
              setCategories([]);
              setStreams([]);
            }
          }
        }
      ]
    );
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    iptvService.clearCache();
    await iptvCredentialsStore.setActiveAccount(null);
    setCreds(null);
    setShowAddAccountForm(false);
    setSelectedGame(null);
    setDirectChannel(null);
    setCategories([]);
    setStreams([]);
    setExpandedCats({});
  };

  const handleRefreshChannels = useCallback(() => {
    if (!creds) return;
    loadIptvData(creds, true);
    if (activeSection === 'FOOTBALL') {
      loadGamesForDate(selectedDate);
    }
  }, [creds, activeSection, selectedDate, loadIptvData, loadGamesForDate]);

  // Pre-index match-formatted IPTV channels ONCE per streams load
  const indexedMatchChannels = useMemo(() => indexMatchChannels(streams), [streams]);

  // Fast channel count lookup per game ID for badges on Football game cards
  const matchCountByGameId = useMemo(() => {
    const counts: Record<string, number> = {};
    if (indexedMatchChannels.length === 0) return counts;
    for (const g of games) {
      const grouped = matchIndexedChannelsForGame(indexedMatchChannels, g.homeTeam, g.awayTeam);
      counts[g.id] =
        grouped.EN.length + grouped.FR.length + grouped.ES.length + grouped.OTHER.length;
    }
    return counts;
  }, [games, indexedMatchChannels]);

  // Competition-grouped football games
  const gameSections = useMemo(() => {
    const q = gameSearch.trim().toLowerCase();
    const base = liveOnly ? games.filter((g) => g.status === 'LIVE') : games;
    const filtered = q
      ? base.filter(
          (g) =>
            g.homeTeam.toLowerCase().includes(q) ||
            g.awayTeam.toLowerCase().includes(q) ||
            g.competition.toLowerCase().includes(q)
        )
      : base;

    const map = new Map<string, LiveDayGame[]>();
    for (const g of filtered) {
      const list = map.get(g.competition) || [];
      list.push(g);
      map.set(g.competition, list);
    }
    return Array.from(map.entries()).map(([title, data]) => ({ title, data }));
  }, [games, gameSearch, liveOnly]);

  // Category-grouped IPTV channels for Live TV section
  // Categories start collapsed so even 25,000+ channels render instantaneously; searching auto-expands matches!
  const channelSections = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    const catNameById = new Map<string, string>();
    for (const c of categories) {
      catNameById.set(c.category_id, c.category_name);
    }

    const filtered = q ? streams.filter((s) => s.name.toLowerCase().includes(q)) : streams;

    const map = new Map<string, { id: string; title: string; data: XtreamLiveStream[] }>();
    for (const s of filtered) {
      const catId = s.category_id || 'uncategorized';
      const catName = catNameById.get(catId) || 'Other Channels';
      let bucket = map.get(catId);
      if (!bucket) {
        bucket = { id: catId, title: catName, data: [] };
        map.set(catId, bucket);
      }
      bucket.data.push(s);
    }

    const isSearching = q.length > 0;
    return Array.from(map.values()).map((b) => ({
      id: b.id,
      title: b.title,
      totalCount: b.data.length,
      data: isSearching || expandedCats[b.id] ? b.data : []
    }));
  }, [categories, streams, channelSearch, expandedCats]);

  // Matched channels for the currently selected football game
  const matchedChannelsForSelectedGame = useMemo(() => {
    if (!selectedGame) return null;
    return matchIndexedChannelsForGame(
      indexedMatchChannels,
      selectedGame.homeTeam,
      selectedGame.awayTeam
    );
  }, [selectedGame, indexedMatchChannels]);

  if (isHydrating) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator size="large" color={THEME.colors.primary} />
      </View>
    );
  }

  // 1. XTREAM CODES LOGIN / ADD PLAYLIST PAGE
  if (!creds || showAddAccountForm) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.loginContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.loginTitleRow}>
          {showAddAccountForm && creds ? (
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() => {
                setShowAddAccountForm(false);
                setLoginError('');
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="arrow-back" size={20} color={THEME.colors.textPrimary} />
            </TouchableOpacity>
          ) : null}
          <Text style={styles.pageTitle}>
            {showAddAccountForm ? 'ADD IPTV PLAYLIST' : 'LIVE TV · IPTV'}
          </Text>
        </View>

        {!showAddAccountForm && accounts.length > 0 ? (
          <GlassCard style={styles.loginCard}>
            <Text style={styles.cardTitle}>Saved Playlists</Text>
            <View style={{ gap: 8 }}>
              {accounts.map((acc) => (
                <View key={acc.id} style={styles.savedAccountRow}>
                  <TouchableOpacity
                    style={{ flex: 1 }}
                    onPress={() => handleSwitchAccount(acc)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.savedAccountName} numberOfLines={1}>
                      {acc.playlistName}
                    </Text>
                    <Text style={styles.savedAccountSub} numberOfLines={1}>
                      {acc.username} · {acc.serverUrl}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.savedAccountDeleteBtn}
                    onPress={() => handleRemoveAccount(acc)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="trash-outline" size={16} color={THEME.colors.error} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          </GlassCard>
        ) : null}

        <GlassCard style={styles.loginCard}>
          <View style={styles.loginHeader}>
            <Ionicons name="tv-outline" size={26} color={THEME.colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Xtream Codes Login</Text>
              <Text style={styles.cardSub}>
                Sign in with your IPTV provider credentials to stream live football & TV.
              </Text>
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Playlist Name</Text>
            <TextInput
              style={styles.input}
              value={playlistName}
              onChangeText={setPlaylistName}
              placeholder="e.g. Main 8K IPTV"
              placeholderTextColor={THEME.colors.textMuted}
              autoCapitalize="words"
              autoCorrect={false}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Server URL</Text>
            <TextInput
              style={styles.input}
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://example.com:8080"
              placeholderTextColor={THEME.colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Username</Text>
            <TextInput
              style={styles.input}
              value={username}
              onChangeText={setUsername}
              placeholder="Enter username"
              placeholderTextColor={THEME.colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Password</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                style={styles.passwordInput}
                value={password}
                onChangeText={setPassword}
                placeholder="Enter password"
                placeholderTextColor={THEME.colors.textMuted}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={handleLogin}
              />
              <TouchableOpacity
                onPress={() => setShowPassword((v) => !v)}
                style={styles.eyeBtn}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={THEME.colors.textSecondary}
                />
              </TouchableOpacity>
            </View>
          </View>

          {loginError ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle-outline" size={16} color={THEME.colors.error} />
              <Text style={styles.errorText}>{loginError}</Text>
            </View>
          ) : null}

          <StudioButton
            label="Connect & Save"
            icon="log-in-outline"
            variant="primary"
            loading={isTestingLogin}
            onPress={handleLogin}
          />
        </GlassCard>
      </ScrollView>
    );
  }

  // 2. FULL-SCREEN PLAYER + EPG PAGE
  if (isPlayerOpen && isActive) {
    return (
      <IptvPlayerView
        creds={creds}
        game={selectedGame}
        groupedChannels={matchedChannelsForSelectedGame}
        directChannel={directChannel}
        isRefreshingChannels={isLoadingChannels}
        onRefreshChannels={handleRefreshChannels}
        onBack={() => {
          setSelectedGame(null);
          setDirectChannel(null);
        }}
      />
    );
  }

  // 3. MAIN TV PAGE (FOOTBALL [default] & LIVE TV + MENU)
  return (
    <View style={styles.screen}>
      {/* Top Header */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => setMenuOpen(true)}
          activeOpacity={0.8}
        >
          <Ionicons name="menu" size={22} color={THEME.colors.textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.topTitle}>
            {activeSection === 'FOOTBALL' ? 'FOOTBALL LIVE' : 'LIVE TV'}
          </Text>
          <Text style={styles.topSub}>
            {streams.length} channels · {indexedMatchChannels.length} match feeds
          </Text>
        </View>
      </View>

      {activeSection === 'FOOTBALL' ? (
        <View style={styles.screen}>
          {/* Live-Only Filter Button + Date Selector Bar */}
          <View style={styles.dateRow}>
            <TouchableOpacity
              style={[styles.liveFilterBtn, liveOnly && styles.liveFilterBtnActive]}
              onPress={() => {
                const next = !liveOnly;
                setLiveOnly(next);
                if (next) {
                  setSelectedDate(formatLocalDateYmd(new Date()));
                }
              }}
              activeOpacity={0.8}
            >
              <View style={[styles.liveFilterDot, liveOnly && styles.liveFilterDotActive]} />
              <Text style={[styles.liveFilterText, liveOnly && styles.liveFilterTextActive]}>
                LIVE
              </Text>
            </TouchableOpacity>

            <View style={styles.dateBar}>
              <TouchableOpacity
                style={styles.dateArrow}
                onPress={() => {
                  setLiveOnly(false);
                  setSelectedDate((d) => shiftDateYmd(d, -1));
                }}
              >
                <Ionicons name="chevron-back" size={18} color={THEME.colors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.dateCenter}
                onPress={() => setSelectedDate(formatLocalDateYmd(new Date()))}
              >
                <Text style={styles.dateText}>{formatDateLabel(selectedDate)}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.dateArrow}
                onPress={() => {
                  setLiveOnly(false);
                  setSelectedDate((d) => shiftDateYmd(d, 1));
                }}
              >
                <Ionicons name="chevron-forward" size={18} color={THEME.colors.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Search */}
          <View style={styles.searchWrap}>
            <Ionicons name="search-outline" size={16} color={THEME.colors.textMuted} />
            <TextInput
              style={styles.searchInput}
              value={gameSearch}
              onChangeText={setGameSearch}
              placeholder="Search team or competition..."
              placeholderTextColor={THEME.colors.textMuted}
            />
            {gameSearch ? (
              <TouchableOpacity onPress={() => setGameSearch('')}>
                <Ionicons name="close-circle" size={16} color={THEME.colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          {isLoadingGames && games.length === 0 ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={THEME.colors.primary} />
            </View>
          ) : (
            <SectionList
              sections={gameSections}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.listContent}
              stickySectionHeadersEnabled={false}
              refreshControl={
                <RefreshControl
                  refreshing={isLoadingGames || isLoadingChannels}
                  onRefresh={handleRefreshChannels}
                  tintColor={THEME.colors.primary}
                />
              }
              ListEmptyComponent={
                <Text style={styles.emptyText}>
                  {liveOnly
                    ? 'No live football games right now.'
                    : `No football games found for ${selectedDate}.`}
                </Text>
              }
              renderSectionHeader={({ section }) => (
                <Text style={styles.sectionHeaderText}>{section.title}</Text>
              )}
              renderItem={({ item }) => {
                const chCount = matchCountByGameId[item.id] || 0;
                return (
                  <TouchableOpacity
                    style={styles.gameCard}
                    onPress={() => setSelectedGame(item)}
                    activeOpacity={0.82}
                  >
                    <View style={styles.gameTopRow}>
                      {item.status === 'LIVE' ? (
                        <StatusBadge
                          label={`LIVE · ${item.statusDetail || ''}`}
                          tone="success"
                          dot
                          mono
                        />
                      ) : item.status === 'FINISHED' ? (
                        <StatusBadge label={item.statusDetail || 'FT'} tone="neutral" mono />
                      ) : (
                        <Text style={styles.kickoffText}>{formatKickoffLocal(item.kickoffTime)}</Text>
                      )}
                      <View style={styles.gameRightMeta}>
                        {chCount > 0 ? (
                          <View style={styles.chBadge}>
                            <Ionicons name="tv-outline" size={11} color={THEME.colors.primary} />
                            <Text style={styles.chBadgeText}>{chCount} CH</Text>
                          </View>
                        ) : null}
                        <Ionicons name="play-circle" size={20} color={THEME.colors.primary} />
                      </View>
                    </View>

                    <View style={styles.teamRow}>
                      <TeamLogoBadge
                        uri={item.homeTeamLogo}
                        teamName={item.homeTeam}
                        onPressMissingLogo={(team) => {
                          setLogoEditTeam(team);
                          setLogoEditUrl('');
                        }}
                      />
                      <Text style={styles.teamName} numberOfLines={1}>
                        {item.homeTeam}
                      </Text>
                      {item.homeScore !== null ? (
                        <Text style={styles.scoreText}>{item.homeScore}</Text>
                      ) : null}
                    </View>
                    <View style={styles.teamRow}>
                      <TeamLogoBadge
                        uri={item.awayTeamLogo}
                        teamName={item.awayTeam}
                        onPressMissingLogo={(team) => {
                          setLogoEditTeam(team);
                          setLogoEditUrl('');
                        }}
                      />
                      <Text style={styles.teamName} numberOfLines={1}>
                        {item.awayTeam}
                      </Text>
                      {item.awayScore !== null ? (
                        <Text style={styles.scoreText}>{item.awayScore}</Text>
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </View>
      ) : (
        <View style={styles.screen}>
          {/* Live TV Search */}
          <View style={styles.searchWrap}>
            <Ionicons name="search-outline" size={16} color={THEME.colors.textMuted} />
            <TextInput
              style={styles.searchInput}
              value={channelSearch}
              onChangeText={setChannelSearch}
              placeholder="Search IPTV channels..."
              placeholderTextColor={THEME.colors.textMuted}
            />
            {channelSearch ? (
              <TouchableOpacity onPress={() => setChannelSearch('')}>
                <Ionicons name="close-circle" size={16} color={THEME.colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          {isLoadingChannels && streams.length === 0 ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={THEME.colors.primary} />
            </View>
          ) : (
            <SectionList
              sections={channelSections}
              keyExtractor={(item) => String(item.stream_id)}
              contentContainerStyle={styles.listContent}
              stickySectionHeadersEnabled={false}
              initialNumToRender={25}
              maxToRenderPerBatch={25}
              windowSize={7}
              refreshControl={
                <RefreshControl
                  refreshing={isLoadingChannels}
                  onRefresh={handleRefreshChannels}
                  tintColor={THEME.colors.primary}
                />
              }
              ListEmptyComponent={
                <Text style={styles.emptyText}>No IPTV channels found.</Text>
              }
              renderSectionHeader={({ section }: any) => {
                const isExpanded = channelSearch.trim().length > 0 || Boolean(expandedCats[section.id]);
                return (
                  <TouchableOpacity
                    style={styles.catHeader}
                    onPress={() =>
                      setExpandedCats((prev) => ({ ...prev, [section.id]: !prev[section.id] }))
                    }
                    activeOpacity={0.8}
                  >
                    <Text style={styles.catHeaderTitle} numberOfLines={1}>
                      {section.title}
                    </Text>
                    <View style={styles.catRight}>
                      <Text style={styles.catCount}>{section.totalCount}</Text>
                      <Ionicons
                        name={isExpanded ? 'chevron-up' : 'chevron-down'}
                        size={16}
                        color={THEME.colors.textSecondary}
                      />
                    </View>
                  </TouchableOpacity>
                );
              }}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.tvChannelRow}
                  onPress={() => setDirectChannel(item)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="tv-outline" size={17} color={THEME.colors.primary} />
                  <Text style={styles.tvChannelName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Ionicons name="play-outline" size={17} color={THEME.colors.textSecondary} />
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      )}

      {/* Slide-out TV Menu Modal */}
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}
      >
        <Pressable style={styles.menuBackdrop} onPress={() => setMenuOpen(false)}>
          <Pressable style={styles.menuDrawer} onPress={() => {}}>
            <Text style={styles.menuHeader}>LIVE TV MENU</Text>

            <TouchableOpacity
              style={[styles.menuItem, activeSection === 'FOOTBALL' && styles.menuItemActive]}
              onPress={() => {
                setActiveSection('FOOTBALL');
                setMenuOpen(false);
              }}
            >
              <Ionicons
                name="football-outline"
                size={20}
                color={activeSection === 'FOOTBALL' ? THEME.colors.onPrimary : THEME.colors.textPrimary}
              />
              <Text
                style={[
                  styles.menuItemText,
                  activeSection === 'FOOTBALL' && styles.menuItemTextActive
                ]}
              >
                Football
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.menuItem, activeSection === 'LIVE_TV' && styles.menuItemActive]}
              onPress={() => {
                setActiveSection('LIVE_TV');
                setMenuOpen(false);
              }}
            >
              <Ionicons
                name="tv-outline"
                size={20}
                color={activeSection === 'LIVE_TV' ? THEME.colors.onPrimary : THEME.colors.textPrimary}
              />
              <Text
                style={[
                  styles.menuItemText,
                  activeSection === 'LIVE_TV' && styles.menuItemTextActive
                ]}
              >
                Live TV
              </Text>
            </TouchableOpacity>

            <View style={{ flex: 1 }} />

            <View style={styles.menuFooter}>
              <Text style={styles.menuSectionLabel}>PLAYLISTS</Text>
              <ScrollView style={{ maxHeight: 160 }} showsVerticalScrollIndicator={false}>
                <View style={{ gap: 6 }}>
                  {accounts.map((acc) => {
                    const isCurrent = acc.id === creds.id;
                    return (
                      <View
                        key={acc.id}
                        style={[
                          styles.menuAccountItem,
                          isCurrent && styles.menuAccountItemActive
                        ]}
                      >
                        <TouchableOpacity
                          style={{ flex: 1 }}
                          onPress={() => {
                            if (!isCurrent) handleSwitchAccount(acc);
                            else setMenuOpen(false);
                          }}
                          activeOpacity={0.8}
                        >
                          <Text
                            style={[
                              styles.menuAccountName,
                              isCurrent && styles.menuAccountNameActive
                            ]}
                            numberOfLines={1}
                          >
                            {acc.playlistName}
                          </Text>
                          <Text style={styles.menuAccountText} numberOfLines={1}>
                            {acc.username}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleRemoveAccount(acc)}
                          style={{ padding: 4 }}
                        >
                          <Ionicons name="trash-outline" size={15} color={THEME.colors.textMuted} />
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>

              <TouchableOpacity
                style={styles.addAccountBtn}
                onPress={() => {
                  setMenuOpen(false);
                  setLoginError('');
                  setShowAddAccountForm(true);
                }}
              >
                <Ionicons name="add-circle-outline" size={18} color={THEME.colors.primary} />
                <Text style={styles.addAccountText}>Add Playlist</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
                <Ionicons name="log-out-outline" size={18} color={THEME.colors.error} />
                <Text style={styles.logoutText}>Logout / Switch Account</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Manual Team Logo URL Modal */}
      <Modal
        visible={Boolean(logoEditTeam)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSavingLogo) setLogoEditTeam(null);
        }}
      >
        <Pressable
          style={styles.logoModalBackdrop}
          onPress={() => {
            if (!isSavingLogo) setLogoEditTeam(null);
          }}
        >
          <Pressable style={styles.logoModalCard} onPress={() => {}}>
            <Text style={styles.logoModalTitle}>ADD TEAM LOGO URL</Text>
            <Text style={styles.logoModalTeam} numberOfLines={1}>
              {logoEditTeam}
            </Text>

            {/^https?:\/\/.+/i.test(logoEditUrl.trim()) ? (
              <View style={styles.logoPreviewBox}>
                <Image
                  source={{ uri: logoEditUrl.trim() }}
                  style={styles.logoPreviewImg}
                />
              </View>
            ) : null}

            <TextInput
              style={styles.input}
              value={logoEditUrl}
              onChangeText={setLogoEditUrl}
              placeholder="https://example.com/team-logo.png"
              placeholderTextColor={THEME.colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!isSavingLogo}
              autoFocus
            />

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <StudioButton
                  label="Cancel"
                  variant="secondary"
                  compact
                  disabled={isSavingLogo}
                  onPress={() => setLogoEditTeam(null)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <StudioButton
                  label="Save Logo"
                  icon="checkmark-outline"
                  variant="primary"
                  compact
                  loading={isSavingLogo}
                  onPress={handleSaveCustomLogo}
                />
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent'
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center'
  },
  loginContent: {
    padding: 16,
    paddingTop: 24,
    paddingBottom: 110,
    gap: 16
  },
  pageTitle: {
    fontSize: 25,
    fontWeight: '900',
    letterSpacing: -0.4,
    color: THEME.colors.textPrimary
  },
  loginTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  savedAccountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  savedAccountName: {
    fontSize: 14,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  savedAccountSub: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted,
    marginTop: 2
  },
  savedAccountDeleteBtn: {
    padding: 6
  },
  loginCard: {
    padding: 18,
    gap: 14
  },
  loginHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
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
  fieldGroup: {
    gap: 6
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.7
  },
  input: {
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: THEME.colors.textPrimary,
    fontSize: 14
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    borderRadius: 12
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: THEME.colors.textPrimary,
    fontSize: 14
  },
  eyeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.14)'
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    color: THEME.colors.error
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    justifyContent: 'center',
    alignItems: 'center'
  },
  topTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: THEME.colors.textPrimary
  },
  topSub: {
    fontSize: 11,
    color: THEME.colors.textMuted,
    fontFamily: MONO_FONT
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10
  },
  dateBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 6,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  liveFilterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 46,
    paddingHorizontal: 13,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  liveFilterBtnActive: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderColor: '#EF4444'
  },
  liveFilterDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: THEME.colors.textMuted
  },
  liveFilterDotActive: {
    backgroundColor: '#EF4444'
  },
  liveFilterText: {
    fontSize: 11,
    fontWeight: '900',
    fontFamily: MONO_FONT,
    letterSpacing: 0.6,
    color: THEME.colors.textSecondary
  },
  liveFilterTextActive: {
    color: '#FFFFFF'
  },
  dateArrow: {
    width: 34,
    height: 34,
    justifyContent: 'center',
    alignItems: 'center'
  },
  dateCenter: {
    flex: 1,
    alignItems: 'center'
  },
  dateText: {
    fontSize: 13,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    color: THEME.colors.textPrimary
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 12,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  searchInput: {
    flex: 1,
    color: THEME.colors.textPrimary,
    fontSize: 13
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 115
  },
  emptyText: {
    fontSize: 13,
    color: THEME.colors.textMuted,
    textAlign: 'center',
    marginTop: 40
  },
  sectionHeaderText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
    textTransform: 'uppercase',
    color: THEME.colors.primary,
    marginTop: 14,
    marginBottom: 8
  },
  gameCard: {
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    borderRadius: 14,
    padding: 13,
    marginBottom: 8,
    gap: 7
  },
  gameTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  gameRightMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  chBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(243, 231, 0, 0.14)'
  },
  chBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    color: THEME.colors.primary
  },
  kickoffText: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  teamRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  teamLogo: {
    width: 22,
    height: 22,
    borderRadius: 11,
    resizeMode: 'contain'
  },
  teamLogoFallback: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: THEME.colors.surfaceHighest,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    justifyContent: 'center',
    alignItems: 'center'
  },
  teamLogoFallbackText: {
    fontSize: 9,
    fontWeight: '900',
    fontFamily: MONO_FONT,
    color: THEME.colors.primary
  },
  teamName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.textPrimary
  },
  scoreText: {
    fontSize: 15,
    fontWeight: '900',
    fontFamily: MONO_FONT,
    color: THEME.colors.primary
  },
  catHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginTop: 8,
    marginBottom: 4
  },
  catHeaderTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.primary
  },
  catRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  catCount: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted
  },
  tvChannelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.colors.surfaceContainer,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 6
  },
  tvChannelName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.textPrimary
  },
  menuBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    flexDirection: 'row'
  },
  menuDrawer: {
    width: 260,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRightWidth: 1,
    borderRightColor: THEME.colors.outlineVariant,
    paddingTop: 54,
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 10
  },
  menuHeader: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.2,
    color: THEME.colors.textMuted,
    marginBottom: 8
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12
  },
  menuItemActive: {
    backgroundColor: THEME.colors.primary
  },
  menuItemText: {
    fontSize: 15,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  menuItemTextActive: {
    color: THEME.colors.onPrimary
  },
  menuFooter: {
    borderTopWidth: 1,
    borderTopColor: THEME.colors.outlineVariant,
    paddingTop: 14,
    gap: 10
  },
  menuSectionLabel: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
    color: THEME.colors.textMuted
  },
  menuAccountItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant
  },
  menuAccountItemActive: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(243, 231, 0, 0.08)'
  },
  menuAccountName: {
    fontSize: 13,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  menuAccountNameActive: {
    color: THEME.colors.primary
  },
  menuAccountText: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted
  },
  addAccountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(243, 231, 0, 0.12)'
  },
  addAccountText: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.primary
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.12)'
  },
  logoutText: {
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.error
  },
  logoModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24
  },
  logoModalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: THEME.colors.surfaceContainer,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    padding: 18,
    gap: 12
  },
  logoModalTitle: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
    color: THEME.colors.textMuted
  },
  logoModalTeam: {
    fontSize: 16,
    fontWeight: '800',
    color: THEME.colors.textPrimary
  },
  logoPreviewBox: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 14,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.outlineVariant,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 8
  },
  logoPreviewImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'contain'
  }
});
