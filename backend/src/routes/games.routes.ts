import { Router, Request, Response } from 'express';
import { getAIService } from '../services/ai/aiFactory';
import { MatchAnalyticsService } from '../services/analytics/matchAnalyticsService';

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
    const games = isToday
      ? fetchedGames.filter((g) => {
          const kickoffMs = new Date(g.kickoffTime).getTime();
          return !isNaN(kickoffMs) && kickoffMs > nowMs;
        })
      : fetchedGames;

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
