import type { XtreamCredentials } from './iptvCredentialsStore';

export type IptvLanguageGroup = 'EN' | 'FR' | 'ES' | 'OTHER';

export interface XtreamCategory {
  category_id: string;
  category_name: string;
}

export interface XtreamLiveStream {
  stream_id: number;
  name: string;
  stream_icon?: string;
  epg_channel_id?: string | null;
  category_id: string;
}

export interface XtreamEpgItem {
  id: string;
  title: string;
  description: string;
  start: string;
  end: string;
  startTimestamp?: number;
  stopTimestamp?: number;
  isLive?: boolean;
}

export interface ParsedMatchChannel {
  status: 'LIVE' | 'NEXT';
  teamA: string;
  teamB: string;
  languageCode: string;
  languageGroup: IptvLanguageGroup;
  channelLabel: string;
  rawName: string;
}

export interface IndexedMatchChannel {
  stream: XtreamLiveStream;
  parsed: ParsedMatchChannel;
}

export interface MatchedGameChannel {
  stream: XtreamLiveStream;
  parsed: ParsedMatchChannel;
  /** 2 when both teams matched, 1 when a single team matched */
  matchStrength: 1 | 2;
}

export type GroupedMatchChannels = Record<IptvLanguageGroup, MatchedGameChannel[]>;

export function normalizeXtreamServerUrl(raw: string): string {
  let trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  return trimmed;
}

export function buildXtreamStreamUrl(
  creds: Pick<XtreamCredentials, 'serverUrl' | 'username' | 'password'>,
  streamId: number | string,
  ext: 'm3u8' | 'ts' = 'm3u8'
): string {
  const base = normalizeXtreamServerUrl(creds.serverUrl);
  return `${base}/live/${encodeURIComponent(creds.username)}/${encodeURIComponent(creds.password)}/${streamId}.${ext}`;
}

export function mapLanguagePrefixToGroup(prefixRaw: string): IptvLanguageGroup {
  const code = prefixRaw.trim().toUpperCase();
  if (['EN', 'ENG', 'UK', 'US', 'USA', 'CA', 'AU', 'IE', 'NZ', 'GB'].includes(code)) {
    return 'EN';
  }
  if (['FR', 'FRA', 'FRE', 'BE', 'QC'].includes(code)) {
    return 'FR';
  }
  if (['ES', 'ESP', 'SPA', 'MX', 'LA', 'LATAM', 'AR', 'CO', 'CL', 'PE', 'UY'].includes(code)) {
    return 'ES';
  }
  return 'OTHER';
}

/**
 * Parses IPTV channel names matching either of the 2 supported match formats:
 * 1) "Live | Zamora CF vs. Betis | all | 8K EXCLUSIVE | FR: SOCCER PPV 28"
 * 2) "Next | Real Zaragoza vs. Barcelona | all | 15-12-2026 | 20:37 (GMT) | 8K EXCLUSIVE | DE: SOCCER PPV 25"
 * Also tolerates leading emoji/symbols (e.g. "🔴 Live | ...").
 */
export function parseMatchChannelName(rawName: string): ParsedMatchChannel | null {
  if (!rawName || !rawName.includes('|')) return null;
  const parts = rawName
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length < 4) return null;

  const firstClean = parts[0].replace(/^[^a-zA-Z]+/, '').trim().toLowerCase();
  if (firstClean !== 'live' && firstClean !== 'next') return null;

  const matchPart = parts[1];
  const vsSplit = matchPart.split(/\s+(?:vs\.?|v\.?|-|–)\s+/i);
  if (vsSplit.length !== 2) return null;

  const teamA = vsSplit[0].trim();
  const teamB = vsSplit[1].trim();
  if (!teamA || !teamB) return null;

  const finalSection = parts[parts.length - 1];
  const langMatch = finalSection.match(/^[\[\(]?([A-Za-z]{2,6})[\]\)]?\s*[:\-]\s*(.+)$/);
  const languageCode = langMatch ? langMatch[1].toUpperCase() : 'OTHER';
  const languageGroup = langMatch ? mapLanguagePrefixToGroup(languageCode) : 'OTHER';

  return {
    status: firstClean === 'live' ? 'LIVE' : 'NEXT',
    teamA,
    teamB,
    languageCode,
    languageGroup,
    channelLabel: finalSection,
    rawName
  };
}

