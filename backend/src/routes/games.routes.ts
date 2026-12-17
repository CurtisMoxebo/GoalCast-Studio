import { Router, Request, Response } from 'express';
import { getAIService } from '../services/ai/aiFactory';
import { MatchAnalyticsService } from '../services/analytics/matchAnalyticsService';
import { SUPPORTED_LEAGUES } from '../services/fixtures/realFixturesService';
import { customTeamLogoStore } from '../services/media/customTeamLogoStore';

const router = Router();

/**
 * Returns today's date string (YYYY-MM-DD) in the requested timezone.
 */
function getTodayInTimezone(timezone: string): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    return formatter.format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

/**
 * Validate that the requested date is today or in the future (rejects strictly past dates).
 */
function isValidUpcomingDate(dateStr: string, timezone: string): boolean {
  const todayStr = getTodayInTimezone(timezone);
  return dateStr >= todayStr;
}

/**
 * Formats a Date into YYYY-MM-DD in the given IANA timezone.
 */
function formatDateInTimezone(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch {
    return date.toISOString().split('T')[0];
  }
}

function shiftYmdString(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().split('T')[0];
}

async function fetchEspnScoreboardHeader(yyyymmdd: string, timeoutMs = 8000): Promise<any | null> {
  const hosts = ['https://site.web.api.espn.com', 'https://site.api.espn.com'];
  for (const host of hosts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `${host}/apis/v2/scoreboard/header?sport=soccer&dates=${yyyymmdd}&limit=500&_=${Date.now()}`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'GoalCastStudio/1.0',
          'Cache-Control': 'no-cache'
        },
        signal: controller.signal
      });
      clearTimeout(timer);
      if (resp.ok) {
        const text = await resp.text();
        if (text.trim().startsWith('{')) {
          return JSON.parse(text);
        }
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * GET /api/games/live-day?date=YYYY-MM-DD&timezone=America/New_York
 * Returns ALL football games for the requested date in the user's timezone
 * (upcoming, live, and finished), including team logos, live/final scores,
 * and match clock/status for the Live TV Football tab.
 */
router.get('/live-day', async (req: Request, res: Response): Promise<void> => {
  try {
    const timezone = (req.query.timezone as string) || 'UTC';
    const targetDate = ((req.query.date as string) || '').trim() || getTodayInTimezone(timezone);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      return;
    }

    // ESPN buckets dates by US Eastern time; querying targetDate plus adjacent days in parallel
    // guarantees zero missing late-night or early-morning fixtures in any global timezone.
    const datesToQuery = [
      targetDate.replace(/-/g, ''),
      shiftYmdString(targetDate, -1).replace(/-/g, ''),
      shiftYmdString(targetDate, 1).replace(/-/g, '')
    ];

    const payloads = await Promise.all(datesToQuery.map((d) => fetchEspnScoreboardHeader(d)));
    const validPayloads = payloads.filter(Boolean);
    if (validPayloads.length === 0) {
      throw new Error('Could not load fixtures from ESPN');
    }

    const leaguePriority = new Map<string, number>();
    SUPPORTED_LEAGUES.forEach((l) => leaguePriority.set(l.code, l.priority));

    type LiveDayGameItem = {
      id: string;
      homeTeam: string;
      awayTeam: string;
      homeTeamLogo: string;
      awayTeamLogo: string;
      competition: string;
      competitionLogo: string;
      kickoffTime: string;
      status: 'SCHEDULED' | 'LIVE' | 'FINISHED';
      statusDetail: string;
      homeScore: number | null;
      awayScore: number | null;
      espnEventId?: string;
      espnLeagueCode?: string;
      _priority: number;
    };

    const games: LiveDayGameItem[] = [];
    const seen = new Set<string>();

    const parseScore = (val: any): number | null => {
      if (val === undefined || val === null || val === '') return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    };

    for (const payload of validPayloads) {
      const sports = Array.isArray(payload.sports) ? payload.sports : [];
      for (const sport of sports) {
        const leagues = Array.isArray(sport.leagues) ? sport.leagues : [];
        for (const league of leagues) {
          const competition = String(league.name || league.shortName || 'Football');
          const espnLeagueCode = String(league.slug || league.abbreviation || '');
          const competitionLogo = league.id
            ? `https://a.espncdn.com/i/leaguelogos/soccer/500/${league.id}.png`
            : '';
          const priority = leaguePriority.get(espnLeagueCode) ?? 50;
          const events = Array.isArray(league.events) ? league.events : [];

          for (const ev of events) {
            const id = String(ev.id || '');
            if (!id || seen.has(id)) continue;

            const kickoffIso = String(ev.date || '');
            if (kickoffIso) {
              const kickoffDt = new Date(kickoffIso);
              if (!isNaN(kickoffDt.getTime())) {
                const localYmd = formatDateInTimezone(kickoffDt, timezone);
                if (localYmd !== targetDate) continue;
              }
            }

            const competitors = Array.isArray(ev.competitors) ? ev.competitors : [];
            const home = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
            const away = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
            if (!home || !away) continue;

            const homeTeam = String(home.displayName || home.name || '').trim();
            const awayTeam = String(away.displayName || away.name || '').trim();
            if (!homeTeam || !awayTeam) continue;

            const rawState = String(
              ev.fullStatus?.type?.state || ev.status || 'pre'
            ).toLowerCase();
            const completed = Boolean(ev.fullStatus?.type?.completed);
            const status: 'SCHEDULED' | 'LIVE' | 'FINISHED' =
              rawState === 'in'
                ? 'LIVE'
                : rawState === 'post' || completed
                  ? 'FINISHED'
                  : 'SCHEDULED';

            const statusDetail = String(
              ev.fullStatus?.type?.shortDetail ||
                ev.fullStatus?.displayClock ||
                ev.summary ||
                (status === 'LIVE' ? 'LIVE' : status === 'FINISHED' ? 'FT' : '')
            ).trim();

            const customHomeLogo = customTeamLogoStore.getLogo(homeTeam);
            const customAwayLogo = customTeamLogoStore.getLogo(awayTeam);
            const espnHomeFallback = home.id
              ? `https://a.espncdn.com/i/teamlogos/soccer/500/${home.id}.png`
              : '';
            const espnAwayFallback = away.id
              ? `https://a.espncdn.com/i/teamlogos/soccer/500/${away.id}.png`
              : '';

            seen.add(id);
            games.push({
              id: `espn_${id}`,
              homeTeam,
              awayTeam,
              homeTeamLogo: customHomeLogo || String(home.logo || espnHomeFallback),
              awayTeamLogo: customAwayLogo || String(away.logo || espnAwayFallback),
              competition,
              competitionLogo,
              kickoffTime: kickoffIso || `${targetDate}T12:00:00Z`,
              status,
              statusDetail,
              homeScore: status === 'SCHEDULED' ? null : parseScore(home.score),
              awayScore: status === 'SCHEDULED' ? null : parseScore(away.score),
              espnEventId: id,
              espnLeagueCode,
              _priority: priority
            });
          }
        }
      }
    }

    // Sort: LIVE first, then major leagues by priority, then kickoff time
    const orderRank = { LIVE: 0, SCHEDULED: 1, FINISHED: 2 };
    games.sort((a, b) => {
      if (orderRank[a.status] !== orderRank[b.status]) {
        return orderRank[a.status] - orderRank[b.status];
      }
      if (a._priority !== b._priority) {
        return a._priority - b._priority;
      }
      return new Date(a.kickoffTime).getTime() - new Date(b.kickoffTime).getTime();
    });

    const cleanGames = games.map(({ _priority, ...rest }) => rest);

    res.json({
      success: true,
      targetDate,
      timezone,
      count: cleanGames.length,
      games: cleanGames
    });
  } catch (error: any) {
    console.error('[GamesRoute] Error fetching live-day games:', error);
    res.status(500).json({
      error: 'Failed to fetch games for the requested date.',
      details: error?.message || 'Internal error'
    });
  }
});

