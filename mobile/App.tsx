import React, { useState, Component, ErrorInfo, ReactNode } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Platform,
  StatusBar as RNStatusBar
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { THEME } from './src/constants/theme';
import { AmbientBackdrop, FloatingNavDock, NavDockItem } from './src/components/ui/FloodlightUI';
import { GamesScreen } from './src/screens/GamesScreen';
import { PostScreen } from './src/screens/PostScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { LiveTvScreen } from './src/screens/LiveTvScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { AppInitialLoadingScreen } from './src/components/AppInitialLoadingScreen';
import { cloudSettingsStore } from './src/services/cloudSettingsStore';
import { ensureNotificationPermissions } from './src/services/backgroundTaskService';
import * as SplashScreen from 'expo-splash-screen';

// Keep the native splash screen visible while JS bundle initializes
SplashScreen.preventAutoHideAsync().catch(() => {});

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[GoalCast ErrorBoundary]', error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorContainer}>
          <ScrollView contentContainerStyle={styles.errorContent}>
            <Text style={styles.errorIcon}>⚠️</Text>
            <Text style={styles.errorTitle}>Something went wrong</Text>
            <Text style={styles.errorMessage}>{this.state.error?.message || 'Unknown error'}</Text>
            <TouchableOpacity style={styles.retryButton} onPress={this.handleReset}>
              <Text style={styles.retryButtonText}>🔄 Reload Studio</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      );
    }
    return this.props.children;
  }
}

type Tab = 'GAMES' | 'HISTORY' | 'LIVE_TV' | 'POST' | 'SETTINGS';

const NAV_DOCK_ITEMS: NavDockItem<Tab>[] = [
  {
    id: 'GAMES',
    icon: 'film-outline',
    activeIcon: 'film',
    accessibilityLabel: 'Create'
  },
  {
    id: 'HISTORY',
    icon: 'time-outline',
    activeIcon: 'time',
    accessibilityLabel: 'History'
  },
  {
    id: 'LIVE_TV',
    icon: 'tv-outline',
    activeIcon: 'tv',
    accessibilityLabel: 'Live TV'
  },
  {
    id: 'POST',
    icon: 'megaphone-outline',
    activeIcon: 'megaphone',
    accessibilityLabel: 'Broadcast'
  },
  {
    id: 'SETTINGS',
    icon: 'options-outline',
    activeIcon: 'options',
    accessibilityLabel: 'Settings'
  }
];

function MainApp() {
  const [currentTab, setCurrentTab] = useState<Tab>('GAMES');
  const [visitedTabs, setVisitedTabs] = useState<Record<Tab, boolean>>({
    GAMES: true,
    HISTORY: false,
    LIVE_TV: false,
    POST: false,
    SETTINGS: false
  });
  const [isNavDockHidden, setIsNavDockHidden] = useState(false);

  React.useEffect(() => {
    cloudSettingsStore.load().catch(() => {});
    ensureNotificationPermissions().catch(() => {});
  }, []);
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? RNStatusBar.currentHeight || 28 : 0
  );

  return (
    <View style={[styles.container, { paddingTop: topInset }]}>
      <StatusBar style="light" />
      <AmbientBackdrop />

      {/* Main Screen Content (lazy-mount secondary tabs on first visit to keep startup instant) */}
      <View style={styles.content}>
        <View style={[styles.tabContent, currentTab !== 'GAMES' && styles.hiddenTab]}>
          <GamesScreen onFocusFlowChange={setIsNavDockHidden} />
        </View>
        {visitedTabs.HISTORY ? (
          <View style={[styles.tabContent, currentTab !== 'HISTORY' && styles.hiddenTab]}>
            <HistoryScreen onFocusFlowChange={setIsNavDockHidden} />
          </View>
        ) : null}
        {visitedTabs.LIVE_TV ? (
          <View style={[styles.tabContent, currentTab !== 'LIVE_TV' && styles.hiddenTab]}>
            <LiveTvScreen
              isActive={currentTab === 'LIVE_TV'}
              onFocusFlowChange={setIsNavDockHidden}
            />
          </View>
        ) : null}
        {visitedTabs.POST ? (
          <View style={[styles.tabContent, currentTab !== 'POST' && styles.hiddenTab]}>
            <PostScreen />
          </View>
        ) : null}
        {visitedTabs.SETTINGS ? (
          <View style={[styles.tabContent, currentTab !== 'SETTINGS' && styles.hiddenTab]}>
            <SettingsScreen />
          </View>
        ) : null}
      </View>

      {/* Floating Icon-Only Glass Bottom Dock */}
      {!isNavDockHidden && (
        <FloatingNavDock
          items={NAV_DOCK_ITEMS}
          activeId={currentTab}
          onSelect={(tab) => {
            setIsNavDockHidden(false);
            setVisitedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
            setCurrentTab(tab);
          }}
          bottomInset={insets.bottom}
        />
      )}
    </View>
  );
}

export default function App() {
  const [isAppReady, setIsAppReady] = useState(false);

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <MainApp />
        {!isAppReady && (
          <AppInitialLoadingScreen onFinish={() => setIsAppReady(true)} />
        )}
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background
  },
  content: {
    flex: 1
  },
  tabContent: {
    flex: 1
  },
  hiddenTab: {
    display: 'none'
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: THEME.colors.tabBarBackground,
    borderTopWidth: 1,
    borderColor: THEME.colors.tabBarBorder,
    alignItems: 'center',
    justifyContent: 'space-around'
  },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    flex: 1
  },
  tabIcon: {
    fontSize: 20,
    marginBottom: 2
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.textMuted
  },
  tabLabelActive: {
    color: THEME.colors.primary,
    fontWeight: 'bold'
  },
  errorContainer: {
    flex: 1,
    backgroundColor: THEME.colors.background
  },
  errorContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24
  },
  errorIcon: {
    fontSize: 48,
    marginBottom: 16
  },
  errorTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#ffffff',
    marginBottom: 12
  },
  errorMessage: {
    fontSize: 14,
    color: '#f87171',
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 20
  },
  retryButton: {
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: THEME.borderRadius.md
  },
  retryButtonText: {
    color: THEME.colors.onPrimary,
    fontWeight: 'bold',
    fontSize: 15
  }
});