/**
 * Pre-indexes only the match-formatted IPTV channels once per channel refresh,
 * making per-game matching across 100+ fixtures instantaneous even with 25,000+ total IPTV channels.
 */
export function indexMatchChannels(streams: XtreamLiveStream[]): IndexedMatchChannel[] {
  const indexed: IndexedMatchChannel[] = [];
  for (const stream of streams) {
    const parsed = parseMatchChannelName(stream.name);
    if (parsed) {
      indexed.push({ stream, parsed });
    }
  }
  return indexed;
}

// Generic legal/club designators that never distinguish two different clubs
const GENERIC_CLUB_WORDS = new Set([
  'fc',
  'cf',
  'sc',
  'ac',
  'as',
  'cd',
  'ud',
  'sd',
  'sv',
  'fk',
  'sk',
  'afc',
  'cfc',
  'rcd',
  'ssc',
  'vfb',
  'vfl',
  'tsg',
  'rbl',
  'club',
  'deportivo',
  'real',
  'de',
  'la',
  'el',
  'los',
  'las',
  'del',
  'da',
  'do',
  'dos',
  'das'
]);

// Shared city names where two rival clubs coexist (must NOT match on city alone if conflicting qualifiers exist)
const MULTI_CLUB_CITIES = new Set([
  'manchester',
  'madrid',
  'milan',
  'sheffield',
  'bristol',
  'sevilla',
  'glasgow',
  'london',
  'roma',
  'rome',
  'turin',
  'torino',
  'genoa',
  'istanbul',
  'athens',
  'lisbon',
  'lisboa',
  'buenos',
  'aires',
  'sao',
  'paulo',
  'rio',
  'mexico'
]);

// Canonical alias expansion for common ESPN <-> IPTV abbreviations
const CLUB_ALIAS_MAP: Array<[RegExp, string]> = [
  [/\bpsg\b/g, 'paris saint germain'],
  [/\bman\s+utd\b/g, 'manchester united'],
  [/\bman\s+united\b/g, 'manchester united'],
  [/\bman\s+city\b/g, 'manchester city'],
  [/\bspurs\b/g, 'tottenham hotspur'],
  [/\bwolves\b/g, 'wolverhampton wanderers'],
  [/\bnottm\s+forest\b/g, 'nottingham forest'],
  [/\bwest\s+brom\b/g, 'west bromwich albion'],
  [/\bqpr\b/g, 'queens park rangers'],
  [/\bsheffield\s+utd\b/g, 'sheffield united'],
  [/\bsheff\s+utd\b/g, 'sheffield united'],
  [/\bsheff\s+wed\b/g, 'sheffield wednesday'],
  [/\bbvb\b/g, 'borussia dortmund'],
  [/\binternazionale\b/g, 'inter milan'],
  [/\binter\s+milano\b/g, 'inter milan'],
  [/\bbayern\s+munchen\b/g, 'bayern munich'],
  [/\batleti\b/g, 'atletico madrid'],
  [/\bathletic\s+club\b/g, 'athletic bilbao'],
  [/\bolympique\s+lyonnais\b/g, 'lyon'],
  [/\bolympique\s+marseille\b/g, 'marseille'],
  [/\bolympique\s+de\s+marseille\b/g, 'marseille'],
  [/\bsaint\s+etienne\b/g, 'saint etienne'],
  [/\bst\s+etienne\b/g, 'saint etienne']
];

function normalizeTeamName(raw: string): string {
  let norm = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const [pattern, replacement] of CLUB_ALIAS_MAP) {
    norm = norm.replace(pattern, replacement);
  }
  return norm.replace(/\s+/g, ' ').trim();
}

