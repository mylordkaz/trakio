import '../global.css';
import { useEffect, useRef } from 'react';
import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { Storage } from 'expo-sqlite/kv-store';
import { DatabaseProvider } from '@/db';
import { MenuProvider } from '@/contexts/MenuContext';
import { ExternalGpsProvider } from '@/contexts/ExternalGpsContext';
import { EntitlementProvider } from '@/contexts/EntitlementContext';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useAppUpdatePrompt } from '@/hooks/useAppUpdatePrompt';
import i18n from '@/i18n';
import { getOrCreatePublisherIdSync } from '@/services/publisher-id';
import { addHingeListener, startHingeUpdates } from '@/modules/duo-layout';
import { setHingeState } from '@/utils/orientationPolicy';

SplashScreen.preventAutoHideAsync();

// Apply persisted preferences synchronously before first render
const storedAppearance = Storage.getItemSync('appearance_mode');
const initialAppearance: 'light' | 'dark' | 'system' =
  storedAppearance === 'light' || storedAppearance === 'dark' || storedAppearance === 'system'
    ? storedAppearance
    : 'dark';

const storedLocale = Storage.getItemSync('locale');
if (storedLocale) {
  i18n.locale = storedLocale;
}

// Ensure the local leaderboard publisher id exists for future share requests.
getOrCreatePublisherIdSync();

export default function RootLayout() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const pathname = usePathname();
  const screenBackground = colorScheme === 'dark' ? '#18181b' : '#fafafa';
  const hasAppliedInitialAppearance = useRef(false);
  const isRecording = pathname.includes('/record/recording');
  const canPromptForUpdate = pathname !== '/' && !isRecording;

  useAppUpdatePrompt(canPromptForUpdate);

  useEffect(() => {
    if (hasAppliedInitialAppearance.current) {
      return;
    }

    hasAppliedInitialAppearance.current = true;
    setColorScheme(initialAppearance);
  }, [setColorScheme]);

  useEffect(() => {
    const subscription = addHingeListener((state) => {
      void setHingeState(state);
    });
    void startHingeUpdates().then((state) => setHingeState(state));
    return () => subscription?.remove();
  }, []);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(screenBackground);
  }, [screenBackground]);

  return (
    <DatabaseProvider>
      <EntitlementProvider>
        <ExternalGpsProvider>
          <MenuProvider>
            <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: screenBackground },
              }}
            >
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="index" options={{ animation: 'fade' }} />
              <Stack.Screen name="profile" />
              <Stack.Screen name="pro" />
              <Stack.Screen name="feedback" />
              <Stack.Screen name="terms" />
              <Stack.Screen name="privacy" />
              <Stack.Screen name="data-licenses" />
            </Stack>
          </MenuProvider>
        </ExternalGpsProvider>
      </EntitlementProvider>
    </DatabaseProvider>
  );
}
