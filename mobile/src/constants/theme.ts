/**
 * GoalCast Floodlight Studio Design System Tokens
 * Strictly Dark Mode — charcoal-obsidian surfaces (#121415),
 * electric Floodlight Yellow (#F3E700), and Broadcast Cyan (#86F4F4).
 */
export const THEME = {
  colors: {
    // Core Surfaces (Stepped Charcoal-Obsidian)
    background: '#121415',
    surface: '#121415',
    surfaceDim: '#0C0E0F',
    surfaceLowest: '#0C0E0F',
    surfaceLow: '#1A1C1D',
    surfaceContainer: '#1E2021',
    surfaceHigh: '#282A2B',
    surfaceHighest: '#333536',
    surfaceBright: '#38393A',

    // Translucent Glass Surfaces & Hairlines
    glassLow: 'rgba(26, 28, 29, 0.86)',
    glass: 'rgba(30, 32, 33, 0.78)',
    glassHigh: 'rgba(40, 42, 43, 0.84)',
    glassHeader: 'rgba(18, 20, 21, 0.92)',
    hairline: 'rgba(226, 226, 227, 0.14)',
    hairlineSubtle: 'rgba(226, 226, 227, 0.08)',

    // Brand Primary — Floodlight Yellow
    primary: '#F3E700',
    onPrimary: '#1E1C00',
    primaryContainer: '#4D4800',
    onPrimaryContainer: '#FFF56C',
    primaryBorder: 'rgba(243, 231, 0, 0.45)',
    primarySoft: 'rgba(243, 231, 0, 0.14)',
    primaryDark: '#C9BE00',

    // Secondary
    secondary: '#C6C6C7',
    onSecondary: '#2F3132',
    secondaryContainer: '#454748',

    // Tertiary — Broadcast Cyan (AI, Render Progress, Simulation, Clipboard)
    tertiary: '#86F4F4',
    onTertiary: '#003737',
    tertiaryContainer: '#004F50',
    onTertiaryContainer: '#ADFFFF',
    tertiaryBorder: 'rgba(134, 244, 244, 0.35)',
    tertiarySoft: 'rgba(134, 244, 244, 0.14)',

    // Semantic Status
    success: '#4ADE80',
    onSuccess: '#052E16',
    successContainer: '#14532D',
    onSuccessContainer: '#BBF7D0',
    successBorder: 'rgba(74, 222, 128, 0.45)',

    warning: '#FBBF24',
    onWarning: '#451A03',
    warningContainer: '#78350F',
    onWarningContainer: '#FEF3C7',
    warningBorder: 'rgba(251, 191, 36, 0.45)',

    error: '#FFB4AB',
    onError: '#690005',
    errorContainer: '#93000A',
    onErrorContainer: '#FFDAD6',
    errorBorder: 'rgba(255, 180, 171, 0.4)',

    // Text & Outlines
    textPrimary: '#E2E2E3',
    textSecondary: '#CCC7AA',
    textMuted: '#959177',
    outline: '#959177',
    outlineVariant: '#333536',

    // Backwards-compatible aliases
    cardBackground: '#1E2021',
    cardBorder: 'rgba(226, 226, 227, 0.13)',
    accentGold: '#FBBF24',
    accentGreen: '#4ADE80',
    accentRed: '#FFB4AB',
    inputBackground: '#1A1C1D',
    tabBarBackground: 'rgba(26, 28, 29, 0.94)',
    tabBarBorder: 'rgba(226, 226, 227, 0.14)',

    // Social & Messaging Brand Colors
    social: {
      facebook: '#1877F2',
      instagram: '#E1306C',
      tiktok: '#111111',
      youtube: '#FF0000',
      whatsapp: '#25D366',
      telegram: '#229ED9'
    }
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
    section: 32
  },
  borderRadius: {
    sm: 8,
    md: 12,
    lg: 20,
    xl: 24,
    full: 9999
  }
} as const;