function getCoreTeamTokens(raw: string): string[] {
  const norm = normalizeTeamName(raw);
  if (!norm) return [];
  const tokens = norm.split(' ').filter((t) => t.length >= 2 && !GENERIC_CLUB_WORDS.has(t));
  return tokens.length > 0 ? tokens : norm.split(' ').filter((t) => t.length >= 2);
}

export function isTeamNameMatch(gameTeam: string, channelTeam: string): boolean {
  const a = normalizeTeamName(gameTeam);
  const b = normalizeTeamName(channelTeam);
  if (!a || !b) return false;
  if (a === b) return true;

  const coreA = getCoreTeamTokens(gameTeam);
  const coreB = getCoreTeamTokens(channelTeam);
  if (coreA.length === 0 || coreB.length === 0) return false;

  const setA = new Set(coreA);
  const setB = new Set(coreB);

  // Exact core token match (e.g. "Real Betis" -> ["betis"] == "Betis" -> ["betis"])
  if (coreA.length === coreB.length && coreA.every((t) => setB.has(t))) {
    return true;
  }

  const overlap = coreA.filter((t) => setB.has(t));
  if (overlap.length === 0) {
    // Allow prefix substring match for truncated single-word names like "Barca" vs "Barcelona" (len >= 5)
    if (a.length >= 5 && b.includes(a)) return true;
    if (b.length >= 5 && a.includes(b)) return true;
    return false;
  }

  // Prevent cross-city false positives like "Manchester United" vs "Manchester City"
  // or "Real Madrid" vs "Atletico Madrid" or "AC Milan" vs "Inter Milan":
  // If the ONLY overlapping token(s) are shared city names AND one side has another non-city qualifier
  // that differs from the other side, reject!
  const overlapIsOnlyCity = overlap.every((t) => MULTI_CLUB_CITIES.has(t));
  if (overlapIsOnlyCity) {
    const extraA = coreA.filter((t) => !MULTI_CLUB_CITIES.has(t));
    const extraB = coreB.filter((t) => !MULTI_CLUB_CITIES.has(t));
    // Only allow matching on a multi-club city if BOTH sides have no distinguishing extra qualifier
    // (e.g., "Real Madrid" -> ["madrid"] vs "Madrid" -> ["madrid"] matches,
    //  while "Real Madrid" -> ["madrid"] vs "Atletico Madrid" -> ["atletico", "madrid"] does NOT)
    if (extraA.length > 0 || extraB.length > 0) {
      return false;
    }
    return true;
  }

  // At least one non-city distinctive token matches (e.g. "betis", "barcelona", "zaragoza", "zamora", "inter", "atletico")
  if (overlap.some((t) => !MULTI_CLUB_CITIES.has(t) && t.length >= 4)) {
    // Still guard against e.g. "Sheffield United" vs "Newcastle United" matching on "united" alone!
    const genericQualifiers = new Set(['united', 'city', 'town', 'rovers', 'wanderers', 'albion', 'athletic', 'sporting', 'olympic']);
    const nonGenericOverlap = overlap.filter((t) => !genericQualifiers.has(t) && !MULTI_CLUB_CITIES.has(t));
    if (nonGenericOverlap.length > 0) return true;
    // If overlap is only a qualifier like "united"/"city", require all tokens of the shorter name to match
    return overlap.length >= Math.min(coreA.length, coreB.length);
  }

  return overlap.length >= Math.min(coreA.length, coreB.length);
}

/**
 * Matches pre-indexed IPTV match channels for a given game (matches if at least 1 team matches).
 * Sorts 2-team matches before 1-team matches, then LIVE before NEXT.
 */
