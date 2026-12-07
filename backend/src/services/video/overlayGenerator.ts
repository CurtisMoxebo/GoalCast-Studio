import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { teamLogoService } from './teamLogoService';
import {
  evaluateGameStatusFromScore,
  evaluateGroupStatusFromScores
} from '../predictions/scoreEvaluator';

export interface OverlayGameData {
  homeTeam: string;
  awayTeam: string;
  competition: string;
  kickoffTime: string;
  homeTeamLogo?: string;
  awayTeamLogo?: string;
  competitionLogo?: string;
  selections?: { code: string; label: string; spokenText: string }[];
  reason?: string;
}

export class OverlayGenerator {
  /**
   * Escape XML/SVG special characters safely converting any input to string
   */
  private escapeXml(unsafe: any): string {
    const str = unsafe instanceof Date ? unsafe.toISOString() : String(unsafe ?? '');
    return str.replace(/[<>&'"]/g, (c) => {
      switch (c) {
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '&': return '&amp;';
        case '\'': return '&apos;';
        case '"': return '&quot;';
        default: return c;
      }
    });
  }

  /**
   * Format date string or Date object to DD/MM/YYYY (e.g. 19/11/2026)
   */
  private formatSlashDate(dateInput: any): string {
    try {
      if (!dateInput) return 'Matchday';
      const d = dateInput instanceof Date
        ? dateInput
        : new Date(String(dateInput).includes('T') ? String(dateInput) : `${dateInput}T00:00:00`);
      if (isNaN(d.getTime())) return String(dateInput);
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      return `${day}/${month}/${year}`;
    } catch {
      return String(dateInput ?? 'Matchday');
    }
  }

  /**
   * Format date display for match card: "Tomorrow" if match is tomorrow, else "DD/MM/YYYY" in UTC+1
   */
  private formatGameDateDisplay(kickoffTime: string): string {
    try {
      const matchDate = new Date(kickoffTime);
      if (isNaN(matchDate.getTime())) return 'Tomorrow';
      const utcPlusOne = new Date(matchDate.getTime() + 60 * 60 * 1000);
      const now = new Date();
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

      const isTomorrow =
        utcPlusOne.getUTCFullYear() === tomorrow.getFullYear() &&
        utcPlusOne.getUTCMonth() === tomorrow.getMonth() &&
        utcPlusOne.getUTCDate() === tomorrow.getDate();

      if (isTomorrow) {
        return 'Tomorrow';
      }

      const day = String(utcPlusOne.getUTCDate()).padStart(2, '0');
      const month = String(utcPlusOne.getUTCMonth() + 1).padStart(2, '0');
      const year = utcPlusOne.getUTCFullYear();
      return `${day}/${month}/${year}`;
    } catch {
      return 'Tomorrow';
    }
  }

  /**
   * Format kickoff time to 12-hour am/pm in UTC+1 (GMT+1) timezone (e.g. "2:00pm", "10:30am")
   * without a leading 0 on the hour.
   */
  public formatKickoffTimeUtcPlusOne(kickoffTime: string): string {
    try {
      const matchDate = new Date(kickoffTime);
      if (isNaN(matchDate.getTime())) return '3:00pm';
      // Shift UTC timestamp by +1 hour (3600000 ms) for UTC+1 (GMT+1)
      const utcPlusOne = new Date(matchDate.getTime() + 60 * 60 * 1000);
      const hours24 = utcPlusOne.getUTCHours();
      const mins = utcPlusOne.getUTCMinutes();
      const ampm = hours24 >= 12 ? 'pm' : 'am';
      const hours12 = hours24 % 12 || 12;
      const minsStr = String(mins).padStart(2, '0');
      return `${hours12}:${minsStr}${ampm}`;
    } catch {
      return '3:00pm';
    }
  }

  /**
   * Format kickoff time to 12-hour am/pm in UTC+1 (e.g. "2:00pm", "10:30am")
   */
  private formatKickoffTimeAmPm(kickoffTime: string): string {
    return this.formatKickoffTimeUtcPlusOne(kickoffTime);
  }

  /**
   * Format a betting prediction into its short version (e.g. BTTS, 1X, Over 2.5, 1)
   */
  public formatShortPrediction(code?: string, label?: string): string {
    const rawCode = (code || '').toUpperCase().trim();
    const rawLabel = (label || '').trim();

    // 1. Direct short codes
    if (rawCode === 'BTTS_YES') return 'BTTS';
    if (rawCode === 'BTTS_NO') return 'BTTS NO';
    if (['1', '2', 'X', '1X', 'X2', '12'].includes(rawCode)) return rawCode;
    if (rawCode === '1_DNB' || rawCode === '1 DNB') return '1 DNB';
    if (rawCode === '2_DNB' || rawCode === '2 DNB') return '2 DNB';

    // 1b. Exact / Correct Score (e.g. CS_2_1 -> CS 2-1)
    const csMatch = rawCode.match(/^(?:CS|CORRECT_SCORE)_(\d+)_(\d+)$/);
    if (csMatch) return `CS ${csMatch[1]}-${csMatch[2]}`;

    // 2. Team Over / Under goals (supports both dot and underscore: HOME_OVER_0.5_GOALS & HOME_OVER_0_5_GOALS)
    const homeOver = rawCode.match(/^HOME_OVER_([0-9]+)[._]([0-9]+)_GOALS$/);
    if (homeOver) return `Home Over ${homeOver[1]}.${homeOver[2]}`;
    const homeUnder = rawCode.match(/^HOME_UNDER_([0-9]+)[._]([0-9]+)_GOALS$/);
    if (homeUnder) return `Home Under ${homeUnder[1]}.${homeUnder[2]}`;
    const awayOver = rawCode.match(/^AWAY_OVER_([0-9]+)[._]([0-9]+)_GOALS$/);
    if (awayOver) return `Away Over ${awayOver[1]}.${awayOver[2]}`;
    const awayUnder = rawCode.match(/^AWAY_UNDER_([0-9]+)[._]([0-9]+)_GOALS$/);
    if (awayUnder) return `Away Under ${awayUnder[1]}.${awayUnder[2]}`;

    // 3. Total Match Over / Under goals (supports both dot and underscore)
    const overMatch = rawCode.match(/^OVER_([0-9]+)[._]([0-9]+)_GOALS$/);
    if (overMatch) return `Over ${overMatch[1]}.${overMatch[2]}`;
    const underMatch = rawCode.match(/^UNDER_([0-9]+)[._]([0-9]+)_GOALS$/);
    if (underMatch) return `Under ${underMatch[1]}.${underMatch[2]}`;

    // 4. Corners (Team & Match, supports both dot and underscore)
    const homeCornerOver = rawCode.match(/^HOME_OVER_([0-9]+)[._]([0-9]+)_CORNERS$/);
    if (homeCornerOver) return `Home Corners > ${homeCornerOver[1]}.${homeCornerOver[2]}`;
    const homeCornerUnder = rawCode.match(/^HOME_UNDER_([0-9]+)[._]([0-9]+)_CORNERS$/);
    if (homeCornerUnder) return `Home Corners < ${homeCornerUnder[1]}.${homeCornerUnder[2]}`;
    const awayCornerOver = rawCode.match(/^AWAY_OVER_([0-9]+)[._]([0-9]+)_CORNERS$/);
    if (awayCornerOver) return `Away Corners > ${awayCornerOver[1]}.${awayCornerOver[2]}`;
    const awayCornerUnder = rawCode.match(/^AWAY_UNDER_([0-9]+)[._]([0-9]+)_CORNERS$/);
    if (awayCornerUnder) return `Away Corners < ${awayCornerUnder[1]}.${awayCornerUnder[2]}`;
    const cornerOver = rawCode.match(/^(?:CORNERS_OVER_([0-9]+)[._]([0-9]+)|OVER_([0-9]+)[._]([0-9]+)_CORNERS)$/);
    if (cornerOver) {
      const a = cornerOver[1] || cornerOver[3];
      const b = cornerOver[2] || cornerOver[4];
      return `Corners > ${a}.${b}`;
    }
    const cornerUnder = rawCode.match(/^(?:CORNERS_UNDER_([0-9]+)[._]([0-9]+)|UNDER_([0-9]+)[._]([0-9]+)_CORNERS)$/);
    if (cornerUnder) {
      const a = cornerUnder[1] || cornerUnder[3];
      const b = cornerUnder[2] || cornerUnder[4];
      return `Corners < ${a}.${b}`;
    }

    // 5. Fallback from label (preserving Home / Away prefix when present)
    if (/both teams to score/i.test(rawLabel)) {
      return /no/i.test(rawLabel) ? 'BTTS NO' : 'BTTS';
    }
    const labelCodeMatch = rawLabel.match(/\((1X|X2|12|1 DNB|2 DNB|1|2|X)\)/i);
    if (labelCodeMatch) return labelCodeMatch[1].toUpperCase();

    const teamPrefix = /\bhome\b/i.test(rawLabel)
      ? 'Home '
      : /\baway\b/i.test(rawLabel)
        ? 'Away '
        : '';

    const labelOverMatch = rawLabel.match(/Over\s+([0-9]+\.?[0-9]*)/i);
    if (labelOverMatch) return `${teamPrefix}Over ${labelOverMatch[1]}`;
    const labelUnderMatch = rawLabel.match(/Under\s+([0-9]+\.?[0-9]*)/i);
    if (labelUnderMatch) return `${teamPrefix}Under ${labelUnderMatch[1]}`;

    if (/to win/i.test(rawLabel)) {
      if (/home|1\b/i.test(rawLabel)) return '1';
      if (/away|2\b/i.test(rawLabel)) return '2';
    }

    return rawCode || rawLabel || 'WON';
  }

