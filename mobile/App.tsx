import React, { useEffect, useRef } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { NavigationContainer, NavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { AppProvider, useApp } from './src/context/AppContext';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { PassengerHomeScreen } from './src/screens/PassengerHomeScreen';
import { DriverHomeScreen } from './src/screens/DriverHomeScreen';
import { DriverJobsScreen } from './src/screens/DriverJobsScreen';
import { ActivityScreen } from './src/screens/ActivityScreen';
import { WalletScreen } from './src/screens/WalletScreen';
import { ChatScreen } from './src/screens/ChatScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { TunksGoLogo } from './src/components/TunksGoLogo';
import { GuestBanner } from './src/components/GuestBanner';
import { COLORS, FONTS } from './src/theme';

const Tab = createBottomTabNavigator();

function RootNavigator() {
  const { booting, token, isGuest, activeMode } = useApp();
  const navRef = useRef<NavigationContainerRef<any>>(null);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, any>;
      if (!navRef.current?.isReady()) return;
      if (data?.screen === 'Chat' || data?.eventType === 'chat_message') {
        navRef.current.navigate('Chat');
      } else {
        navRef.current.navigate(activeMode === 'driver' ? 'Dashboard' : 'Home');
      }
    });
    return () => sub.remove();
  }, [activeMode]);

  if (booting) {
    return (
      <View style={styles.splash}>
        <TunksGoLogo size={64} light />
        <ActivityIndicator color="#fff" style={{ marginTop: 24 }} />
      </View>
    );
  }

  if (!token && !isGuest) {
    return <OnboardingScreen />;
  }

  return (
    <View style={{ flex: 1 }}>
      <GuestBanner />
      <NavigationContainer ref={navRef}>
        {activeMode === 'driver' ? (
          <Tab.Navigator
            key="driver-tabs"
            screenOptions={({ route }) => ({
              headerShown: false,
              tabBarActiveTintColor: COLORS.primary,
              tabBarInactiveTintColor: COLORS.textMuted,
              tabBarStyle: styles.tabBar,
              tabBarLabelStyle: styles.tabLabel,
              tabBarIcon: ({ color, size }) => {
                const icons: Record<string, keyof typeof Ionicons.glyphMap> = {
                  Dashboard: 'speedometer',
                  Jobs: 'briefcase',
                  Earnings: 'wallet',
                  Chat: 'chatbubbles',
                  Profile: 'person',
                };
                return <Ionicons name={icons[route.name] || 'ellipse'} size={size} color={color} />;
              },
            })}
          >
            <Tab.Screen name="Dashboard" component={DriverHomeScreen} />
            <Tab.Screen name="Jobs" component={DriverJobsScreen} />
            <Tab.Screen name="Earnings" component={WalletScreen} />
            <Tab.Screen name="Chat" component={ChatScreen} />
            <Tab.Screen name="Profile" component={ProfileScreen} />
          </Tab.Navigator>
        ) : (
          <Tab.Navigator
            key="passenger-tabs"
            screenOptions={({ route }) => ({
              headerShown: false,
              tabBarActiveTintColor: COLORS.primary,
              tabBarInactiveTintColor: COLORS.textMuted,
              tabBarStyle: styles.tabBar,
              tabBarLabelStyle: styles.tabLabel,
              tabBarIcon: ({ color, size }) => {
                const icons: Record<string, keyof typeof Ionicons.glyphMap> = {
                  Home: 'home',
                  Activity: 'time',
                  Wallet: 'wallet',
                  Account: 'person',
                };
                return <Ionicons name={icons[route.name] || 'ellipse'} size={size} color={color} />;
              },
            })}
          >
            <Tab.Screen name="Home" component={PassengerHomeScreen} />
            <Tab.Screen name="Activity" component={ActivityScreen} />
            <Tab.Screen name="Wallet" component={WalletScreen} />
            <Tab.Screen name="Account" component={ProfileScreen} />
          </Tab.Navigator>
        )}
      </NavigationContainer>
    </View>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  if (!fontsLoaded) {
    return (
      <View style={styles.splash}>
        <TunksGoLogo size={64} light />
        <ActivityIndicator color="#fff" style={{ marginTop: 24 }} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <AppProvider>
        <RootNavigator />
      </AppProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    backgroundColor: '#FFFFFF',
    borderTopColor: COLORS.border,
    height: 62,
    paddingBottom: 8,
    paddingTop: 6,
  },
  tabLabel: {
    fontFamily: FONTS.semiBold,
    fontSize: 11,
  },
});
