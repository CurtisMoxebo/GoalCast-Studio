import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  Animated,
  Easing,
  Dimensions
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { THEME } from '../constants/theme';
import { MONO_FONT } from './ui/FloodlightUI';

const { width } = Dimensions.get('window');

interface AppInitialLoadingScreenProps {
  onFinish: () => void;
  minDurationMs?: number;
}

const STARTUP_STAGES = [
  'Initializing GoalCast Studio...',
  'Connecting to live football engine...',
  'Syncing global fixtures & crests...',
  'Calibrating AI prediction models...',
  'Welcome to Studio'
];

export const AppInitialLoadingScreen: React.FC<AppInitialLoadingScreenProps> = ({
  onFinish,
  minDurationMs = 2000
}) => {
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const scaleAnim = useRef(new Animated.Value(0.85)).current;
  const pulseAnim = useRef(new Animated.Value(0.4)).current;
  const glowAnim = useRef(new Animated.Value(0.6)).current;
  const progressAnim = useRef(new Animated.Value(0)).current;

  const [stageIndex, setStageIndex] = useState(0);
  const [isFadingOut, setIsFadingOut] = useState(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  useEffect(() => {
    // Hide native splash once React component has mounted
    SplashScreen.hideAsync().catch(() => {});

    // 1. Entrance zoom for logo
    Animated.spring(scaleAnim, {
      toValue: 1,
      tension: 40,
      friction: 7,
      useNativeDriver: true
    }).start();

    // 2. Ambient neon glow pulse
    const glowLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(glowAnim, {
          toValue: 1,
          duration: 1200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        }),
        Animated.timing(glowAnim, {
          toValue: 0.5,
          duration: 1200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        })
      ])
    );
    glowLoop.start();

    // 3. Shimmer pulse loop
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.9,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.4,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        })
      ])
    );
    pulseLoop.start();

    // 4. Progress bar fill
    Animated.timing(progressAnim, {
      toValue: 1,
      duration: minDurationMs - 300,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1),
      useNativeDriver: false
    }).start();

    // 5. Sequence through startup stages
    const stageDuration = (minDurationMs - 400) / (STARTUP_STAGES.length - 1);
    const intervals: NodeJS.Timeout[] = [];

    for (let i = 1; i < STARTUP_STAGES.length; i++) {
      const timeout = setTimeout(() => {
        setStageIndex(i);
      }, i * stageDuration);
      intervals.push(timeout);
    }

    // 6. Complete and fade out
    const finishTimeout = setTimeout(() => {
      setIsFadingOut(true);
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 350,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true
      }).start(() => {
        onFinishRef.current();
      });
    }, minDurationMs);

    return () => {
      glowLoop.stop();
      pulseLoop.stop();
      intervals.forEach(clearTimeout);
      clearTimeout(finishTimeout);
    };
  }, [fadeAnim, scaleAnim, glowAnim, pulseAnim, progressAnim, minDurationMs]);

  const progressBarWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%']
  });

  return (
    <Animated.View
      pointerEvents={isFadingOut ? 'none' : 'auto'}
      style={[styles.container, { opacity: fadeAnim }]}
    >
      <StatusBar style="light" />

      {/* Drifting Floodlight Ambient Orbs (Mockup 0) */}
      <Animated.View
        style={[
          styles.ambientOrbSuccess,
          {
            opacity: glowAnim,
            transform: [{ scale: glowAnim.interpolate({ inputRange: [0.5, 1], outputRange: [0.95, 1.12] }) }]
          }
        ]}
      />
      <Animated.View
        style={[
          styles.ambientOrbPrimary,
          {
            opacity: glowAnim,
            transform: [{ scale: glowAnim.interpolate({ inputRange: [0.5, 1], outputRange: [1.08, 0.94] }) }]
          }
        ]}
      />
      <View style={styles.ambientOrbTertiary} />

      {/* Center Animated Glass Splash Icon (Mockup 0) */}
      <View style={styles.content}>
        <Animated.View
          style={[
            styles.iconStage,
            {
              transform: [
                { scale: scaleAnim },
                {
                  translateY: glowAnim.interpolate({
                    inputRange: [0.5, 1],
                    outputRange: [0, -7]
                  })
                }
              ]
            }
          ]}
        >
          <Animated.View
            style={[
              styles.haloRing,
              {
                opacity: pulseAnim,
                transform: [
                  {
                    scale: pulseAnim.interpolate({
                      inputRange: [0.4, 0.9],
                      outputRange: [0.98, 1.07]
                    })
                  }
                ]
              }
            ]}
          />
          <View style={styles.glassIconFrame}>
            <Image
              source={require('../../assets/splash-icon.png')}
              style={styles.logoImage}
              resizeMode="contain"
            />
          </View>
        </Animated.View>
      </View>

      {/* Bottom Floodlight Progress & Studio Status */}
      <View style={styles.footer}>
        <View style={styles.progressSection}>
          <View style={styles.progressBarTrack}>
            <Animated.View style={[styles.progressBarFill, { width: progressBarWidth }]} />
          </View>
          <View style={styles.statusRow}>
            <Animated.View style={[styles.statusLiveDot, { opacity: pulseAnim }]} />
            <Text style={styles.statusText}>{STARTUP_STAGES[stageIndex]}</Text>
          </View>
        </View>
        <Text style={styles.footerVersion}>GOALCAST STUDIO · v1.0.0</Text>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: THEME.colors.surface,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 52,
    paddingHorizontal: 20,
    zIndex: 9999
  },
  ambientOrbSuccess: {
    position: 'absolute',
    top: -80,
    left: -70,
    width: width * 0.8,
    height: width * 0.8,
    borderRadius: (width * 0.8) / 2,
    backgroundColor: 'rgba(74, 222, 128, 0.12)'
  },
  ambientOrbPrimary: {
    position: 'absolute',
    top: '32%',
    right: -90,
    width: width * 0.8,
    height: width * 0.8,
    borderRadius: (width * 0.8) / 2,
    backgroundColor: 'rgba(243, 231, 0, 0.11)'
  },
  ambientOrbTertiary: {
    position: 'absolute',
    bottom: -80,
    left: '20%',
    width: width * 0.72,
    height: width * 0.72,
    borderRadius: (width * 0.72) / 2,
    backgroundColor: 'rgba(134, 244, 244, 0.10)'
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%'
  },
  iconStage: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative'
  },
  haloRing: {
    position: 'absolute',
    width: 224,
    height: 224,
    borderRadius: 30,
    borderWidth: 2,
    borderColor: 'rgba(74, 222, 128, 0.4)'
  },
  glassIconFrame: {
    width: 196,
    height: 196,
    borderRadius: 24,
    backgroundColor: THEME.colors.glass,
    borderWidth: 1,
    borderColor: THEME.colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.55,
    shadowRadius: 28,
    elevation: 16
  },
  logoImage: {
    width: 168,
    height: 168,
    borderRadius: 18
  },
  progressSection: {
    width: '100%',
    maxWidth: 280,
    alignItems: 'center',
    marginBottom: 14
  },
  progressBarTrack: {
    width: '100%',
    height: 5,
    backgroundColor: THEME.colors.surfaceHighest,
    borderRadius: THEME.borderRadius.full,
    overflow: 'hidden',
    marginBottom: 12
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.borderRadius.full
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  },
  statusLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: THEME.colors.success,
    marginRight: 8
  },
  statusText: {
    color: THEME.colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2
  },
  footer: {
    width: '100%',
    alignItems: 'center',
    paddingBottom: 8
  },
  footerVersion: {
    fontFamily: MONO_FONT,
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1
  }
});