export function matchIndexedChannelsForGame(
  indexed: IndexedMatchChannel[],
  homeTeam: string,
  awayTeam: string
): GroupedMatchChannels {
  const grouped: GroupedMatchChannels = {
    EN: [],
    FR: [],
    ES: [],
    OTHER: []
  };

  for (const item of indexed) {
    const { parsed, stream } = item;
    const matchesHome =
      isTeamNameMatch(homeTeam, parsed.teamA) || isTeamNameMatch(homeTeam, parsed.teamB);
    const matchesAway =
      isTeamNameMatch(awayTeam, parsed.teamA) || isTeamNameMatch(awayTeam, parsed.teamB);

    if (matchesHome || matchesAway) {
      const matchStrength: 1 | 2 = matchesHome && matchesAway ? 2 : 1;
      grouped[parsed.languageGroup].push({ stream, parsed, matchStrength });
    }
  }

  (['EN', 'FR', 'ES', 'OTHER'] as IptvLanguageGroup[]).forEach((lang) => {
    grouped[lang].sort((a, b) => {
      if (a.matchStrength !== b.matchStrength) {
        return b.matchStrength - a.matchStrength;
      }
      if (a.parsed.status !== b.parsed.status) {
        return a.parsed.status === 'LIVE' ? -1 : 1;
      }
      return a.parsed.channelLabel.localeCompare(b.parsed.channelLabel);
    });
  });

  return grouped;
}

/**
 * Convenience wrapper matching raw live streams for a given football game.
 */
export function matchChannelsForGame(
  streams: XtreamLiveStream[],
  homeTeam: string,
  awayTeam: string
): GroupedMatchChannels {
  return matchIndexedChannelsForGame(indexMatchChannels(streams), homeTeam, awayTeam);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Pure-JS Base64 -> UTF-8 decoder that works consistently on Android Hermes, iOS JSC, and Node,
 * including accented characters (French/Spanish EPG) and strings with whitespace.
 */
export function decodeBase64Utf8(input?: string): string {
  if (!input) return '';
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return input;
  }

  try {
    const bytes: number[] = [];
    for (let i = 0; i < cleaned.length; i += 4) {
      const c1 = B64_CHARS.indexOf(cleaned[i]);
      const c2 = B64_CHARS.indexOf(cleaned[i + 1]);
      const c3 = cleaned[i + 2] === '=' ? -1 : B64_CHARS.indexOf(cleaned[i + 2]);
      const c4 = cleaned[i + 3] === '=' ? -1 : B64_CHARS.indexOf(cleaned[i + 3]);
      if (c1 < 0 || c2 < 0) return input;

      bytes.push((c1 << 2) | (c2 >> 4));
      if (c3 >= 0) bytes.push(((c2 & 15) << 4) | (c3 >> 2));
      if (c4 >= 0) bytes.push(((c3 & 3) << 6) | c4);
    }

    // Decode UTF-8 byte sequence safely
    let out = '';
    let i = 0;
    while (i < bytes.length) {
      const b0 = bytes[i++];
      if (b0 < 0x80) {
        out += String.fromCharCode(b0);
      } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
        const b1 = bytes[i++];
        out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
      } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
        const b1 = bytes[i++];
        const b2 = bytes[i++];
        out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
      } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
        const b1 = bytes[i++];
        const b2 = bytes[i++];
        const b3 = bytes[i++];
        const cp =
          (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) -
          0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      } else {
        out += String.fromCharCode(b0);
      }
    }
    return out;
  } catch {
    return input;
  }
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'GoalCastStudio/1.0' }
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

class IptvService {
  private cachedCategories: XtreamCategory[] | null = null;
  private cachedStreams: XtreamLiveStream[] | null = null;

  public clearCache(): void {
    this.cachedCategories = null;
    this.cachedStreams = null;
  }

