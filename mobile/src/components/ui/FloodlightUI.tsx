import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Image,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Animated,
  StyleProp,
  ViewStyle,
  TextStyle,
  Platform
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../../constants/theme';

const APP_ICON_ASSET = require('../../../assets/icon.png');

export const MONO_FONT = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

/**
 * Ambient Floodlight Orbs behind the charcoal-obsidian (#121415) studio canvas.
 */
export const AmbientBackdrop: React.FC = () => (
  <View pointerEvents="none" style={styles.ambientContainer}>
    <View style={styles.orbPrimaryTop} />
    <View style={styles.orbTertiaryMid} />
    <View style={styles.orbPrimaryBottom} />
  </View>
);

/**
 * Shared Frosted Glass Studio Header for the 4 root destinations
 * (Create, History, Broadcast, Settings).
 */
export const StudioHeader: React.FC<{
  online?: boolean;
  rightSlot?: React.ReactNode;
}> = ({ online = true, rightSlot }) => (
  <View style={styles.studioHeader}>
    <View style={styles.studioBrandRow}>
      <View style={styles.studioLogoBadge}>
        <Image source={APP_ICON_ASSET} style={styles.studioLogoImg} resizeMode="cover" />
      </View>
      <Text style={styles.studioBrandText}>GOALCAST STUDIO</Text>
    </View>
    {rightSlot ? (
      rightSlot
    ) : (
      <View style={styles.onlinePill}>
        <View
          style={[
            styles.onlineDot,
            { backgroundColor: online ? THEME.colors.success : THEME.colors.error }
          ]}
        />
        <Text style={styles.onlinePillText}>{online ? 'ONLINE' : 'OFFLINE'}</Text>
      </View>
    )}
  </View>
);

/**
 * Contextual Task Flow Header with back button, condensed title, subtitle, and right action.
 */
export const TaskHeader: React.FC<{
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backIcon?: keyof typeof Ionicons.glyphMap;
  rightSlot?: React.ReactNode;
}> = ({ title, subtitle, onBack, backIcon = 'arrow-back', rightSlot }) => (
  <View style={styles.taskHeader}>
    <View style={styles.taskHeaderLeft}>
      {onBack && (
        <TouchableOpacity
          style={styles.circleIconBtn}
          onPress={onBack}
          activeOpacity={0.75}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name={backIcon} size={19} color={THEME.colors.textPrimary} />
        </TouchableOpacity>
      )}
      <View style={styles.taskTitleCol}>
        <Text style={styles.taskTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.taskSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </View>
    {rightSlot ? <View style={styles.taskHeaderRight}>{rightSlot}</View> : null}
  </View>
);

export type GlassCardVariant = 'default' | 'high' | 'primary' | 'tertiary' | 'success' | 'warning' | 'error';

/**
 * Reusable Floodlight Glass Card primitive (`20px` rounded corners, `1px` specular hairline border).
 */
export const GlassCard: React.FC<{
  children: React.ReactNode;
  variant?: GlassCardVariant;
  style?: StyleProp<ViewStyle>;
}> = ({ children, variant = 'default', style }) => {
  const variantStyle =
    variant === 'high'
      ? styles.cardHigh
      : variant === 'primary'
      ? styles.cardPrimary
      : variant === 'tertiary'
      ? styles.cardTertiary
      : variant === 'success'
      ? styles.cardSuccess
      : variant === 'warning'
      ? styles.cardWarning
      : variant === 'error'
      ? styles.cardError
      : styles.cardDefault;

  return <View style={[styles.cardBase, variantStyle, style]}>{children}</View>;
};

export type StudioButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'danger' | 'ghost';

/**
 * Reusable Floodlight Action Button (`12px` rounded corners, crisp broadcast contrast).
 */
export const StudioButton: React.FC<{
  label: string;
  onPress: () => void;
  variant?: StudioButtonVariant;
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}> = ({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  compact = false,
  style,
  textStyle
}) => {
  const isDisabled = disabled || loading;
  const bgStyle =
    variant === 'primary'
      ? styles.btnPrimary
      : variant === 'tertiary'
      ? styles.btnTertiary
      : variant === 'danger'
      ? styles.btnDanger
      : variant === 'ghost'
      ? styles.btnGhost
      : styles.btnSecondary;

  const fgColor =
    variant === 'primary'
      ? THEME.colors.onPrimary
      : variant === 'tertiary'
      ? THEME.colors.onTertiaryContainer
      : variant === 'danger'
      ? THEME.colors.onErrorContainer
      : variant === 'ghost'
      ? THEME.colors.error
      : THEME.colors.textPrimary;

  return (
    <TouchableOpacity
      style={[
        styles.btnBase,
        compact && styles.btnCompact,
        bgStyle,
        isDisabled && styles.btnDisabled,
        style
      ]}
      onPress={onPress}
      disabled={isDisabled}
      activeOpacity={0.82}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fgColor} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={compact ? 15 : 18} color={fgColor} /> : null}
          <Text
            style={[
              styles.btnText,
              compact && styles.btnTextCompact,
              { color: fgColor },
              textStyle
            ]}
            numberOfLines={1}
          >
            {label}
          </Text>
        </>
      )}
    </TouchableOpacity>
  );
};

