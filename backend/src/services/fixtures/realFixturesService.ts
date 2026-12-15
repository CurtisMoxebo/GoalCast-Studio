import { UpcomingGame } from '../ai/aiService.interface';

export interface LeagueConfig {
  code: string;
  name: string;
  priority: number;
}

export interface OfficialMatchScore {
  id: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
  completed: boolean;
  statusText: string;
  competition: string;
}

export const SUPPORTED_LEAGUES: LeagueConfig[] = [
  // Top European Domestic Leagues
  { code: 'eng.1', name: 'English Premier League', priority: 1 },
  { code: 'esp.1', name: 'Spanish La Liga', priority: 2 },
  { code: 'ita.1', name: 'Italian Serie A', priority: 3 },
  { code: 'ger.1', name: 'German Bundesliga', priority: 4 },
  { code: 'fra.1', name: 'French Ligue 1', priority: 5 },
  { code: 'por.1', name: 'Portuguese Primeira Liga', priority: 6 },
  { code: 'ned.1', name: 'Dutch Eredivisie', priority: 7 },
  { code: 'tur.1', name: 'Turkish Super Lig', priority: 8 },
  { code: 'sco.1', name: 'Scottish Premiership', priority: 9 },

  // European Continental Competitions
  { code: 'uefa.champions', name: 'UEFA Champions League', priority: 1 },
  { code: 'uefa.europa', name: 'UEFA Europa League', priority: 2 },
  { code: 'uefa.europa.conf', name: 'UEFA Conference League', priority: 3 },
  { code: 'uefa.super_cup', name: 'UEFA Super Cup', priority: 2 },

  // European Domestic Cups
  { code: 'eng.fa', name: 'English FA Cup', priority: 4 },
  { code: 'eng.league_cup', name: 'Carabao Cup', priority: 5 },
  { code: 'esp.copa_del_rey', name: 'Copa del Rey', priority: 5 },
  { code: 'ita.coppa_italia', name: 'Coppa Italia', priority: 5 },
  { code: 'ger.dfb_pokal', name: 'DFB-Pokal', priority: 5 },
  { code: 'fra.coupe_de_france', name: 'Coupe de France', priority: 5 },

  // Saudi Arabia & Asian Continental Competitions
  { code: 'ksa.1', name: 'Saudi Pro League', priority: 6 },
  { code: 'afc.champions', name: 'AFC Champions League Elite', priority: 3 },
  { code: 'afc.cup', name: 'AFC Champions League Two', priority: 4 },

  // American Leagues & Competitions
  { code: 'usa.1', name: 'MLS', priority: 7 },
  { code: 'mex.1', name: 'Liga MX', priority: 8 },
  { code: 'concacaf.champions', name: 'CONCACAF Champions Cup', priority: 6 },
  { code: 'conmebol.libertadores', name: 'Copa Libertadores', priority: 5 },
  { code: 'conmebol.sudamericana', name: 'Copa Sudamericana', priority: 6 },
  { code: 'bra.1', name: 'Brazilian Serie A', priority: 8 },
  { code: 'arg.1', name: 'Argentine Liga Profesional', priority: 8 },

  // International Tournaments & Qualifiers
  { code: 'fifa.world', name: 'FIFA World Cup', priority: 1 },
  { code: 'uefa.euro', name: 'UEFA European Championship', priority: 1 },
  { code: 'uefa.nations', name: 'UEFA Nations League', priority: 3 },
  { code: 'conmebol.america', name: 'Copa América', priority: 2 },
  { code: 'caf.nations', name: 'Africa Cup of Nations', priority: 3 },
  { code: 'afc.asian.cup', name: 'AFC Asian Cup', priority: 4 },
  { code: 'concacaf.gold', name: 'CONCACAF Gold Cup', priority: 4 },
  { code: 'fifa.friendly', name: 'International Friendly', priority: 5 }
];

const ESPN_HOSTS = ['https://site.web.api.espn.com', 'https://site.api.espn.com'];