/**
 * GET /api/games?date=YYYY-MM-DD&timezone=America/New_York
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const timezone = (req.query.timezone as string) || 'UTC';
    let targetDate = req.query.date as string;

    // Default to tomorrow if not specified
    if (!targetDate) {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      targetDate = tomorrow.toISOString().split('T')[0];
    }

    if (!isValidUpcomingDate(targetDate, timezone)) {
      res.status(400).json({
        error: 'Invalid date. You can only load matches happening today or in the future.'
      });
      return;
    }

    const todayStr = getTodayInTimezone(timezone);
    const isToday = targetDate === todayStr;

    console.log(`[GamesRoute] 📅 Querying fixtures for targetDate="${targetDate}", timezone="${timezone}" (isToday=${isToday})`);

    const ai = getAIService();
    console.log(`[GamesRoute] 🤖 Using AI Service provider: "${ai.providerName}"`);
    const fetchedGames = await ai.fetchUpcomingGames(targetDate, timezone);

    // For today's date, strictly return only games that have NOT started yet
    const nowMs = Date.now();
    const filteredGames = isToday
      ? fetchedGames.filter((g) => {
          const kickoffMs = new Date(g.kickoffTime).getTime();
          return !isNaN(kickoffMs) && kickoffMs > nowMs;
        })
      : fetchedGames;

    const games = filteredGames.map((g) => {
      const customHome = customTeamLogoStore.getLogo(g.homeTeam);
      const customAway = customTeamLogoStore.getLogo(g.awayTeam);
      if (!customHome && !customAway) return g;
      return {
        ...g,
        homeTeamLogo: customHome || g.homeTeamLogo,
        awayTeamLogo: customAway || g.awayTeamLogo
      };
    });

    console.log(`[GamesRoute] ✅ Found ${games.length} matches for ${targetDate}`);
    if (games.length > 0) {
      games.forEach((g, i) => {
        console.log(`  ${i + 1}. [${g.competition}] ${g.homeTeam} vs ${g.awayTeam} (Kickoff: ${g.kickoffTime})`);
      });
    }

    res.json({
      success: true,
      targetDate,
      timezone,
      count: games.length,
      games
    });
  } catch (error: any) {
    console.error('[GamesRoute] Error fetching games:', error);
    res.status(500).json({
      error: 'Failed to fetch games for the requested date.',
      details: error?.message || 'Internal error'
    });
  }
});

/**
 * POST /api/games/analytics
 * Computes last-10-game Dixon-Coles probabilities, live ESPN odds, EV/value,
 * recent match results, and team stats comparison for a single fixture.
 */