export type BadgeTone = 'primary' | 'tertiary' | 'success' | 'warning' | 'error' | 'neutral';

/**
 * Semantic status pill badge (`9999px` pill, tabular numerals).
 */
export const StatusBadge: React.FC<{
  label: string;
  tone?: BadgeTone;
  dot?: boolean;
  mono?: boolean;
  style?: StyleProp<ViewStyle>;
}> = ({ label, tone = 'neutral', dot = false, mono = false, style }) => {
  const palette: Record<BadgeTone, { bg: string; fg: string; border: string; dotColor: string }> = {
    primary: {
      bg: THEME.colors.primarySoft,
      fg: THEME.colors.primary,
      border: THEME.colors.primaryBorder,
      dotColor: THEME.colors.primary
    },
    tertiary: {
      bg: THEME.colors.tertiaryContainer,
      fg: THEME.colors.onTertiaryContainer,
      border: THEME.colors.tertiaryBorder,
      dotColor: THEME.colors.tertiary
    },
    success: {
      bg: THEME.colors.successContainer,
      fg: THEME.colors.onSuccessContainer,
      border: THEME.colors.successBorder,
      dotColor: THEME.colors.success
    },
    warning: {
      bg: THEME.colors.warningContainer,
      fg: THEME.colors.onWarningContainer,
      border: THEME.colors.warningBorder,
      dotColor: THEME.colors.warning
    },
    error: {
      bg: THEME.colors.errorContainer,
      fg: THEME.colors.onErrorContainer,
      border: THEME.colors.errorBorder,
      dotColor: THEME.colors.error
    },
    neutral: {
      bg: THEME.colors.surfaceHighest,
      fg: THEME.colors.textPrimary,
      border: THEME.colors.hairline,
      dotColor: THEME.colors.textSecondary
    }
  };

  const c = palette[tone];
  return (
    <View style={[styles.badge, { backgroundColor: c.bg, borderColor: c.border }, style]}>
      {dot ? <View style={[styles.badgeDot, { backgroundColor: c.dotColor }]} /> : null}
      <Text
        style={[
          styles.badgeText,
          mono && styles.monoText,
          { color: c.fg }
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
};

/**
 * Floating Icon-Only 4-Tab Glass Bottom Dock (Create, History, Broadcast, Settings).
 * Sliding Floodlight Yellow pill with high-contrast dark icon — zero text labels.
 */
export interface NavDockItem<T extends string> {
  id: T;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
  accessibilityLabel: string;
}

export function FloatingNavDock<T extends string>({
  items,
  activeId,
  onSelect,
  bottomInset = 0
}: {
  items: NavDockItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  bottomInset?: number;
}) {
  const activeIndex = Math.max(
    0,
    items.findIndex((i) => i.id === activeId)
  );
  const pillAnim = useRef(new Animated.Value(activeIndex)).current;
  const [trackWidth, setTrackWidth] = React.useState(0);

  useEffect(() => {
    Animated.timing(pillAnim, {
      toValue: activeIndex,
      duration: 200,
      useNativeDriver: true
    }).start();
  }, [activeIndex, pillAnim]);

  const tabWidth = trackWidth > 0 ? trackWidth / items.length : 0;
  const translateX = pillAnim.interpolate({
    inputRange: items.map((_, i) => i),
    outputRange: items.map((_, i) => i * tabWidth)
  });

  return (
    <View style={[styles.dockOuter, { bottom: Math.max(12, bottomInset + 6) }]}>
      <View
        style={styles.dockTrack}
        onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width - 8)}
      >
        {tabWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.dockActivePill,
              {
                width: tabWidth,
                transform: [{ translateX }]
              }
            ]}
          />
        )}
        {items.map((item) => {
          const isActive = item.id === activeId;
          return (
            <TouchableOpacity
              key={item.id}
              style={styles.dockTab}
              onPress={() => onSelect(item.id)}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityLabel={item.accessibilityLabel}
              accessibilityState={{ selected: isActive }}
            >
              <Ionicons
                name={isActive ? item.activeIcon : item.icon}
                size={23}
                color={isActive ? THEME.colors.onPrimary : THEME.colors.textSecondary}
              />
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Reusable Loading / Empty / Error State card (Mockup 6).
 */
export const EmptyStateCard: React.FC<{
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  message: string;
  tone?: 'neutral' | 'error' | 'tertiary';
  actionLabel?: string;
  onAction?: () => void;
}> = ({ icon, title, message, tone = 'neutral', actionLabel, onAction }) => {
  const iconColor =
    tone === 'error'
      ? THEME.colors.error
      : tone === 'tertiary'
      ? THEME.colors.tertiary
      : THEME.colors.primary;
  const iconBg =
    tone === 'error'
      ? THEME.colors.errorContainer
      : tone === 'tertiary'
      ? THEME.colors.tertiaryContainer
      : THEME.colors.surfaceHigh;

  return (
    <GlassCard variant={tone === 'error' ? 'error' : 'default'} style={styles.emptyCard}>
      <View style={[styles.emptyIconCircle, { backgroundColor: iconBg }]}>
        <Ionicons name={icon} size={26} color={iconColor} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyMessage}>{message}</Text>
      {actionLabel && onAction ? (
        <StudioButton
          label={actionLabel}
          onPress={onAction}
          variant={tone === 'error' ? 'danger' : 'primary'}
          compact
          style={{ marginTop: 8, minWidth: 150 }}
        />
      ) : null}
    </GlassCard>
  );
};

/**
 * Reusable Floodlight Glass Search Input (Mockups 2, 4, 5).
 */
export const SearchBarInput: React.FC<{
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}> = ({ value, onChangeText, placeholder = 'Search team or competition...', style }) => (
  <View style={[styles.searchBarWrap, style]}>
    <Ionicons name="search" size={17} color={THEME.colors.textMuted} />
    <TextInput
      style={styles.searchBarInput}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={THEME.colors.textMuted}
      returnKeyType="search"
      autoCorrect={false}
    />
    {value.length > 0 && (
      <TouchableOpacity
        onPress={() => onChangeText('')}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <Ionicons name="close-circle" size={17} color={THEME.colors.textSecondary} />
      </TouchableOpacity>
    )}
  </View>
);

export interface DatePillItem {
  key: string;
  label: string;
  isToday?: boolean;
}

/**
 * Reusable Horizontal Date Selector Pills (Mockups 2, 4, 5).
 * Active pill uses Floodlight Yellow (#F3E700) with #1E1C00 text.
 */
export const DatePillStrip: React.FC<{
  dates: DatePillItem[];
  selectedKey: string;
  onSelect: (key: string) => void;
  style?: StyleProp<ViewStyle>;
}> = ({ dates, selectedKey, onSelect, style }) => (
  <ScrollView
    horizontal
    showsHorizontalScrollIndicator={false}
    contentContainerStyle={styles.datePillContent}
    style={style}
  >
    {dates.map((item) => {
      const active = item.key === selectedKey;
      return (
        <TouchableOpacity
          key={item.key}
          style={[styles.datePill, active && styles.datePillActive]}
          onPress={() => onSelect(item.key)}
          activeOpacity={0.8}
        >
          <Text style={[styles.datePillText, active && styles.datePillTextActive]}>
            {item.label}
          </Text>
        </TouchableOpacity>
      );
    })}
  </ScrollView>
);

/**
 * Reusable Pulsing Loading Skeleton for Fixture Cards (Mockup 6).
 */
export const SkeletonFixtureCard: React.FC<{ count?: number }> = ({ count = 3 }) => {
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.85, duration: 850, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 850, useNativeDriver: true })
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View style={{ gap: 12 }}>
      {Array.from({ length: count }).map((_, idx) => (
        <Animated.View key={idx} style={[styles.skeletonCard, { opacity: pulse }]}>
          <View style={styles.skeletonBarSm} />
          <View style={styles.skeletonRow}>
            <View style={styles.skeletonBarTeam} />
            <View style={styles.skeletonBarVs} />
            <View style={styles.skeletonBarTeam} />
          </View>
          <View style={styles.skeletonBarMeta} />
        </Animated.View>
      ))}
    </View>
  );
};