  /**
   * Generate Introduction Table SVG / PNG (1080x1920 vertical canvas)
   * Requirements:
   * - White background with black text
   * - Real team logos displayed (enlarged & authentic)
   * - Away team is directly UNDER the home team in each game row
   * - No spaces between games; crisp divider lines separate each game
   * - Table height matches content exactly (no extra space at bottom)
   * - Table and title vertically centered on canvas
   * - Home and Away team names have same size, font, and color (extra enlarged for maximum readability)
   * - Title above table with white highlight and black text: "⚽Best football predictions for {DD/MM/YYYY}⚽" on one line (enlarged)
   */
  async generateTableOverlay(
    games: OverlayGameData[],
    rawDate: string,
    outputPath: string
  ): Promise<string> {
    const slashDate = this.formatSlashDate(rawDate);
    const totalGames = Math.min(games.length, 10);
    const displayGames = games.slice(0, totalGames);

    // Dynamic row heights, logo sizes, and font sizes based on match count (extra enlarged team names & logos)
    let rowHeight = 250;
    let logoSize = 108;
    let nameFontSize = 56;

    if (totalGames >= 9) {
      rowHeight = 142;
      logoSize = 64;
      nameFontSize = 32;
    } else if (totalGames >= 7) {
      rowHeight = 168;
      logoSize = 76;
      nameFontSize = 38;
    } else if (totalGames >= 5) {
      rowHeight = 200;
      logoSize = 90;
      nameFontSize = 46;
    }

    const tableWidth = 1000;
    const tableX = Math.round((1080 - tableWidth) / 2); // 40
    const titleHeight = 88;
    const titleFontSize = 38;
    const gapBetweenTitleAndTable = 24;

    // Fetch real team logos concurrently
    const [homeLogos, awayLogos] = await Promise.all([
      Promise.all(
        displayGames.map((g) => teamLogoService.getLogoDataUri(g.homeTeam, g.homeTeamLogo, logoSize))
      ),
      Promise.all(
        displayGames.map((g) => teamLogoService.getLogoDataUri(g.awayTeam, g.awayTeamLogo, logoSize))
      )
    ]);

    // Total table height matches content exactly (no space between games)
    const totalTableHeight = displayGames.length * rowHeight;
    const combinedHeight = titleHeight + gapBetweenTitleAndTable + totalTableHeight;
    const startY = Math.round((1920 - combinedHeight) / 2);

    const titleY = startY;
    const tableStartY = titleY + titleHeight + gapBetweenTitleAndTable;

    // Render game rows inside unified white table with dividers
    const rowsSvg = displayGames
      .map((game, i) => {
        const rowY = i * rowHeight;
        const home = this.escapeXml(game.homeTeam);
        const away = this.escapeXml(game.awayTeam);
        const comp = this.escapeXml(game.competition);
        const time = this.formatKickoffTimeUtcPlusOne(game.kickoffTime);

        // Team line offsets (home on top half, away on bottom half)
        const rowHalf = rowHeight / 2;
        const homeLogoY = rowY + Math.round((rowHalf - logoSize) / 2);
        const awayLogoY = rowY + Math.round(rowHalf + (rowHalf - logoSize) / 2);

        const homeTextBaselineY = Math.round(homeLogoY + logoSize / 2 + nameFontSize * 0.35);
        const awayTextBaselineY = Math.round(awayLogoY + logoSize / 2 + nameFontSize * 0.35);

        const logoX = 92;
        const nameX = logoX + logoSize + 22;
        const badgeHeight = rowHeight - 28;

        // Is this the last game row? If not, render a clear divider between games
        const isLastRow = i === displayGames.length - 1;
        const dividerSvg = !isLastRow
          ? `<line x1="20" y1="${rowY + rowHeight}" x2="${tableWidth - 20}" y2="${rowY + rowHeight}" stroke="#cbd5e1" stroke-width="2"/>`
          : '';

        return `
        <!-- Game Row ${i + 1} (No outer gap, separated by divider) -->
        <g>
          <!-- Match Index Circle on Left -->
          <circle cx="48" cy="${rowY + Math.round(rowHeight / 2)}" r="28" fill="#f1f5f9" fill-opacity="0.80" stroke="#cbd5e1" stroke-width="1.5"/>
          <text x="48" y="${rowY + Math.round(rowHeight / 2 + 8)}" fill="#0f172a" font-size="24" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">${i + 1}</text>

          <!-- Vertical Divider between index badge and teams -->
          <line x1="80" y1="${rowY + 12}" x2="80" y2="${rowY + rowHeight - 12}" stroke="#f1f5f9" stroke-width="2"/>

          <!-- HOME TEAM (Top Row - Real Logo & Extra Enlarged Name) -->
          <image href="${homeLogos[i]}" x="${logoX}" y="${homeLogoY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="${nameX}" y="${homeTextBaselineY}" fill="#0f172a" font-size="${nameFontSize}" font-weight="800" font-family="Arial, sans-serif" text-anchor="start">
            ${home}
          </text>

          <!-- Subtle Divider between Home & Away inside the row -->
          <line x1="${logoX}" y1="${rowY + Math.round(rowHalf)}" x2="${tableWidth - 205}" y2="${rowY + Math.round(rowHalf)}" stroke="#f1f5f9" stroke-width="1.5"/>

          <!-- AWAY TEAM (Bottom Row - DIRECTLY UNDER HOME TEAM) -->
          <image href="${awayLogos[i]}" x="${logoX}" y="${awayLogoY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <!-- Same size, font and color as home team -->
          <text x="${nameX}" y="${awayTextBaselineY}" fill="#0f172a" font-size="${nameFontSize}" font-weight="800" font-family="Arial, sans-serif" text-anchor="start">
            ${away}
          </text>

          <!-- Competition & Kickoff Time on Right (No white background rectangle, no clock icon) -->
          <g transform="translate(${tableWidth - 192}, ${rowY + Math.round((rowHeight - badgeHeight) / 2)})">
            <text x="88" y="${Math.round(badgeHeight * 0.44)}" fill="#64748b" font-size="${comp.length > 12 ? 20 : (comp.length > 8 ? 23 : 26)}" font-weight="bold" font-family="Arial, sans-serif" text-anchor="middle">
              ${comp}
            </text>
            <text x="88" y="${Math.round(badgeHeight * 0.82)}" fill="#0f172a" font-size="28" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
              ${time}
            </text>
          </g>

          <!-- Clear divider between games -->
          ${dividerSvg}
        </g>
      `;
      })
      .join('\n');

    const titleText = `⚽Best football analysis for ${slashDate}⚽`;

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id="cardShadow" x="-5%" y="-10%" width="110%" height="130%">
            <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000000" flood-opacity="0.55"/>
          </filter>
        </defs>

        <!-- 1. TITLE ABOVE THE GAME GROUP: White highlight background + Black text on one line (Enlarged) -->
        <g filter="url(#cardShadow)" transform="translate(${tableX}, ${titleY})">
          <!-- White Highlight Box -->
          <rect width="${tableWidth}" height="${titleHeight}" rx="24" fill="#ffffff" fill-opacity="0.80" stroke="#cbd5e1" stroke-width="2.5"/>
          <!-- Black Title Text -->
          <text x="${tableWidth / 2}" y="${Math.round(titleHeight / 2 + titleFontSize * 0.35)}" fill="#000000" font-size="${titleFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="0.5">
            ${this.escapeXml(titleText)}
          </text>
        </g>

        <!-- 2. GAME GROUP TABLE: Single continuous white container, NO spaces between games, crisp divider lines -->
        <g filter="url(#cardShadow)" transform="translate(${tableX}, ${tableStartY})">
          <!-- Unified White Table Background matching exact content height -->
          <rect width="${tableWidth}" height="${totalTableHeight}" rx="24" fill="#ffffff" fill-opacity="0.80" stroke="#cbd5e1" stroke-width="2.5"/>

          <!-- Match Rows & Dividers -->
          ${rowsSvg}
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Celebration Table SVG / PNG (when previous prediction won!)
   * Matches the regular table structure (white background, real team logos, away team under home team,
   * snug content height vertically centered, title with white highlight and black text),
   * but displays the winning prediction in green with a green check mark instead of competition/time.
   */
  async generateCelebrationTableOverlay(
    games: OverlayGameData[],
    outputPath: string
  ): Promise<string> {
    const totalGames = Math.min(games.length, 10);
    const displayGames = games.slice(0, totalGames);

    // Dynamic row heights, logo sizes, and font sizes matching regular table
    let rowHeight = 250;
    let logoSize = 108;
    let nameFontSize = 56;

    if (totalGames >= 9) {
      rowHeight = 142;
      logoSize = 64;
      nameFontSize = 32;
    } else if (totalGames >= 7) {
      rowHeight = 168;
      logoSize = 76;
      nameFontSize = 38;
    } else if (totalGames >= 5) {
      rowHeight = 200;
      logoSize = 90;
      nameFontSize = 46;
    }

    const tableWidth = 1000;
    const tableX = Math.round((1080 - tableWidth) / 2); // 40
    const titleHeight = 88;
    const titleFontSize = 38;
    const gapBetweenTitleAndTable = 24;

    // Fetch real team logos concurrently
    const [homeLogos, awayLogos] = await Promise.all([
      Promise.all(
        displayGames.map((g) => teamLogoService.getLogoDataUri(g.homeTeam, g.homeTeamLogo, logoSize))
      ),
      Promise.all(
        displayGames.map((g) => teamLogoService.getLogoDataUri(g.awayTeam, g.awayTeamLogo, logoSize))
      )
    ]);

    // Total table height matches content exactly (no space between games)
    const totalTableHeight = displayGames.length * rowHeight;
    const combinedHeight = titleHeight + gapBetweenTitleAndTable + totalTableHeight;
    const startY = Math.round((1920 - combinedHeight) / 2);

    const titleY = startY;
    const tableStartY = titleY + titleHeight + gapBetweenTitleAndTable;

    // Confetti visual splash particles in SVG
    const confettiColors = [
      '#f59e0b', '#ec4899', '#10b981', '#3b82f6', '#8b5cf6', 
      '#eab308', '#ef4444', '#06b6d4', '#22c55e', '#ffd700'
    ];
    const confettiElements: string[] = [];
    for (let c = 0; c < 90; c++) {
      const cx = Math.floor(Math.random() * 1040) + 20;
      const cy = Math.floor(Math.random() * 1800) + 60;
      const color = confettiColors[c % confettiColors.length];
      const shapeType = c % 4;
      const rot = Math.floor(Math.random() * 360);
      const size = Math.floor(Math.random() * 14) + 8;

      if (shapeType === 0) {
        // Streamer ribbon
        confettiElements.push(
          `<rect x="${cx - size}" y="${cy - Math.round(size / 4)}" width="${size * 2}" height="${Math.round(size * 0.6)}" rx="3" fill="${color}" transform="rotate(${rot} ${cx} ${cy})"/>`
        );
      } else if (shapeType === 1) {
        // Disc / circle
        confettiElements.push(
          `<circle cx="${cx}" cy="${cy}" r="${Math.round(size * 0.6)}" fill="${color}"/>`
        );
      } else if (shapeType === 2) {
        // Diamond / square
        confettiElements.push(
          `<rect x="${cx - Math.round(size / 2)}" y="${cy - Math.round(size / 2)}" width="${size}" height="${size}" rx="2" fill="${color}" transform="rotate(${rot} ${cx} ${cy})"/>`
        );
      } else {
        // Star sparkle
        confettiElements.push(
          `<polygon points="${cx},${cy-size} ${cx+Math.round(size*0.25)},${cy-Math.round(size*0.25)} ${cx+size},${cy} ${cx+Math.round(size*0.25)},${cy+Math.round(size*0.25)} ${cx},${cy+size} ${cx-Math.round(size*0.25)},${cy+Math.round(size*0.25)} ${cx-size},${cy} ${cx-Math.round(size*0.25)},${cy-Math.round(size*0.25)}" fill="${color}"/>`
        );
      }
    }

    // Render game rows inside unified white table with dividers
    const rowsSvg = displayGames
      .map((game, i) => {
        const rowY = i * rowHeight;
        const home = this.escapeXml(game.homeTeam);
        const away = this.escapeXml(game.awayTeam);
        const shortPred =
          game.selections && game.selections.length > 1
            ? `${this.formatShortPrediction(game.selections[0].code, game.selections[0].label)} & ${this.formatShortPrediction(game.selections[1].code, game.selections[1].label)}`
            : this.formatShortPrediction(game.selections?.[0]?.code, game.selections?.[0]?.label);

        // Team line offsets (home on top half, away on bottom half)
        const rowHalf = rowHeight / 2;
        const homeLogoY = rowY + Math.round((rowHalf - logoSize) / 2);
        const awayLogoY = rowY + Math.round(rowHalf + (rowHalf - logoSize) / 2);

        const homeTextBaselineY = Math.round(homeLogoY + logoSize / 2 + nameFontSize * 0.35);
        const awayTextBaselineY = Math.round(awayLogoY + logoSize / 2 + nameFontSize * 0.35);

        const logoX = 92;
        const nameX = logoX + logoSize + 22;
        const badgeHeight = rowHeight - 28;
        const badgeWidth = 268;

        // Check mark icon on the RIGHT of this section (enlarged)
        const checkRadius = Math.min(30, Math.round(badgeHeight * 0.22));
        const checkCx = badgeWidth - checkRadius - 16;
        const checkCy = Math.round(badgeHeight / 2);

        // Winning prediction text: black text with green highlight (slightly smaller for sleek fit)
        const highlightWidth = checkCx - checkRadius - 20;
        const highlightHeight = Math.min(74, Math.round(badgeHeight * 0.44));
        const highlightY = Math.round((badgeHeight - highlightHeight) / 2);

        let predFontSize = Math.min(34, Math.round(highlightHeight * 0.52));
        if (shortPred.length > 14) {
          predFontSize = Math.min(18, Math.round(highlightHeight * 0.30));
        } else if (shortPred.length > 7) {
          predFontSize = Math.min(22, Math.round(highlightHeight * 0.38));
        }
        else if (shortPred.length > 5) predFontSize = Math.min(26, Math.round(highlightHeight * 0.44));

        const badgeContent = `
          <!-- Green Highlight with Bold Black Text (Short Version) - No white background container -->
          <rect x="14" y="${highlightY}" width="${highlightWidth}" height="${highlightHeight}" rx="12" fill="#22c55e"/>
          <text x="${14 + highlightWidth / 2}" y="${Math.round(highlightY + highlightHeight / 2 + predFontSize * 0.35)}" fill="#000000" font-size="${predFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="0.5">
            ${this.escapeXml(shortPred)}
          </text>

          <!-- Green Check Mark Icon on the RIGHT of this section (Enlarged) -->
          <circle cx="${checkCx}" cy="${checkCy}" r="${checkRadius}" fill="#16a34a"/>
          <path d="M${checkCx - Math.round(checkRadius * 0.38)} ${checkCy} L${checkCx - Math.round(checkRadius * 0.10)} ${checkCy + Math.round(checkRadius * 0.30)} L${checkCx + Math.round(checkRadius * 0.38)} ${checkCy - Math.round(checkRadius * 0.30)}" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        `;

        // Is this the last game row? If not, render a clear divider between games
        const isLastRow = i === displayGames.length - 1;
        const dividerSvg = !isLastRow
          ? `<line x1="20" y1="${rowY + rowHeight}" x2="${tableWidth - 20}" y2="${rowY + rowHeight}" stroke="#cbd5e1" stroke-width="2"/>`
          : '';

        return `
        <!-- Game Row ${i + 1} (No outer gap, separated by divider) -->
        <g>
          <!-- Match Index Circle on Left -->
          <circle cx="48" cy="${rowY + Math.round(rowHeight / 2)}" r="28" fill="#f1f5f9" fill-opacity="0.80" stroke="#cbd5e1" stroke-width="1.5"/>
          <text x="48" y="${rowY + Math.round(rowHeight / 2 + 8)}" fill="#0f172a" font-size="24" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">${i + 1}</text>

          <!-- Vertical Divider between index badge and teams -->
          <line x1="80" y1="${rowY + 12}" x2="80" y2="${rowY + rowHeight - 12}" stroke="#f1f5f9" stroke-width="2"/>

          <!-- HOME TEAM (Top Row - Real Logo & Extra Enlarged Name) -->
          <image href="${homeLogos[i]}" x="${logoX}" y="${homeLogoY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="${nameX}" y="${homeTextBaselineY}" fill="#0f172a" font-size="${nameFontSize}" font-weight="800" font-family="Arial, sans-serif" text-anchor="start">
            ${home}
          </text>

          <!-- Subtle Divider between Home & Away inside the row -->
          <line x1="${logoX}" y1="${rowY + Math.round(rowHalf)}" x2="${tableWidth - (badgeWidth + 28)}" y2="${rowY + Math.round(rowHalf)}" stroke="#f1f5f9" stroke-width="1.5"/>

          <!-- AWAY TEAM (Bottom Row - DIRECTLY UNDER HOME TEAM) -->
          <image href="${awayLogos[i]}" x="${logoX}" y="${awayLogoY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <!-- Same size, font and color as home team -->
          <text x="${nameX}" y="${awayTextBaselineY}" fill="#0f172a" font-size="${nameFontSize}" font-weight="800" font-family="Arial, sans-serif" text-anchor="start">
            ${away}
          </text>

          <!-- Winning Prediction Section on Right (Black text with green highlight + check mark on right) -->
          <g transform="translate(${tableWidth - (badgeWidth + 18)}, ${rowY + Math.round((rowHeight - badgeHeight) / 2)})">
            ${badgeContent}
          </g>

          <!-- Clear divider between games -->
          ${dividerSvg}
        </g>
      `;
      })
      .join('\n');

    const titleText = '🎉Congratulations on the previous win🎉';

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id="celebCardShadow" x="-5%" y="-10%" width="110%" height="130%">
            <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000000" flood-opacity="0.55"/>
          </filter>
        </defs>

        <!-- 1. TITLE ABOVE THE WINNING GROUP: White highlight background + Black text on one line -->
        <g filter="url(#celebCardShadow)" transform="translate(${tableX}, ${titleY})">
          <!-- White Highlight Box -->
          <rect width="${tableWidth}" height="${titleHeight}" rx="24" fill="#ffffff" fill-opacity="0.80" stroke="#cbd5e1" stroke-width="2.5"/>
          <!-- Black Title Text -->
          <text x="${tableWidth / 2}" y="${Math.round(titleHeight / 2 + titleFontSize * 0.35)}" fill="#000000" font-size="${titleFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="0.5">
            ${titleText}
          </text>
        </g>

        <!-- 2. GAME WINNING TABLE: Same white container as regular table, NO spaces between games, crisp divider lines -->
        <g filter="url(#celebCardShadow)" transform="translate(${tableX}, ${tableStartY})">
          <!-- Unified White Table Background matching exact content height -->
          <rect width="${tableWidth}" height="${totalTableHeight}" rx="24" fill="#ffffff" fill-opacity="0.80" stroke="#cbd5e1" stroke-width="2.5"/>

          <!-- Match Rows & Dividers -->
          ${rowsSvg}
        </g>

        <!-- Confetti festive splash particles in foreground -->
        ${confettiElements.join('\n')}
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Prediction Overlay (Two-Beat Pick Stamp revealed under the game section box)
   */
  async generatePredictionOverlay(
    predictionLabel: string,
    outputPath: string
  ): Promise<string> {
    const pred = this.escapeXml(predictionLabel);
    let predFontSize = 44;
    if (pred.length > 42) {
      predFontSize = 26;
    } else if (pred.length > 32) {
      predFontSize = 30;
    } else if (pred.length > 24) {
      predFontSize = 36;
    } else if (pred.length > 16) {
      predFontSize = 40;
    }

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="pickStampGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#065f46" stop-opacity="0.95"/>
            <stop offset="50%" stop-color="#047857" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#059669" stop-opacity="0.95"/>
          </linearGradient>
          <filter id="predShadow" x="-10%" y="-15%" width="120%" height="135%">
            <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000000" flood-opacity="0.7"/>
          </filter>
        </defs>

        <!-- Two-Beat Pick Stamp Banner (Positioned right below centered game box at y=1060) -->
        <g filter="url(#predShadow)">
          <rect x="50" y="1060" width="980" height="108" rx="28" fill="url(#pickStampGrad)" stroke="#34d399" stroke-width="3.5"/>
          <!-- Bold White Prediction Text (Centered across banner) -->
          <text x="540" y="${Math.round(1060 + 54 + predFontSize * 0.35)}" fill="#ffffff" font-size="${predFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${pred}
          </text>
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Single Game Section Box Overlay
   * Requirements:
   * - "MATCH X OF N" pill is positioned ON TOP OF the box
   * - Team logos are significantly bigger (size 150)
   * - Snug height matching content (no dead/unnecessary space under team names)
   * - No competition name or kickoff time in the section above
   * - No box around the team names and logo
   * - Center section between teams shows:
   *   - Above time: competition name
   *   - Middle: kickoff time (e.g. 05:00 PM)
   *   - Under time: date in smaller text ("Tomorrow" if tomorrow, else "DD/MM/YYYY")
   * - No prediction inside this box (revealed separately under this box)
   */
  async generateMatchCardOverlay(
    game: OverlayGameData,
    matchIndex: number,
    totalMatches: number,
    param4: string,
    param5?: string
  ): Promise<string> {
    const outputPath = param5 || param4;
    const home = this.escapeXml(game.homeTeam);
    const away = this.escapeXml(game.awayTeam);
    const comp = this.escapeXml(game.competition);
    const timeAmPm = this.formatKickoffTimeAmPm(game.kickoffTime);
    const dateText = this.formatGameDateDisplay(game.kickoffTime);

    // Fetch real team logos for single match showcase (extra enlarged: size 150)
    const logoSize = 150;
    const [homeLogoUri, awayLogoUri] = await Promise.all([
      teamLogoService.getLogoDataUri(game.homeTeam, game.homeTeamLogo, logoSize),
      teamLogoService.getLogoDataUri(game.awayTeam, game.awayTeamLogo, logoSize)
    ]);

    // Adaptive font sizes for team names in the single game section (made slightly smaller)
    const homeFontSize = home.length > 14 ? 24 : 29;
    const awayFontSize = away.length > 14 ? 24 : 29;

    // Build sleek top segmented progress bar (Match X of N) positioned cleanly above the match pill
    const safeTotal = Math.max(1, totalMatches);
    const barTotalWidth = 900;
    const barStartX = Math.round((1080 - barTotalWidth) / 2); // 90
    const barGap = safeTotal > 1 ? Math.min(12, Math.floor(80 / safeTotal)) : 0;
    const segWidth = Math.max(20, Math.floor((barTotalWidth - barGap * (safeTotal - 1)) / safeTotal));
    const progressSegmentsSvg = Array.from({ length: safeTotal }, (_, idx) => {
      const segNum = idx + 1;
      const sx = barStartX + idx * (segWidth + barGap);
      if (segNum < matchIndex) {
        return `<rect x="${sx}" y="720" width="${segWidth}" height="12" rx="6" fill="#0369a1" stroke="#38bdf8" stroke-width="1"/>`;
      }
      if (segNum === matchIndex) {
        return `<rect x="${sx}" y="718" width="${segWidth}" height="16" rx="8" fill="url(#activeSegGrad)" stroke="#7dd3fc" stroke-width="1.5"/>`;
      }
      return `<rect x="${sx}" y="720" width="${segWidth}" height="12" rx="6" fill="#1e293b" fill-opacity="0.72" stroke="#475569" stroke-width="1"/>`;
    }).join('\n          ');

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="cardGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0f172a" stop-opacity="0.84"/>
            <stop offset="100%" stop-color="#020617" stop-opacity="0.84"/>
          </linearGradient>
          <linearGradient id="activeSegGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#38bdf8"/>
            <stop offset="100%" stop-color="#0369a1"/>
          </linearGradient>
          <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="16" stdDeviation="24" flood-color="#000000" flood-opacity="0.7"/>
          </filter>
        </defs>

        <g filter="url(#cardShadow)">
          <!-- 1. "MATCH X OF N" Pill - Positioned above the progress bar & game box (y=642 to 702) -->
          <rect x="360" y="642" width="360" height="60" rx="30" fill="#0369a1" fill-opacity="0.85" stroke="#38bdf8" stroke-width="2.5"/>
          <text x="540" y="682" fill="#ffffff" font-size="26" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1">
            MATCH ${matchIndex} OF ${totalMatches}
          </text>

          <!-- 2. Segmented Match Progress Bar - Directly under "MATCH X OF N" pill (y=718 to 734) -->
          ${progressSegmentsSvg}

          <!-- 2. Vertically Centered Game Section Box (height 290, y=750 to 1040) -->
          <rect x="50" y="750" width="980" height="290" rx="36" fill="url(#cardGrad)" stroke="#38bdf8" stroke-width="3"/>

          <!-- TEAMS & CENTER MATCH INFO SECTION (No enclosing boxes around teams, extra large logos) -->
          <!-- HOME TEAM (Left, centered at x=220) -->
          <image href="${homeLogoUri}" x="145" y="786" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="220" y="982" fill="#ffffff" font-size="${homeFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${home}
          </text>

          <!-- CENTER SECTION (Competition above, Time in middle, Date under) -->
          <!-- Above Time: Competition Name -->
          <text x="540" y="852" fill="#38bdf8" font-size="24" font-weight="800" font-family="Arial, sans-serif" text-anchor="middle">
            🏆 ${comp}
          </text>
          <!-- Middle: Kickoff Time (made smaller) -->
          <text x="540" y="906" fill="#ffffff" font-size="36" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1">
            ${timeAmPm}
          </text>
          <!-- Under Time: Date (Tomorrow / dd/mm/yyyy) -->
          <text x="540" y="952" fill="#94a3b8" font-size="22" font-weight="bold" font-family="Arial, sans-serif" text-anchor="middle">
            ${dateText}
          </text>

          <!-- AWAY TEAM (Right, centered at x=860) -->
          <image href="${awayLogoUri}" x="785" y="786" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="860" y="982" fill="#ffffff" font-size="${awayFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${away}
          </text>
        </g>
      </svg>
    `;

    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generates a 1080x1920 Matchday Predictions Recap Image.
   * Matches the visual aesthetic of the celebration table:
   * - Unified white card container with sharp borders & soft drop shadow
   * - Real team logos for home and away
   * - Outcome resolution logic:
   *   * If predicted outcome and real outcome are similar / hit: display ONE in green.
   *   * If different / miss: display BOTH predicted and real outcome (with red miss badge).
   *   * If pending: display predicted and pending badge.
   * - Top banner displays overall group outcome (Green HIT, Red MISS, Gray PENDING).
   */
  async generateGroupRecapImage(groupData: any, outputPath: string): Promise<string> {
    const games: any[] = groupData.games || [];
    const count = games.length || 1;
    const targetDate = groupData.targetDate ? this.formatSlashDate(groupData.targetDate) : 'Matchday';
    const groupOutcome: 'PENDING' | 'HIT' | 'MISS' =
      games.length > 0 ? evaluateGroupStatusFromScores(games) : (groupData.groupOutcome || 'PENDING');

    let rowHeight = 190;
    let logoSize = 68;
    let nameFontSize = 32;

    if (count <= 2) {
      rowHeight = 250;
      logoSize = 88;
      nameFontSize = 36;
    } else if (count === 3) {
      rowHeight = 210;
      logoSize = 78;
      nameFontSize = 34;
    } else if (count === 4) {
      rowHeight = 180;
      logoSize = 68;
      nameFontSize = 30;
    } else if (count >= 5) {
      rowHeight = Math.min(170, Math.floor(1000 / count));
      logoSize = 58;
      nameFontSize = 26;
    }

    const tableWidth = 1000;
    const tableX = Math.round((1080 - tableWidth) / 2); // 40
    const titleHeight = 110;
    const gapBetweenTitleAndTable = 24;

    // Fetch real team logos concurrently
    const [homeLogos, awayLogos] = await Promise.all([
      Promise.all(
        games.map((g) => teamLogoService.getLogoDataUri(g.homeTeam, g.homeTeamLogo, logoSize))
      ),
      Promise.all(
        games.map((g) => teamLogoService.getLogoDataUri(g.awayTeam, g.awayTeamLogo, logoSize))
      )
    ]);

    const totalTableHeight = count * rowHeight;
    const combinedHeight = titleHeight + gapBetweenTitleAndTable + totalTableHeight;
    const startY = Math.max(80, Math.round((1920 - combinedHeight) / 2));

    const titleY = startY;
    const tableStartY = titleY + titleHeight + gapBetweenTitleAndTable;

    // Confetti particles if group is HIT
    let confettiSvg = '';
    if (groupOutcome === 'HIT') {
      const confettiColors = ['#f59e0b', '#ec4899', '#10b981', '#3b82f6', '#8b5cf6', '#eab308', '#22c55e', '#ffd700'];
      const confettiElements: string[] = [];
      for (let c = 0; c < 80; c++) {
        const cx = Math.floor(Math.random() * 1040) + 20;
        const cy = Math.floor(Math.random() * 1800) + 60;
        const color = confettiColors[c % confettiColors.length];
        const rot = Math.floor(Math.random() * 360);
        const size = Math.floor(Math.random() * 14) + 8;
        confettiElements.push(
          `<rect x="${cx - size}" y="${cy - Math.round(size / 4)}" width="${size * 2}" height="${Math.round(size * 0.6)}" rx="3" fill="${color}" transform="rotate(${rot} ${cx} ${cy})"/>`
        );
      }
      confettiSvg = confettiElements.join('\n');
    }

    // Determine Title & Header Badge based on groupOutcome
    let headerTitle = 'MATCHDAY RECAP';
    let headerBadgeText = 'PENDING';
    let headerBadgeColor = '#64748b'; // Slate
    let headerIcon = '⏳';

    if (groupOutcome === 'HIT') {
      headerTitle = '🎉 ALL ANALYSIS HIT 🎉';
      headerBadgeText = '100% SUCCESS';
      headerBadgeColor = '#16a34a'; // Green
      headerIcon = '🏆';
    } else if (groupOutcome === 'MISS') {
      headerTitle = 'MATCHDAY ANALYSIS RECAP';
      headerBadgeText = 'MISSED';
      headerBadgeColor = '#dc2626'; // Red
      headerIcon = '❌';
    }

    const rowsSvg = games.map((game, i) => {
      const rowY = i * rowHeight;
      const hasScore =
        game.homeScore !== null &&
        game.homeScore !== undefined &&
        game.awayScore !== null &&
        game.awayScore !== undefined;
      const maxTeamChars = hasScore ? 18 : 22;
      const rawHome = String(game.homeTeam || '');
      const rawAway = String(game.awayTeam || '');
      const home = this.escapeXml(
        rawHome.length > maxTeamChars ? `${rawHome.slice(0, maxTeamChars - 1)}…` : rawHome
      );
      const away = this.escapeXml(
        rawAway.length > maxTeamChars ? `${rawAway.slice(0, maxTeamChars - 1)}…` : rawAway
      );
      const outcome = evaluateGameStatusFromScore(game);

      const shortPred =
        game.selections && game.selections.length > 1
          ? `${this.formatShortPrediction(game.selections[0].code, game.selections[0].label)} & ${this.formatShortPrediction(game.selections[1].code, game.selections[1].label)}`
          : this.formatShortPrediction(game.selections?.[0]?.code, game.selections?.[0]?.label);

      const rowHalf = rowHeight / 2;
      const homeLogoY = rowY + Math.round((rowHalf - logoSize) / 2);
      const awayLogoY = rowY + Math.round(rowHalf + (rowHalf - logoSize) / 2);

      const homeTextBaselineY = Math.round(homeLogoY + logoSize / 2 + nameFontSize * 0.35);
      const awayTextBaselineY = Math.round(awayLogoY + logoSize / 2 + nameFontSize * 0.35);

      const logoX = 92;
      const nameX = logoX + logoSize + 22;
      const badgeWidth = 320;
      const badgeHeight = rowHeight - 24;

      let badgeContent = '';

      const checkRadius = 26;
      const checkCx = badgeWidth - checkRadius - 16;
      const checkCy = Math.round(badgeHeight / 2);
      const pillWidth = checkCx - checkRadius - 20;
      const pillHeight = Math.min(68, Math.round(badgeHeight * 0.55));
      const pillY = Math.round((badgeHeight - pillHeight) / 2);
      const pillFontSize = shortPred.length > 12 ? 20 : shortPred.length > 7 ? 24 : 28;

      if (outcome === 'HIT') {
        // HIT: Show prediction in green with green checkmark
        badgeContent = `
          <!-- Section Container on Right -->
          <rect width="${badgeWidth}" height="${badgeHeight}" rx="18" fill="#f0fdf4" fill-opacity="0.95" stroke="#bbf7d0" stroke-width="1.5"/>

          <!-- Green Prediction Pill -->
          <rect x="14" y="${pillY}" width="${pillWidth}" height="${pillHeight}" rx="14" fill="#22c55e"/>
          <text x="${14 + pillWidth / 2}" y="${Math.round(pillY + pillHeight / 2 + pillFontSize * 0.35)}" fill="#000000" font-size="${pillFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${this.escapeXml(shortPred)}
          </text>

          <!-- Green Check Circle on Right -->
          <circle cx="${checkCx}" cy="${checkCy}" r="${checkRadius}" fill="#16a34a"/>
          <path d="M${checkCx - 10} ${checkCy} L${checkCx - 3} ${checkCy + 8} L${checkCx + 10} ${checkCy - 8}" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        `;
      } else if (outcome === 'MISS') {
        // MISS: Show prediction in red with red cross
        badgeContent = `
          <!-- Section Container on Right -->
          <rect width="${badgeWidth}" height="${badgeHeight}" rx="18" fill="#fef2f2" fill-opacity="0.95" stroke="#fecaca" stroke-width="1.5"/>

          <!-- Red Prediction Pill -->
          <rect x="14" y="${pillY}" width="${pillWidth}" height="${pillHeight}" rx="14" fill="#dc2626"/>
          <text x="${14 + pillWidth / 2}" y="${Math.round(pillY + pillHeight / 2 + pillFontSize * 0.35)}" fill="#ffffff" font-size="${pillFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${this.escapeXml(shortPred)}
          </text>

          <!-- Red Cross Circle on Right -->
          <circle cx="${checkCx}" cy="${checkCy}" r="${checkRadius}" fill="#dc2626"/>
          <path d="M${checkCx - 8} ${checkCy - 8} L${checkCx + 8} ${checkCy + 8} M${checkCx + 8} ${checkCy - 8} L${checkCx - 8} ${checkCy + 8}" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
        `;
      } else {
        // PENDING: Show prediction in gray with gray "-"
        badgeContent = `
          <!-- Section Container on Right -->
          <rect width="${badgeWidth}" height="${badgeHeight}" rx="18" fill="#f8fafc" fill-opacity="0.95" stroke="#e2e8f0" stroke-width="1.5"/>

          <!-- Gray Prediction Pill -->
          <rect x="14" y="${pillY}" width="${pillWidth}" height="${pillHeight}" rx="14" fill="#64748b"/>
          <text x="${14 + pillWidth / 2}" y="${Math.round(pillY + pillHeight / 2 + pillFontSize * 0.35)}" fill="#ffffff" font-size="${pillFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${this.escapeXml(shortPred)}
          </text>

          <!-- Gray Circle on Right with "-" -->
          <circle cx="${checkCx}" cy="${checkCy}" r="${checkRadius}" fill="#64748b"/>
          <line x1="${checkCx - 9}" y1="${checkCy}" x2="${checkCx + 9}" y2="${checkCy}" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>
        `;
      }

      const isLastRow = i === games.length - 1;
      const dividerSvg = !isLastRow
        ? `<line x1="20" y1="${rowY + rowHeight}" x2="${tableWidth - 20}" y2="${rowY + rowHeight}" stroke="#cbd5e1" stroke-width="2"/>`
        : '';

      const scoreBoxW = 58;
      const scoreBoxH = Math.min(54, Math.round(rowHalf - 16));
      const scoreBoxX = tableWidth - badgeWidth - scoreBoxW - 34;
      const homeScoreBoxY = Math.round(rowY + (rowHalf - scoreBoxH) / 2);
      const awayScoreBoxY = Math.round(rowY + rowHalf + (rowHalf - scoreBoxH) / 2);
      const scoreFontSize = Math.min(34, nameFontSize + 4);
      const homeScoreTextY = Math.round(homeScoreBoxY + scoreBoxH / 2 + scoreFontSize * 0.35);
      const awayScoreTextY = Math.round(awayScoreBoxY + scoreBoxH / 2 + scoreFontSize * 0.35);

      const scoresSvg = hasScore
        ? `
          <!-- Home & Away Final Scores -->
          <rect x="${scoreBoxX}" y="${homeScoreBoxY}" width="${scoreBoxW}" height="${scoreBoxH}" rx="12" fill="#0f172a"/>
          <text x="${scoreBoxX + scoreBoxW / 2}" y="${homeScoreTextY}" fill="#ffffff" font-size="${scoreFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">${game.homeScore}</text>

          <rect x="${scoreBoxX}" y="${awayScoreBoxY}" width="${scoreBoxW}" height="${scoreBoxH}" rx="12" fill="#0f172a"/>
          <text x="${scoreBoxX + scoreBoxW / 2}" y="${awayScoreTextY}" fill="#ffffff" font-size="${scoreFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">${game.awayScore}</text>
        `
        : '';

      return `
        <!-- Game Row ${i + 1} -->
        <g>
          <!-- Match Index Circle on Left -->
          <circle cx="48" cy="${rowY + Math.round(rowHeight / 2)}" r="28" fill="#f1f5f9" fill-opacity="0.9" stroke="#cbd5e1" stroke-width="1.5"/>
          <text x="48" y="${rowY + Math.round(rowHeight / 2 + 8)}" fill="#0f172a" font-size="24" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">${i + 1}</text>

          <!-- Vertical Divider between index badge and teams -->
          <line x1="80" y1="${rowY + 12}" x2="80" y2="${rowY + rowHeight - 12}" stroke="#f1f5f9" stroke-width="2"/>

          <!-- HOME TEAM -->
          <image href="${homeLogos[i]}" x="${logoX}" y="${homeLogoY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="${nameX}" y="${homeTextBaselineY}" fill="#0f172a" font-size="${nameFontSize}" font-weight="800" font-family="Arial, sans-serif" text-anchor="start">
            ${home}
          </text>

          <!-- Divider between Home & Away inside row -->
          <line x1="${logoX}" y1="${rowY + Math.round(rowHalf)}" x2="${tableWidth - (badgeWidth + 28)}" y2="${rowY + Math.round(rowHalf)}" stroke="#f1f5f9" stroke-width="1.5"/>

          <!-- AWAY TEAM -->
          <image href="${awayLogos[i]}" x="${logoX}" y="${awayLogoY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="${nameX}" y="${awayTextBaselineY}" fill="#0f172a" font-size="${nameFontSize}" font-weight="800" font-family="Arial, sans-serif" text-anchor="start">
            ${away}
          </text>

          ${scoresSvg}

          <!-- Outcome / Prediction Section on Right -->
          <g transform="translate(${tableWidth - (badgeWidth + 18)}, ${rowY + Math.round((rowHeight - badgeHeight) / 2)})">
            ${badgeContent}
          </g>

          ${dividerSvg}
        </g>
      `;
    }).join('\n');

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bgGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0f172a"/>
            <stop offset="50%" stop-color="#090d16"/>
            <stop offset="100%" stop-color="#020617"/>
          </linearGradient>
          <filter id="recapShadow" x="-5%" y="-10%" width="110%" height="130%">
            <feDropShadow dx="0" dy="16" stdDeviation="20" flood-color="#000000" flood-opacity="0.6"/>
          </filter>
        </defs>

        <!-- Background Gradient -->
        <rect width="1080" height="1920" fill="url(#bgGrad)"/>

        <!-- Festive Confetti Background (if HIT) -->
        ${confettiSvg}

        <!-- 1. TITLE & OUTCOME HEADER BOX -->
        <g filter="url(#recapShadow)" transform="translate(${tableX}, ${titleY})">
          <rect width="${tableWidth}" height="${titleHeight}" rx="24" fill="#ffffff" fill-opacity="0.95" stroke="#cbd5e1" stroke-width="2.5"/>
          
          <!-- Outcome Badge at Top of Title -->
          <rect x="${tableWidth / 2 - 120}" y="12" width="240" height="32" rx="16" fill="${headerBadgeColor}"/>
          <text x="${tableWidth / 2}" y="33" fill="#ffffff" font-size="16" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1">
            ${headerIcon} ${headerBadgeText}
          </text>

          <!-- Main Title Text -->
          <text x="${tableWidth / 2}" y="74" fill="#0f172a" font-size="32" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="0.5">
            ${this.escapeXml(headerTitle)}
          </text>

          <!-- Target Date Subtitle -->
          <text x="${tableWidth / 2}" y="98" fill="#64748b" font-size="18" font-weight="bold" font-family="Arial, sans-serif" text-anchor="middle">
            📅 ${this.escapeXml(targetDate)}
          </text>
        </g>

        <!-- 2. GAME RECAP TABLE -->
        <g filter="url(#recapShadow)" transform="translate(${tableX}, ${tableStartY})">
          <!-- Unified White Table Background -->
          <rect width="${tableWidth}" height="${totalTableHeight}" rx="24" fill="#ffffff" fill-opacity="0.95" stroke="#cbd5e1" stroke-width="2.5"/>

          <!-- Match Rows & Dividers -->
          ${rowsSvg}
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }
  /**
   * Generate Glowing Blue Thumbs-Up Like Callout Overlay (1080x1920 vertical canvas)
   * Simple glowing blue thumbs-up with no circle around it + simple "Like" text underneath.
   */
  async generateLikeCalloutOverlay(outputPath: string): Promise<string> {
    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="fbThumbBlueGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#60a5fa"/>
            <stop offset="45%" stop-color="#1877F2"/>
            <stop offset="100%" stop-color="#0b57d0"/>
          </linearGradient>
          <filter id="blueNeonGlow" x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation="24" result="blurOuter"/>
            <feFlood flood-color="#38bdf8" flood-opacity="0.85" result="glowColor"/>
            <feComposite in="glowColor" in2="blurOuter" operator="in" result="softGlow"/>
            <feDropShadow dx="0" dy="14" stdDeviation="16" flood-color="#000000" flood-opacity="0.6" result="drop"/>
            <feMerge>
              <feMergeNode in="drop"/>
              <feMergeNode in="softGlow"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
          <filter id="textShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000000" flood-opacity="0.8"/>
          </filter>
        </defs>

        <!-- Big Glowing Blue Thumbs-Up (No circle around it, centered around x=540, y=870) -->
        <g transform="translate(300, 635) scale(20)" filter="url(#blueNeonGlow)">
          <!-- Wrist Cuff -->
          <rect x="2" y="10.2" width="4.4" height="10.6" rx="1.4" fill="url(#fbThumbBlueGrad)" stroke="#93c5fd" stroke-width="0.45"/>
          <!-- Thumb & Fingers -->
          <path d="M8 10.4 L12.3 3.4 C12.8 2.6 14 2.4 14.8 3.0 C15.6 3.6 15.9 4.7 15.5 5.9 L14.4 9.2 L19.6 9.2 C21.2 9.2 22.3 10.6 22.0 12.1 L20.6 18.6 C20.3 19.9 19.2 20.8 17.8 20.8 L8 20.8 Z" fill="url(#fbThumbBlueGrad)" stroke="#93c5fd" stroke-width="0.45"/>
        </g>

        <!-- Simple "Like" text underneath -->
        <text x="540" y="1130" fill="#ffffff" font-size="60" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1.5" filter="url(#textShadow)">
          Like
        </text>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Dangling Subscribe Icon & Text Overlay (1080x1920 vertical canvas)
   * Positioned cleanly in the middle between the top karaoke TTS text (y~180)
   * and the "MATCH X OF N" pill (y=642), centered around y=410.
   */
  async generateSubscribeCalloutOverlay(outputPath: string): Promise<string> {
    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="subRedGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#ff3b3b"/>
            <stop offset="55%" stop-color="#ef4444"/>
            <stop offset="100%" stop-color="#b91c1c"/>
          </linearGradient>
          <filter id="subGlow" x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="16" result="blur"/>
            <feFlood flood-color="#ef4444" flood-opacity="0.7" result="glowColor"/>
            <feComposite in="glowColor" in2="blur" operator="in" result="softGlow"/>
            <feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000000" flood-opacity="0.65" result="drop"/>
            <feMerge>
              <feMergeNode in="drop"/>
              <feMergeNode in="softGlow"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
        </defs>

        <!-- Floating Follow Pill with Praying Hands on both ends (Centered at x=540, y=358 to 468) -->
        <g filter="url(#subGlow)">
          <rect x="295" y="358" width="490" height="110" rx="55" fill="url(#subRedGrad)" stroke="#ffffff" stroke-width="4"/>

          <!-- Left Praying Hands Icon (🙏) -->
          <g transform="translate(332, 379) scale(2.85)">
            <!-- Subtle light rays above hands -->
            <line x1="12" y1="0.8" x2="12" y2="3.2" stroke="#fde047" stroke-width="1.3" stroke-linecap="round"/>
            <line x1="7.5" y1="2.2" x2="9" y2="4.2" stroke="#fde047" stroke-width="1.3" stroke-linecap="round"/>
            <line x1="16.5" y1="2.2" x2="15" y2="4.2" stroke="#fde047" stroke-width="1.3" stroke-linecap="round"/>
            <!-- Left hand -->
            <path d="M11.6 5.0 C10.4 5.0 9.4 6.2 8.7 8.4 L6.4 15.2 L3.4 17.4 L5.4 20.6 L11.4 16.8 C11.8 16.5 11.9 15.9 11.9 15.2 L11.9 5.6 C11.9 5.2 11.8 5.0 11.6 5.0 Z" fill="#fcd34d" stroke="#92400e" stroke-width="0.9" stroke-linejoin="round"/>
            <!-- Right hand -->
            <path d="M12.4 5.0 C13.6 5.0 14.6 6.2 15.3 8.4 L17.6 15.2 L20.6 17.4 L18.6 20.6 L12.6 16.8 C12.2 16.5 12.1 15.9 12.1 15.2 L12.1 5.6 C12.1 5.2 12.2 5.0 12.4 5.0 Z" fill="#fbbf24" stroke="#92400e" stroke-width="0.9" stroke-linejoin="round"/>
            <!-- Blue sleeve cuffs -->
            <path d="M2.2 18.0 L5.0 16.2 L7.2 19.6 L4.4 21.4 Z" fill="#2563eb"/>
            <path d="M21.8 18.0 L19.0 16.2 L16.8 19.6 L19.6 21.4 Z" fill="#2563eb"/>
          </g>

          <!-- Bold Centered "FOLLOW" Text -->
          <text x="540" y="429" fill="#ffffff" font-size="48" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="3">
            FOLLOW
          </text>

          <!-- Right Praying Hands Icon (🙏) -->
          <g transform="translate(680, 379) scale(2.85)">
            <!-- Subtle light rays above hands -->
            <line x1="12" y1="0.8" x2="12" y2="3.2" stroke="#fde047" stroke-width="1.3" stroke-linecap="round"/>
            <line x1="7.5" y1="2.2" x2="9" y2="4.2" stroke="#fde047" stroke-width="1.3" stroke-linecap="round"/>
            <line x1="16.5" y1="2.2" x2="15" y2="4.2" stroke="#fde047" stroke-width="1.3" stroke-linecap="round"/>
            <!-- Left hand -->
            <path d="M11.6 5.0 C10.4 5.0 9.4 6.2 8.7 8.4 L6.4 15.2 L3.4 17.4 L5.4 20.6 L11.4 16.8 C11.8 16.5 11.9 15.9 11.9 15.2 L11.9 5.6 C11.9 5.2 11.8 5.0 11.6 5.0 Z" fill="#fcd34d" stroke="#92400e" stroke-width="0.9" stroke-linejoin="round"/>
            <!-- Right hand -->
            <path d="M12.4 5.0 C13.6 5.0 14.6 6.2 15.3 8.4 L17.6 15.2 L20.6 17.4 L18.6 20.6 L12.6 16.8 C12.2 16.5 12.1 15.9 12.1 15.2 L12.1 5.6 C12.1 5.2 12.2 5.0 12.4 5.0 Z" fill="#fbbf24" stroke="#92400e" stroke-width="0.9" stroke-linejoin="round"/>
            <!-- Blue sleeve cuffs -->
            <path d="M2.2 18.0 L5.0 16.2 L7.2 19.6 L4.4 21.4 Z" fill="#2563eb"/>
            <path d="M21.8 18.0 L19.0 16.2 L16.8 19.6 L19.6 21.4 Z" fill="#2563eb"/>
          </g>
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Recap Video Intro Summary Hero Overlay (1080x1920 transparent canvas)
   * Displays total hits vs total games, clean sweep banner (when 100% hit) or miss count,
   * and a compact scoreboard summary of all games in the group.
   */
  async generateRecapSummaryHeroOverlay(
    games: {
      homeTeam: string;
      awayTeam: string;
      homeScore: number;
      awayScore: number;
      status: 'HIT' | 'MISS' | 'PENDING';
      selections?: { code: string; label: string }[];
    }[],
    hitCount: number,
    missCount: number,
    targetDate: string,
    outputPath: string
  ): Promise<string> {
    const total = games.length;
    const isAllHit = total > 0 && hitCount === total;
    const displayDate = this.formatSlashDate(targetDate);

    const accentColor = isAllHit ? '#22c55e' : hitCount >= missCount ? '#38bdf8' : '#ef4444';
    const badgeBg = isAllHit ? '#14532d' : 'rgba(239, 68, 68, 0.22)';
    const badgeStroke = isAllHit ? '#4ade80' : '#ef4444';
    const badgeText = isAllHit
      ? '100% CLEAN SWEEP • CONGRATULATIONS!'
      : `${hitCount} HIT  •  ${missCount} ${missCount === 1 ? 'MISS' : 'MISSES'}`;
    const badgeTextColor = isAllHit ? '#bbf7d0' : '#fecaca';

    const maxRows = Math.min(games.length, 6);
    const rowHeight = 96;
    const cardHeight = Math.min(1180, 440 + maxRows * rowHeight + 48);
    const cardTop = Math.round((1920 - cardHeight) / 2) + 40;
    const headerTop = cardTop;
    const rowsStartY = headerTop + 375;

    const rowsSvg = games
      .slice(0, maxRows)
      .map((g, idx) => {
        const y = rowsStartY + idx * rowHeight;
        const isHit = g.status === 'HIT';
        const pillFill = isHit ? 'rgba(34, 197, 94, 0.2)' : 'rgba(239, 68, 68, 0.2)';
        const pillStroke = isHit ? '#22c55e' : '#ef4444';
        const pillColor = isHit ? '#4ade80' : '#f87171';
        const statusLabel = isHit ? 'HIT' : 'MISS';
        const matchup = `${g.homeTeam} vs ${g.awayTeam}`;
        const shortMatchup = matchup.length > 28 ? `${matchup.slice(0, 26)}...` : matchup;

        return `
          <g>
            <rect x="120" y="${y}" width="840" height="78" rx="18" fill="rgba(15, 23, 42, 0.85)" stroke="rgba(148, 163, 184, 0.25)" stroke-width="1.5"/>
            <text x="150" y="${y + 49}" fill="#f8fafc" font-size="27" font-weight="800" font-family="Arial, sans-serif">${this.escapeXml(shortMatchup)}</text>
            <rect x="645" y="${y + 16}" width="128" height="46" rx="12" fill="#020617" stroke="rgba(56, 189, 248, 0.45)" stroke-width="1.5"/>
            <text x="709" y="${y + 49}" fill="#ffffff" font-size="28" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">${g.homeScore} - ${g.awayScore}</text>
            <rect x="795" y="${y + 16}" width="140" height="46" rx="12" fill="${pillFill}" stroke="${pillStroke}" stroke-width="2"/>
            <text x="865" y="${y + 49}" fill="${pillColor}" font-size="25" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">${statusLabel}</text>
          </g>
        `;
      })
      .join('');

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="recapCardBg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#0f172a" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#020617" stop-opacity="0.97"/>
          </linearGradient>
          <linearGradient id="recapHeaderGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="${isAllHit ? '#16a34a' : '#0284c7'}"/>
            <stop offset="100%" stop-color="${isAllHit ? '#facc15' : '#38bdf8'}"/>
          </linearGradient>
          <filter id="recapShadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="18" stdDeviation="24" flood-color="#000000" flood-opacity="0.7"/>
          </filter>
        </defs>

        <g filter="url(#recapShadow)">
          <rect x="80" y="${headerTop}" width="920" height="${cardHeight}" rx="38" fill="url(#recapCardBg)" stroke="${accentColor}" stroke-width="4"/>

          <!-- Top Pill -->
          <rect x="290" y="${headerTop + 34}" width="500" height="54" rx="27" fill="url(#recapHeaderGrad)"/>
          <text x="540" y="${headerTop + 70}" fill="#020617" font-size="27" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="2">
            ${isAllHit ? 'CLEAN SWEEP RECAP' : `MATCHDAY RECAP • ${this.escapeXml(displayDate)}`}
          </text>

          <!-- Giant Score Ratio -->
          <text x="540" y="${headerTop + 215}" fill="#ffffff" font-size="116" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${hitCount} / ${total} <tspan fill="${accentColor}" font-size="78">HIT</tspan>
          </text>

          <!-- Subtitle Outcome Pill -->
          <rect x="170" y="${headerTop + 260}" width="740" height="68" rx="34" fill="${badgeBg}" stroke="${badgeStroke}" stroke-width="2.5"/>
          <text x="540" y="${headerTop + 304}" fill="${badgeTextColor}" font-size="28" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1.2">
            ${this.escapeXml(badgeText)}
          </text>

          ${rowsSvg}
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Recap Match Card Overlay (1080x1920 transparent canvas)
   * Uses the EXACT same layout and styling as generateMatchCardOverlay in prediction videos,
   * replacing the kickoff time in the center with the final score (e.g. "2 - 1").
   */
  async generateRecapMatchCardOverlay(
    game: OverlayGameData & { homeScore: number; awayScore: number },
    matchIndex: number,
    totalMatches: number,
    outputPath: string
  ): Promise<string> {
    const home = this.escapeXml(game.homeTeam);
    const away = this.escapeXml(game.awayTeam);
    const comp = this.escapeXml(game.competition);
    const scoreText = `${game.homeScore} - ${game.awayScore}`;
    const dateText = this.formatGameDateDisplay(game.kickoffTime);

    const logoSize = 150;
    const [homeLogoUri, awayLogoUri] = await Promise.all([
      teamLogoService.getLogoDataUri(game.homeTeam, game.homeTeamLogo, logoSize),
      teamLogoService.getLogoDataUri(game.awayTeam, game.awayTeamLogo, logoSize)
    ]);

    const homeFontSize = home.length > 14 ? 24 : 29;
    const awayFontSize = away.length > 14 ? 24 : 29;

    const safeTotal = Math.max(1, totalMatches);
    const barTotalWidth = 900;
    const barStartX = Math.round((1080 - barTotalWidth) / 2); // 90
    const barGap = safeTotal > 1 ? Math.min(12, Math.floor(80 / safeTotal)) : 0;
    const segWidth = Math.max(20, Math.floor((barTotalWidth - barGap * (safeTotal - 1)) / safeTotal));
    const progressSegmentsSvg = Array.from({ length: safeTotal }, (_, idx) => {
      const segNum = idx + 1;
      const sx = barStartX + idx * (segWidth + barGap);
      if (segNum < matchIndex) {
        return `<rect x="${sx}" y="720" width="${segWidth}" height="12" rx="6" fill="#0369a1" stroke="#38bdf8" stroke-width="1"/>`;
      }
      if (segNum === matchIndex) {
        return `<rect x="${sx}" y="718" width="${segWidth}" height="16" rx="8" fill="url(#activeSegGrad)" stroke="#7dd3fc" stroke-width="1.5"/>`;
      }
      return `<rect x="${sx}" y="720" width="${segWidth}" height="12" rx="6" fill="#1e293b" fill-opacity="0.72" stroke="#475569" stroke-width="1"/>`;
    }).join('\n          ');

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="cardGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0f172a" stop-opacity="0.84"/>
            <stop offset="100%" stop-color="#020617" stop-opacity="0.84"/>
          </linearGradient>
          <linearGradient id="activeSegGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#38bdf8"/>
            <stop offset="100%" stop-color="#0369a1"/>
          </linearGradient>
          <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="16" stdDeviation="24" flood-color="#000000" flood-opacity="0.7"/>
          </filter>
        </defs>

        <g filter="url(#cardShadow)">
          <!-- 1. "MATCH X OF N" Pill (y=642 to 702) -->
          <rect x="360" y="642" width="360" height="60" rx="30" fill="#0369a1" fill-opacity="0.85" stroke="#38bdf8" stroke-width="2.5"/>
          <text x="540" y="682" fill="#ffffff" font-size="26" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1">
            MATCH ${matchIndex} OF ${totalMatches}
          </text>

          <!-- 2. Segmented Match Progress Bar (y=718 to 734) -->
          ${progressSegmentsSvg}

          <!-- 3. Vertically Centered Game Section Box (height 290, y=750 to 1040) -->
          <rect x="50" y="750" width="980" height="290" rx="36" fill="url(#cardGrad)" stroke="#38bdf8" stroke-width="3"/>

          <!-- HOME TEAM (Left, centered at x=220) -->
          <image href="${homeLogoUri}" x="145" y="786" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="220" y="982" fill="#ffffff" font-size="${homeFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${home}
          </text>

          <!-- CENTER SECTION (Competition above, Final Score in middle replacing Time, Date under) -->
          <text x="540" y="852" fill="#38bdf8" font-size="24" font-weight="800" font-family="Arial, sans-serif" text-anchor="middle">
            🏆 ${comp}
          </text>
          <text x="540" y="912" fill="#ffffff" font-size="48" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="2">
            ${scoreText}
          </text>
          <text x="540" y="952" fill="#94a3b8" font-size="22" font-weight="bold" font-family="Arial, sans-serif" text-anchor="middle">
            ${dateText}
          </text>

          <!-- AWAY TEAM (Right, centered at x=860) -->
          <image href="${awayLogoUri}" x="785" y="786" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="860" y="982" fill="#ffffff" font-size="${awayFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${away}
          </text>
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Recap Verdict Stamp Overlay (1080x1920 transparent canvas)
   * Positioned at y=1060 right below the match card (matching generatePredictionOverlay),
   * displaying the prediction label alongside HIT (green) or MISS (red).
   */
  async generateRecapVerdictStampOverlay(
    status: 'HIT' | 'MISS' | 'PENDING',
    predictionLabel: string,
    outputPath: string
  ): Promise<string> {
    const isHit = status === 'HIT';
    const gradStart = isHit ? '#065f46' : '#7f1d1d';
    const gradMid = isHit ? '#047857' : '#b91c1c';
    const gradEnd = isHit ? '#059669' : '#dc2626';
    const strokeColor = isHit ? '#34d399' : '#f87171';
    const prefix = isHit ? '✓' : '✗';
    const suffix = isHit ? 'HIT' : 'MISS';
    const text = this.escapeXml(`${prefix} ${predictionLabel} • ${suffix}`);

    let fontSize = 40;
    if (text.length > 42) {
      fontSize = 24;
    } else if (text.length > 32) {
      fontSize = 28;
    } else if (text.length > 24) {
      fontSize = 34;
    }

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="recapVerdictGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="${gradStart}" stop-opacity="0.96"/>
            <stop offset="50%" stop-color="${gradMid}" stop-opacity="0.96"/>
            <stop offset="100%" stop-color="${gradEnd}" stop-opacity="0.96"/>
          </linearGradient>
          <filter id="recapVerdictShadow" x="-10%" y="-15%" width="120%" height="135%">
            <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000000" flood-opacity="0.7"/>
          </filter>
        </defs>

        <g filter="url(#recapVerdictShadow)">
          <rect x="50" y="1060" width="980" height="108" rx="28" fill="url(#recapVerdictGrad)" stroke="${strokeColor}" stroke-width="3.5"/>
          <text x="540" y="${Math.round(1060 + 54 + fontSize * 0.35)}" fill="#ffffff" font-size="${fontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${text}
          </text>
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Miss Section Intro Banner Overlay (1080x1920 transparent canvas)
   * Shown between HIT games and MISS games when a group has both hits and misses.
   */
  async generateMissSectionIntroOverlay(
    missCount: number,
    outputPath: string
  ): Promise<string> {
    const title = missCount === 1 ? 'NOW THE 1 MISS' : `NOW THE ${missCount} MISSES`;
    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="missIntroGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#450a0a" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#7f1d1d" stop-opacity="0.95"/>
          </linearGradient>
          <filter id="missIntroShadow" x="-15%" y="-15%" width="130%" height="130%">
            <feDropShadow dx="0" dy="16" stdDeviation="20" flood-color="#000000" flood-opacity="0.75"/>
          </filter>
        </defs>

        <g filter="url(#missIntroShadow)">
          <rect x="140" y="830" width="800" height="220" rx="36" fill="url(#missIntroGrad)" stroke="#f87171" stroke-width="4"/>
          <text x="540" y="925" fill="#fecaca" font-size="28" font-weight="800" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="3">
            FULL TRANSPARENCY
          </text>
          <text x="540" y="1002" fill="#ffffff" font-size="56" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="2">
            ${this.escapeXml(title)}
          </text>
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Correct Score Video Intro Hero Overlay (1080x1920 transparent canvas)
   * Hooks viewers with a gold-trimmed "EXACT SCORE PICKS" card and "? - ?" mystery boxes
   * for each fixture before revealing the exact scorelines one by one.
   */
  async generateCorrectScoreIntroOverlay(
    games: { homeTeam: string; awayTeam: string }[],
    targetDate: string,
    outputPath: string
  ): Promise<string> {
    const displayDate = this.formatSlashDate(targetDate);
    const maxRows = Math.min(games.length, 6);
    const rowHeight = 96;
    const cardHeight = Math.min(1140, 320 + maxRows * rowHeight + 48);
    const cardTop = Math.round((1920 - cardHeight) / 2) + 30;
    const rowsStartY = cardTop + 265;

    const rowsSvg = games
      .slice(0, maxRows)
      .map((g, idx) => {
        const y = rowsStartY + idx * rowHeight;
        const matchup = `${g.homeTeam} vs ${g.awayTeam}`;
        const shortMatchup = matchup.length > 30 ? `${matchup.slice(0, 28)}...` : matchup;
        return `
          <g>
            <rect x="120" y="${y}" width="840" height="78" rx="18" fill="rgba(15, 23, 42, 0.88)" stroke="rgba(251, 191, 36, 0.35)" stroke-width="1.5"/>
            <text x="150" y="${y + 49}" fill="#f8fafc" font-size="27" font-weight="800" font-family="Arial, sans-serif">${this.escapeXml(shortMatchup)}</text>
            <rect x="780" y="${y + 15}" width="150" height="48" rx="14" fill="rgba(251, 191, 36, 0.16)" stroke="#fbbf24" stroke-width="2"/>
            <text x="855" y="${y + 49}" fill="#fde047" font-size="29" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">?  -  ?</text>
          </g>
        `;
      })
      .join('');

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="csCardBg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#0f172a" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#020617" stop-opacity="0.97"/>
          </linearGradient>
          <linearGradient id="csGoldGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#f59e0b"/>
            <stop offset="50%" stop-color="#fde047"/>
            <stop offset="100%" stop-color="#f59e0b"/>
          </linearGradient>
          <filter id="csShadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="18" stdDeviation="24" flood-color="#000000" flood-opacity="0.72"/>
          </filter>
        </defs>

        <g filter="url(#csShadow)">
          <rect x="80" y="${cardTop}" width="920" height="${cardHeight}" rx="38" fill="url(#csCardBg)" stroke="#fbbf24" stroke-width="4"/>

          <!-- Top Gold Pill -->
          <rect x="240" y="${cardTop + 34}" width="600" height="58" rx="29" fill="url(#csGoldGrad)"/>
          <text x="540" y="${cardTop + 72}" fill="#020617" font-size="27" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="2">
            EXACT SCORE PREDICTIONS
          </text>

          <!-- Date & Count Headline -->
          <text x="540" y="${cardTop + 168}" fill="#ffffff" font-size="54" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${games.length} BOLD SCORELINES
          </text>
          <text x="540" y="${cardTop + 216}" fill="#fbbf24" font-size="28" font-weight="800" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1.5">
            ${this.escapeXml(displayDate)}  •  CAN WE NAIL THEM ALL?
          </text>

          ${rowsSvg}
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Correct Score Match Base Card Overlay (1080x1920 transparent canvas)
   * Identical to generateMatchCardOverlay, omitting the center competition/time/date text
   * so that center info can animate upwards and swap out for the exact score rising from below.
   */
  async generateCorrectScoreMatchBaseOverlay(
    game: OverlayGameData,
    matchIndex: number,
    totalMatches: number,
    outputPath: string
  ): Promise<string> {
    const home = this.escapeXml(game.homeTeam);
    const away = this.escapeXml(game.awayTeam);

    const logoSize = 150;
    const [homeLogoUri, awayLogoUri] = await Promise.all([
      teamLogoService.getLogoDataUri(game.homeTeam, game.homeTeamLogo, logoSize),
      teamLogoService.getLogoDataUri(game.awayTeam, game.awayTeamLogo, logoSize)
    ]);

    const homeFontSize = home.length > 14 ? 24 : 29;
    const awayFontSize = away.length > 14 ? 24 : 29;

    const safeTotal = Math.max(1, totalMatches);
    const barTotalWidth = 900;
    const barStartX = Math.round((1080 - barTotalWidth) / 2);
    const barGap = safeTotal > 1 ? Math.min(12, Math.floor(80 / safeTotal)) : 0;
    const segWidth = Math.max(20, Math.floor((barTotalWidth - barGap * (safeTotal - 1)) / safeTotal));
    const progressSegmentsSvg = Array.from({ length: safeTotal }, (_, idx) => {
      const segNum = idx + 1;
      const sx = barStartX + idx * (segWidth + barGap);
      if (segNum < matchIndex) {
        return `<rect x="${sx}" y="720" width="${segWidth}" height="12" rx="6" fill="#0369a1" stroke="#38bdf8" stroke-width="1"/>`;
      }
      if (segNum === matchIndex) {
        return `<rect x="${sx}" y="718" width="${segWidth}" height="16" rx="8" fill="url(#activeSegGrad)" stroke="#7dd3fc" stroke-width="1.5"/>`;
      }
      return `<rect x="${sx}" y="720" width="${segWidth}" height="12" rx="6" fill="#1e293b" fill-opacity="0.72" stroke="#475569" stroke-width="1"/>`;
    }).join('\n          ');

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="cardGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0f172a" stop-opacity="0.84"/>
            <stop offset="100%" stop-color="#020617" stop-opacity="0.84"/>
          </linearGradient>
          <linearGradient id="activeSegGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#38bdf8"/>
            <stop offset="100%" stop-color="#0369a1"/>
          </linearGradient>
          <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="16" stdDeviation="24" flood-color="#000000" flood-opacity="0.7"/>
          </filter>
        </defs>

        <g filter="url(#cardShadow)">
          <rect x="360" y="642" width="360" height="60" rx="30" fill="#0369a1" fill-opacity="0.85" stroke="#38bdf8" stroke-width="2.5"/>
          <text x="540" y="682" fill="#ffffff" font-size="26" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1">
            MATCH ${matchIndex} OF ${totalMatches}
          </text>

          ${progressSegmentsSvg}

          <rect x="50" y="750" width="980" height="290" rx="36" fill="url(#cardGrad)" stroke="#38bdf8" stroke-width="3"/>

          <!-- HOME TEAM -->
          <image href="${homeLogoUri}" x="145" y="786" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="220" y="982" fill="#ffffff" font-size="${homeFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${home}
          </text>

          <!-- AWAY TEAM -->
          <image href="${awayLogoUri}" x="785" y="786" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>
          <text x="860" y="982" fill="#ffffff" font-size="${awayFontSize}" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle">
            ${away}
          </text>
        </g>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Center Match Info Layer (Competition, Kickoff Time, Date)
   * Rendered as a separate transparent layer so it can slide upwards and vanish on score reveal.
   */
  async generateCorrectScoreCenterInfoOverlay(
    game: OverlayGameData,
    outputPath: string
  ): Promise<string> {
    const comp = this.escapeXml(game.competition);
    const timeAmPm = this.formatKickoffTimeAmPm(game.kickoffTime);
    const dateText = this.formatGameDateDisplay(game.kickoffTime);

    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <text x="540" y="852" fill="#38bdf8" font-size="24" font-weight="800" font-family="Arial, sans-serif" text-anchor="middle">
          🏆 ${comp}
        </text>
        <text x="540" y="906" fill="#ffffff" font-size="36" font-weight="900" font-family="Arial, sans-serif" text-anchor="middle" letter-spacing="1">
          ${timeAmPm}
        </text>
        <text x="540" y="952" fill="#94a3b8" font-size="22" font-weight="bold" font-family="Arial, sans-serif" text-anchor="middle">
          ${dateText}
        </text>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }

  /**
   * Generate Exact Score White Text Overlay (1080x1920 transparent canvas)
   * Clean bold white text (e.g. "2-1") centered between the two teams, rising up from below
   * to replace the center match info during the score reveal.
   */
  async generateCorrectScoreStampOverlay(
    homeScore: number,
    awayScore: number,
    outputPath: string
  ): Promise<string> {
    const svg = `
      <svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id="csWhiteShadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#000000" flood-opacity="0.75"/>
          </filter>
        </defs>
        <text
          x="540"
          y="924"
          fill="#ffffff"
          font-size="92"
          font-weight="900"
          font-family="Arial, sans-serif"
          text-anchor="middle"
          letter-spacing="4"
          filter="url(#csWhiteShadow)"
        >
          ${homeScore}&#160;&#160;-&#160;&#160;${awayScore}
        </text>
      </svg>
    `;

    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(outputPath);
    return outputPath;
  }
}

export const overlayGenerator = new OverlayGenerator();
