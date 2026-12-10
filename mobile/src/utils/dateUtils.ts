/**
 * Get device user timezone
 */
export function getUserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Get today's date string in YYYY-MM-DD format
 */
export function getTodayDateString(): string {
  return formatDateToISO(new Date());
}

/**
 * Get tomorrow's date string in YYYY-MM-DD format
 */
export function getTomorrowDateString(): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return formatDateToISO(tomorrow);
}

/**
 * Format Date to YYYY-MM-DD
 */
export function formatDateToISO(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Validate that a date is strictly tomorrow or in the future
 */
export function isAllowedFutureDate(dateStr: string): boolean {
  const tomorrow = getTomorrowDateString();
  return dateStr >= tomorrow;
}

/**
 * Format date for social description and header banners
 * E.g. "Thursday 20th November 2026"
 */
export function formatOrdinalDate(dateStr: string): string {
  try {
    const d = new Date(dateStr + 'T00:00:00');
    const day = d.getDate();
    const weekday = d.toLocaleDateString('en-US', { weekday: 'long' });
    const month = d.toLocaleDateString('en-US', { month: 'long' });
    const year = d.getFullYear();

    const ordinal = getDayOrdinal(day);
    return `${weekday} ${day}${ordinal} ${month} ${year}`;
  } catch {
    return dateStr;
  }
}

function getDayOrdinal(day: number): string {
  if (day > 3 && day < 21) return 'th';
  switch (day % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

/**
 * Format kickoff time in user timezone (24h)
 */
export function formatKickoffTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '--:--';
  }
}

/**
 * Format match date as MM/DD/YY matching score card layout (e.g. "11/21/26")
 */
export function formatMatchDate(isoString: string): string {
  try {
    const d = new Date(isoString);
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const y = String(d.getFullYear()).slice(-2);
    return `${m}/${day}/${y}`;
  } catch {
    return '';
  }
}

/**
 * Format match time as 12-hour h:mm A (e.g. "2:00 PM")
 */
export function formatMatchTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
  } catch {
    return '--:--';
  }
}

/**
 * Format date for top date navigation selector.
 * Returns "Today" for today, "Tomorrow" for tomorrow, else formatted date like "Sat Nov 21".
 */
export function formatNavDisplayDate(dateStr: string): string {
  const today = getTodayDateString();
  if (dateStr === today) {
    return 'Today';
  }
  const tomorrow = getTomorrowDateString();
  if (dateStr === tomorrow) {
    return 'Tomorrow';
  }
  try {
    const d = new Date(dateStr + 'T00:00:00');
    const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
    const month = d.toLocaleDateString('en-US', { month: 'short' });
    const day = d.getDate();
    return `${weekday} ${month} ${day}`;
  } catch {
    return dateStr;
  }
}

/**
 * Returns the next day date string (YYYY-MM-DD)
 */
export function getNextDayString(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  return formatDateToISO(d);
}

/**
 * Returns the previous day date string (YYYY-MM-DD)
 */
export function getPreviousDayString(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() - 1);
  return formatDateToISO(d);
}

/**
 * Check if user is allowed to navigate backward.
 * Allows going back to today (to load today's not-yet-started games),
 * while strictly blocking past days before today.
 */
export function canGoBackDate(dateStr: string): boolean {
  const today = getTodayDateString();
  return dateStr > today;
}

/**
 * Generate upcoming selectable dates starting from tomorrow up to 7 days ahead
 */
export function getSelectableFutureDates(numDays = 7): { dateStr: string; label: string }[] {
  const dates: { dateStr: string; label: string }[] = [];
  const base = new Date();

  for (let i = 1; i <= numDays; i++) {
    const d = new Date();
    d.setDate(base.getDate() + i);
    const dateStr = formatDateToISO(d);
    const weekday = i === 1 ? 'Tomorrow' : d.toLocaleDateString('en-US', { weekday: 'short' });
    const monthDay = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    dates.push({
      dateStr,
      label: `${weekday}, ${monthDay}`
    });
  }

  return dates;
}

/**
 * Format creation date and time for History items
 * E.g. "Nov 20, 2026 • 2:45 PM"
 */
export function formatCreationDateTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;
    const datePart = d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
    const timePart = d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
    return `${datePart} • ${timePart}`;
  } catch {
    return isoString;
  }
}

/**
 * Builds the default social description for a recap video:
 * "Recap for the football predictions for {date} ⚽🔥\n#football #soccer #predictions {#midweek|#weekend} #fyp"
 * Uses #midweek for Monday–Thursday and #weekend for Friday–Sunday.
 */
export function buildRecapDefaultDescription(dateStr: string): string {
  const cleanDate = (dateStr || '').slice(0, 10);
  const formattedDate = formatOrdinalDate(cleanDate);
  let dayTag = '#weekend';
  const match = cleanDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const dayOfWeek = d.getDay(); // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
    dayTag = dayOfWeek >= 1 && dayOfWeek <= 4 ? '#midweek' : '#weekend';
  }
  return `Recap for the football predictions for ${formattedDate} ⚽🔥\n#football #soccer #predictions ${dayTag} #fyp`;
}

/**
 * Builds the default social description for a correct score prediction video.
 */
export function buildCorrectScoreDefaultDescription(dateStr: string): string {
  const cleanDate = (dateStr || '').slice(0, 10);
  const formattedDate = formatOrdinalDate(cleanDate);
  return `Exact score predictions for ${formattedDate} 🎯⚽🔥\n#football #soccer #correctscore #predictions #fyp`;
}

function toTeamHashtag(teamName: string): string {
  const cleaned = String(teamName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '');
  return cleaned ? `#${cleaned}` : '';
}

/**
 * Builds the default social description for a single-match simulation video.
 */
export function buildSimulationDefaultDescription(
  homeTeam: string,
  awayTeam: string,
  competition?: string
): string {
  const leagueTag = competition ? ` (${competition})` : '';
  const teamTags = [toTeamHashtag(homeTeam), toTeamHashtag(awayTeam)].filter(Boolean).join(' ');
  const hashtags = ['#football', '#soccer', teamTags, '#fyp'].filter(Boolean).join(' ');
  return `${homeTeam} vs ${awayTeam}${leagueTag} • Match Simulation ⚽⚡\nWho wins this clash? Comment below!\n${hashtags}`;
}