router.post('/analytics', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      gameId,
      homeTeam,
      awayTeam,
      competition,
      kickoffTime,
      espnEventId,
      espnLeagueCode,
      homeTeamId,
      awayTeamId
    } = req.body || {};

    if (!homeTeam || !awayTeam) {
      res.status(400).json({ error: 'homeTeam and awayTeam are required.' });
      return;
    }

    const analytics = await MatchAnalyticsService.getMatchAnalytics({
      gameId: String(gameId || `${homeTeam}_${awayTeam}`),
      homeTeam: String(homeTeam),
      awayTeam: String(awayTeam),
      competition: competition ? String(competition) : undefined,
      kickoffTime: kickoffTime ? String(kickoffTime) : undefined,
      espnEventId: espnEventId ? String(espnEventId) : undefined,
      espnLeagueCode: espnLeagueCode ? String(espnLeagueCode) : undefined,
      homeTeamId: homeTeamId ? String(homeTeamId) : undefined,
      awayTeamId: awayTeamId ? String(awayTeamId) : undefined
    });

    res.json({ success: true, analytics });
  } catch (error: any) {
    console.error('[GamesRoute] Error computing match analytics:', error);
    res.status(500).json({
      error: 'Failed to compute match statistics and probabilities.',
      details: error?.message || 'Internal error'
    });
  }
});

/**
 * POST /api/games/best-value-picks
 * Runs the Dixon-Coles + ESPN odds value model for each selected match and
 * returns the top betting value prediction + statistical reasoning per game.
 */
router.post('/best-value-picks', async (req: Request, res: Response): Promise<void> => {
  try {
    const { games } = req.body || {};
    if (!Array.isArray(games) || games.length === 0) {
      res.status(400).json({ error: 'Please provide at least 1 game.' });
      return;
    }

    const capped = games.slice(0, 10);
    const results = await Promise.all(
      capped.map(async (g: any) => {
        const analytics = await MatchAnalyticsService.getMatchAnalytics({
          gameId: String(g.id || g.gameId || `${g.homeTeam}_${g.awayTeam}`),
          homeTeam: String(g.homeTeam),
          awayTeam: String(g.awayTeam),
          competition: g.competition ? String(g.competition) : undefined,
          espnEventId: g.espnEventId ? String(g.espnEventId) : undefined,
          espnLeagueCode: g.espnLeagueCode ? String(g.espnLeagueCode) : undefined,
          homeTeamId: g.homeTeamId ? String(g.homeTeamId) : undefined,
          awayTeamId: g.awayTeamId ? String(g.awayTeamId) : undefined
        });

        const best = analytics.bestValuePick;
        return {
          gameId: analytics.gameId,
          homeTeam: analytics.homeTeam,
          awayTeam: analytics.awayTeam,
          predictions: best
            ? [
                {
                  code: best.code,
                  label: best.label,
                  category: best.category,
                  spokenText: best.spokenText,
                  probability: best.probability,
                  decimalOdds: best.decimalOdds,
                  expectedValue: best.expectedValue
                }
              ]
            : [],
          reason: analytics.bestValueReason
        };
      })
    );

    res.json({ success: true, predictions: results });
  } catch (error: any) {
    console.error('[GamesRoute] Error generating best-value picks:', error);
    res.status(500).json({
      error: 'Failed to compute best value predictions.',
      details: error?.message || 'Internal error'
    });
  }
});

export default router;