/**
 * Reusable Uppercase Section Eyebrow (used across Studio, Broadcast, Settings).
 */
export const SectionEyebrow: React.FC<{
  label: string;
  rightLabel?: string;
  style?: StyleProp<ViewStyle>;
}> = ({ label, rightLabel, style }) => (
  <View style={[styles.eyebrowRow, style]}>
    <Text style={styles.eyebrowText}>{label}</Text>
    {rightLabel ? <Text style={styles.eyebrowRight}>{rightLabel}</Text> : null}
  </View>
);

const styles = StyleSheet.create({
  ambientContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden'
  },
  orbPrimaryTop: {
    position: 'absolute',
    top: -90,
    left: -80,
    width: 260,
    height: 260,
    borderRadius: 130,
    backgroundColor: 'rgba(243, 231, 0, 0.08)'
  },
  orbTertiaryMid: {
    position: 'absolute',
    top: 240,
    right: -100,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(134, 244, 244, 0.07)'
  },
  orbPrimaryBottom: {
    position: 'absolute',
    bottom: -90,
    left: 60,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(243, 231, 0, 0.05)'
  },
  studioHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: THEME.colors.glassHeader,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.hairlineSubtle
  },
  studioBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  studioLogoBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    overflow: 'hidden',
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center'
  },
  studioLogoImg: {
    width: 32,
    height: 32
  },
  studioBrandText: {
    fontSize: 19,
    fontWeight: '900',
    letterSpacing: 0.6,
    color: THEME.colors.textPrimary
  },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.full,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  onlineDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  onlinePillText: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textPrimary,
    letterSpacing: 0.4
  },
  taskHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: THEME.colors.glassHeader,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.hairlineSubtle,
    gap: 10
  },
  taskHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1
  },
  taskHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  circleIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center',
    justifyContent: 'center'
  },
  taskTitleCol: {
    flex: 1
  },
  taskTitle: {
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 0.4,
    color: THEME.colors.textPrimary
  },
  taskSubtitle: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.textSecondary,
    marginTop: 1
  },
  cardBase: {
    borderRadius: THEME.borderRadius.lg,
    padding: 16,
    borderWidth: 1
  },
  cardDefault: {
    backgroundColor: THEME.colors.glass,
    borderColor: THEME.colors.hairline
  },
  cardHigh: {
    backgroundColor: THEME.colors.glassHigh,
    borderColor: THEME.colors.hairline
  },
  cardPrimary: {
    backgroundColor: THEME.colors.glassHigh,
    borderColor: THEME.colors.primaryBorder
  },
  cardTertiary: {
    backgroundColor: 'rgba(0, 79, 80, 0.72)',
    borderColor: THEME.colors.tertiaryBorder
  },
  cardSuccess: {
    backgroundColor: THEME.colors.glass,
    borderColor: THEME.colors.successBorder
  },
  cardWarning: {
    backgroundColor: THEME.colors.glass,
    borderColor: THEME.colors.warningBorder
  },
  cardError: {
    backgroundColor: THEME.colors.glass,
    borderColor: THEME.colors.errorBorder
  },
  btnBase: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: THEME.borderRadius.md
  },
  btnCompact: {
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  btnPrimary: {
    backgroundColor: THEME.colors.primary
  },
  btnSecondary: {
    backgroundColor: THEME.colors.surfaceHigh,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  btnTertiary: {
    backgroundColor: THEME.colors.tertiaryContainer,
    borderWidth: 1,
    borderColor: THEME.colors.tertiaryBorder
  },
  btnDanger: {
    backgroundColor: THEME.colors.errorContainer,
    borderWidth: 1,
    borderColor: THEME.colors.errorBorder
  },
  btnGhost: {
    backgroundColor: 'transparent'
  },
  btnDisabled: {
    opacity: 0.45
  },
  btnText: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.2
  },
  btnTextCompact: {
    fontSize: 12
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: THEME.borderRadius.full,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2
  },
  monoText: {
    fontFamily: MONO_FONT
  },
  dockOuter: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 50
  },
  dockTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.tabBarBackground,
    borderWidth: 1,
    borderColor: THEME.colors.tabBarBorder,
    borderRadius: THEME.borderRadius.full,
    padding: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 14
  },
  dockActivePill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: THEME.borderRadius.full,
    backgroundColor: THEME.colors.primary
  },
  dockTab: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: THEME.borderRadius.full
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 28,
    gap: 8
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: THEME.colors.textPrimary,
    textAlign: 'center'
  },
  emptyMessage: {
    fontSize: 13,
    color: THEME.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19
  },
  searchBarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.colors.surfaceLow,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  searchBarInput: {
    flex: 1,
    color: THEME.colors.textPrimary,
    fontSize: 14,
    padding: 0
  },
  datePillContent: {
    gap: 8,
    paddingRight: 8
  },
  datePill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: THEME.borderRadius.full,
    backgroundColor: THEME.colors.glass,
    borderWidth: 1,
    borderColor: THEME.colors.hairline
  },
  datePillActive: {
    backgroundColor: THEME.colors.primary,
    borderColor: THEME.colors.primary
  },
  datePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.textSecondary
  },
  datePillTextActive: {
    color: THEME.colors.onPrimary,
    fontWeight: '800'
  },
  skeletonCard: {
    backgroundColor: THEME.colors.glass,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    borderRadius: THEME.borderRadius.lg,
    padding: 16,
    gap: 12
  },
  skeletonBarSm: {
    height: 11,
    width: 112,
    borderRadius: 6,
    backgroundColor: THEME.colors.surfaceHighest
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12
  },
  skeletonBarTeam: {
    height: 18,
    flex: 1,
    borderRadius: 6,
    backgroundColor: THEME.colors.surfaceHighest
  },
  skeletonBarVs: {
    height: 14,
    width: 32,
    borderRadius: 6,
    backgroundColor: THEME.colors.surfaceHigh
  },
  skeletonBarMeta: {
    height: 10,
    width: '60%',
    borderRadius: 5,
    backgroundColor: THEME.colors.surfaceHigh
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8
  },
  eyebrowText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    color: THEME.colors.textSecondary
  },
  eyebrowRight: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textMuted
  }
});
