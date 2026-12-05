import { Router, Request, Response } from 'express';
import { getAIService } from '../services/ai/aiFactory';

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

export default router;