async function fetchEspnJson(pathAndQuery: string, timeoutMs = 6500): Promise<any | null> {
  for (const host of ESPN_HOSTS) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${host}${pathAndQuery}`, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim().startsWith('{')) continue;
      return JSON.parse(text);
    } catch {
      clearTimeout(timeoutId);
    }
  }
  return null;
}

function formatHexColor(raw?: string, alt?: string): string | undefined {
  const pick = (val?: string) => {
    if (!val || typeof val !== 'string') return undefined;
    const cleaned = val.replace(/^#/, '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return undefined;
    return `#${cleaned.toLowerCase()}`;
  };
  const primary = pick(raw);
  const secondary = pick(alt);
  if (primary && primary !== '#000000' && primary !== '#010101') return primary;
  return secondary || primary;
}

export class RealFixturesService {
  /**
   * Fetches all real official scheduled football fixtures across major global competitions
   * for the specified date string (YYYY-MM-DD).
   * Uses ESPN's single-request unified scoreboard header first (fast & avoids burst rate-limits),
   * with automatic multi-host failover and polite batched per-league fallback.
   */
  public static async fetchRealFixtures(targetDate: string): Promise<UpcomingGame[]> {
    const formattedDate = targetDate.replace(/-/g, '');
    console.log(`[RealFixturesService] 🌐 Fetching real official fixtures for date ${targetDate} (ESPN query: ${formattedDate})...`);

    const supportedByCode = new Map<string, LeagueConfig>();
    SUPPORTED_LEAGUES.forEach((l) => supportedByCode.set(l.code, l));

    const seenMatchIds = new Set<string>();
    const allMatches: (UpcomingGame & { priority: number })[] = [];

    // Primary path: 1 single unified ESPN request covering all soccer leagues for targetDate
    const headerData = await fetchEspnJson(`/apis/v2/scoreboard/header?sport=soccer&dates=${formattedDate}`, 7500);
    const headerLeagues: any[] = headerData?.sports?.[0]?.leagues || [];

    for (const lg of headerLeagues) {
      const slug = String(lg?.slug || '');
      const cfg = supportedByCode.get(slug);
      if (!cfg) continue;

      const compName = lg.name || cfg.name;
      const compLogo = lg.id ? `https://a.espncdn.com/i/leaguelogos/soccer/500/${lg.id}.png` : '';
      const events: any[] = Array.isArray(lg.events) ? lg.events : [];

      for (const ev of events) {
        const comps: any[] = Array.isArray(ev?.competitors) ? ev.competitors : [];
        const homeComp = comps.find((c: any) => c.homeAway === 'home') || comps[0];
        const awayComp = comps.find((c: any) => c.homeAway === 'away') || comps[1];
        if (!homeComp || !awayComp) continue;

        const homeTeam = homeComp.displayName || homeComp.name || 'Home Team';
        const awayTeam = awayComp.displayName || awayComp.name || 'Away Team';
        const matchId = `espn_${ev.id || `${targetDate}_${homeTeam}_${awayTeam}`.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
        if (seenMatchIds.has(matchId)) continue;
        seenMatchIds.add(matchId);

        allMatches.push({
          id: matchId,
          homeTeam,
          homeTeamLogo:
            homeComp.logo ||
            `https://images.fotmob.com/image_resources/logo/teamlogo/${homeComp.id || 'team'}.png`,
          homeTeamColor: formatHexColor(homeComp.color, homeComp.alternateColor),
          awayTeam,
          awayTeamLogo:
            awayComp.logo ||
            `https://images.fotmob.com/image_resources/logo/teamlogo/${awayComp.id || 'team'}.png`,
          awayTeamColor: formatHexColor(awayComp.color, awayComp.alternateColor),
          competition: compName,
          competitionLogo: compLogo,
          kickoffTime: ev.date || `${targetDate}T15:00:00Z`,
          espnEventId: ev.id ? String(ev.id) : undefined,
          espnLeagueCode: slug,
          homeTeamId: homeComp.id ? String(homeComp.id) : undefined,
          awayTeamId: awayComp.id ? String(awayComp.id) : undefined,
          priority: cfg.priority
        });
      }
    }

    // Fallback path: if unified header returned empty (e.g. outage), query top leagues in polite batches of 6
    if (allMatches.length === 0 && !headerData) {
      const CHUNK = 6;
      for (let i = 0; i < SUPPORTED_LEAGUES.length; i += CHUNK) {
        const batch = SUPPORTED_LEAGUES.slice(i, i + CHUNK);
        const batchResults = await Promise.all(
          batch.map(async (league) => {
            const data = await fetchEspnJson(
              `/apis/site/v2/sports/soccer/${league.code}/scoreboard?dates=${formattedDate}`,
              6000
            );
            if (!data) return [];

            const compName = data.leagues?.[0]?.name || league.name;
            const compLogo = data.leagues?.[0]?.logos?.[0]?.href || '';
            const events: any[] = data.events || [];
            const matches: (UpcomingGame & { priority: number })[] = [];

            for (const ev of events) {
              const comps = ev.competitions?.[0]?.competitors || [];
              const homeComp = comps.find((c: any) => c.homeAway === 'home') || comps[0];
              const awayComp = comps.find((c: any) => c.homeAway === 'away') || comps[1];
              if (!homeComp || !awayComp) continue;

              const homeTeam = homeComp.team?.displayName || homeComp.team?.name || 'Home Team';
              const awayTeam = awayComp.team?.displayName || awayComp.team?.name || 'Away Team';
              matches.push({
                id: `espn_${ev.id || `${targetDate}_${homeTeam}_${awayTeam}`.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`,
                homeTeam,
                homeTeamLogo:
                  homeComp.team?.logo ||
                  homeComp.team?.logos?.[0]?.href ||
                  `https://images.fotmob.com/image_resources/logo/teamlogo/${homeComp.id || 'team'}.png`,
                homeTeamColor: formatHexColor(homeComp.team?.color, homeComp.team?.alternateColor),
                awayTeam,
                awayTeamLogo:
                  awayComp.team?.logo ||
                  awayComp.team?.logos?.[0]?.href ||
                  `https://images.fotmob.com/image_resources/logo/teamlogo/${awayComp.id || 'team'}.png`,
                awayTeamColor: formatHexColor(awayComp.team?.color, awayComp.team?.alternateColor),
                competition: compName,
                competitionLogo: compLogo,
                kickoffTime: ev.date || `${targetDate}T15:00:00Z`,
                espnEventId: ev.id ? String(ev.id) : undefined,
                espnLeagueCode: league.code,
                homeTeamId: homeComp.team?.id ? String(homeComp.team.id) : homeComp.id ? String(homeComp.id) : undefined,
                awayTeamId: awayComp.team?.id ? String(awayComp.team.id) : awayComp.id ? String(awayComp.id) : undefined,
                priority: league.priority
              });
            }
            return matches;
          })
        );

        for (const list of batchResults) {
          for (const match of list) {
            if (!seenMatchIds.has(match.id)) {
              seenMatchIds.add(match.id);
              allMatches.push(match);
            }
          }
        }
      }
    }

    // Sort matches: first by league priority, then by kickoff time
    allMatches.sort((a, b) => {
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      return new Date(a.kickoffTime).getTime() - new Date(b.kickoffTime).getTime();
    });

    const finalGames: UpcomingGame[] = allMatches.map(({ priority: _, ...game }) => game);

    console.log(`[RealFixturesService] ✅ Discovered ${finalGames.length} real official matches for ${targetDate}`);
    return finalGames;
  }

  /**
   * Fetches official match scores across supported leagues for a given date (YYYY-MM-DD or YYYYMMDD)
   */
  public static async fetchOfficialMatchScores(targetDate: string): Promise<OfficialMatchScore[]> {
    const formattedDate = targetDate.replace(/-/g, '').slice(0, 8);
    const supportedByCode = new Map<string, LeagueConfig>();
    SUPPORTED_LEAGUES.forEach((l) => supportedByCode.set(l.code, l));

    const allScores: OfficialMatchScore[] = [];
    const headerData = await fetchEspnJson(`/apis/v2/scoreboard/header?sport=soccer&dates=${formattedDate}`, 7500);
    const headerLeagues: any[] = headerData?.sports?.[0]?.leagues || [];

    if (headerLeagues.length > 0) {
      for (const lg of headerLeagues) {
        const slug = String(lg?.slug || '');
        const cfg = supportedByCode.get(slug);
        if (!cfg) continue;

        const compName = lg.name || cfg.name;
        for (const ev of lg.events || []) {
          const comps: any[] = Array.isArray(ev?.competitors) ? ev.competitors : [];
          const homeComp = comps.find((c: any) => c.homeAway === 'home') || comps[0];
          const awayComp = comps.find((c: any) => c.homeAway === 'away') || comps[1];
          if (!homeComp || !awayComp) continue;

          const homeTeam = homeComp.displayName || homeComp.name || '';
          const awayTeam = awayComp.displayName || awayComp.name || '';
          const homeScore = parseInt(String(homeComp.score || '0'), 10);
          const awayScore = parseInt(String(awayComp.score || '0'), 10);
          const statusType = ev.fullStatus?.type || ev.status?.type;
          const isCompleted =
            statusType?.completed === true ||
            statusType?.name === 'STATUS_FULL_TIME' ||
            ev.status === 'post';
          const statusText = statusType?.description || statusType?.shortDetail || 'FT';

          if (homeTeam && awayTeam) {
            allScores.push({
              id: ev.id || `${homeTeam}_${awayTeam}`,
              homeTeam,
              awayTeam,
              homeScore: isNaN(homeScore) ? 0 : homeScore,
              awayScore: isNaN(awayScore) ? 0 : awayScore,
              completed: isCompleted,
              statusText,
              competition: compName
            });
          }
        }
      }
      return allScores;
    }

    // Fallback batched per-league fetch if unified header failed
    const CHUNK = 6;
    for (let i = 0; i < SUPPORTED_LEAGUES.length; i += CHUNK) {
      const batch = SUPPORTED_LEAGUES.slice(i, i + CHUNK);
      const batchResults = await Promise.all(
        batch.map(async (league) => {
          const data = await fetchEspnJson(
            `/apis/site/v2/sports/soccer/${league.code}/scoreboard?dates=${formattedDate}`,
            6000
          );
          if (!data) return [];
          const compName = data.leagues?.[0]?.name || league.name;
          const results: OfficialMatchScore[] = [];
          for (const ev of data.events || []) {
            const comps = ev.competitions?.[0]?.competitors || [];
            const homeComp = comps.find((c: any) => c.homeAway === 'home') || comps[0];
            const awayComp = comps.find((c: any) => c.homeAway === 'away') || comps[1];
            if (!homeComp || !awayComp) continue;
            const homeTeam = homeComp.team?.displayName || homeComp.team?.name || '';
            const awayTeam = awayComp.team?.displayName || awayComp.team?.name || '';
            const homeScore = parseInt(homeComp.score || '0', 10);
            const awayScore = parseInt(awayComp.score || '0', 10);
            const statusType = ev.status?.type;
            const isCompleted = statusType?.completed === true || statusType?.name === 'STATUS_FULL_TIME';
            const statusText = statusType?.description || statusType?.shortDetail || 'FT';
            if (homeTeam && awayTeam) {
              results.push({
                id: ev.id || `${homeTeam}_${awayTeam}`,
                homeTeam,
                awayTeam,
                homeScore: isNaN(homeScore) ? 0 : homeScore,
                awayScore: isNaN(awayScore) ? 0 : awayScore,
                completed: isCompleted,
                statusText,
                competition: compName
              });
            }
          }
          return results;
        })
      );
      for (const list of batchResults) allScores.push(...list);
    }
    return allScores;
  }
}