  public async testConnection(
    creds: Pick<XtreamCredentials, 'serverUrl' | 'username' | 'password'>
  ): Promise<{ ok: boolean; error?: string; username?: string; expDate?: string }> {
    const base = normalizeXtreamServerUrl(creds.serverUrl);
    if (!base || !creds.username.trim() || !creds.password) {
      return { ok: false, error: 'Please enter Server URL, Username, and Password.' };
    }
    try {
      const url = `${base}/player_api.php?username=${encodeURIComponent(creds.username.trim())}&password=${encodeURIComponent(creds.password)}`;
      const res = await fetchWithTimeout(url, 15000);
      if (!res.ok) {
        return { ok: false, error: `Server responded with HTTP ${res.status}` };
      }
      const data = await res.json().catch(() => null);
      const userInfo = data?.user_info;
      if (!userInfo || Number(userInfo.auth) !== 1) {
        return { ok: false, error: 'Invalid Xtream credentials or unauthorized account.' };
      }
      if (userInfo.status && String(userInfo.status).toLowerCase() !== 'active') {
        return { ok: false, error: `Account status is "${userInfo.status}".` };
      }
      return {
        ok: true,
        username: userInfo.username,
        expDate: userInfo.exp_date
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Could not reach IPTV server.' };
    }
  }

  public async fetchCategories(
    creds: XtreamCredentials,
    forceRefresh = false
  ): Promise<XtreamCategory[]> {
    if (!forceRefresh && this.cachedCategories) {
      return this.cachedCategories;
    }
    const base = normalizeXtreamServerUrl(creds.serverUrl);
    const url = `${base}/player_api.php?username=${encodeURIComponent(creds.username)}&password=${encodeURIComponent(creds.password)}&action=get_live_categories`;
    const res = await fetchWithTimeout(url, 20000);
    if (!res.ok) throw new Error(`Failed to load IPTV categories (HTTP ${res.status})`);
    const data = await res.json();
    const list: XtreamCategory[] = Array.isArray(data)
      ? data.map((c: any) => ({
          category_id: String(c.category_id ?? ''),
          category_name: String(c.category_name ?? 'Uncategorized')
        }))
      : [];
    this.cachedCategories = list;
    return list;
  }

  public async fetchLiveStreams(
    creds: XtreamCredentials,
    forceRefresh = false
  ): Promise<XtreamLiveStream[]> {
    if (!forceRefresh && this.cachedStreams) {
      return this.cachedStreams;
    }
    const base = normalizeXtreamServerUrl(creds.serverUrl);
    const url = `${base}/player_api.php?username=${encodeURIComponent(creds.username)}&password=${encodeURIComponent(creds.password)}&action=get_live_streams`;
    const res = await fetchWithTimeout(url, 35000);
    if (!res.ok) throw new Error(`Failed to load IPTV channels (HTTP ${res.status})`);
    const data = await res.json();
    const list: XtreamLiveStream[] = Array.isArray(data)
      ? data.map((s: any) => ({
          stream_id: Number(s.stream_id),
          name: String(s.name ?? ''),
          stream_icon: s.stream_icon ? String(s.stream_icon) : undefined,
          epg_channel_id: s.epg_channel_id ? String(s.epg_channel_id) : null,
          category_id: String(s.category_id ?? '')
        }))
      : [];
    this.cachedStreams = list;
    return list;
  }

  public async fetchShortEpg(
    creds: XtreamCredentials,
    streamId: number | string
  ): Promise<XtreamEpgItem[]> {
    try {
      const base = normalizeXtreamServerUrl(creds.serverUrl);
      const url = `${base}/player_api.php?username=${encodeURIComponent(creds.username)}&password=${encodeURIComponent(creds.password)}&action=get_short_epg&stream_id=${encodeURIComponent(String(streamId))}&limit=10`;
      const res = await fetchWithTimeout(url, 12000);
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      const listings = Array.isArray(data?.epg_listings) ? data.epg_listings : [];
      const nowSec = Math.floor(Date.now() / 1000);
      return listings.map((item: any, idx: number) => {
        const startTs = Number(item.start_timestamp || 0);
        const stopTs = Number(item.stop_timestamp || 0);
        return {
          id: String(item.id || `${streamId}_${idx}`),
          title: decodeBase64Utf8(item.title),
          description: decodeBase64Utf8(item.description),
          start: String(item.start || ''),
          end: String(item.end || ''),
          startTimestamp: startTs || undefined,
          stopTimestamp: stopTs || undefined,
          isLive: startTs > 0 && stopTs > 0 && nowSec >= startTs && nowSec <= stopTs
        };
      });
    } catch {
      return [];
    }
  }
}

export const iptvService = new IptvService();
