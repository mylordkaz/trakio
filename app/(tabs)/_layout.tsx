import { Tabs, useIsFocused } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '@/hooks/useT';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useMenu } from '@/contexts/MenuContext';
import MenuDrawer from '@/components/MenuDrawer';

function UnmountOnBlur({ children }: { children: React.ReactNode }) {
  const isFocused = useIsFocused();

  if (!isFocused) {
    return null;
  }

  return <>{children}</>;
}

function TabsNavigator() {
  const t = useT();
  const { colorScheme } = useColorScheme();
  const { locale } = useMenu();
  const isDark = colorScheme === 'dark';

  return (
    <>
      <Tabs
        screenLayout={({ children }) => <UnmountOnBlur>{children}</UnmountOnBlur>}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: isDark ? '#18181b' : '#fafafa' },
          tabBarStyle: {
            backgroundColor: isDark ? '#18181b' : '#ffffff',
            borderTopColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)',
          },
          tabBarInactiveTintColor: isDark ? '#a1a1aa' : '#71717a',
        }}
      >
        <Tabs.Screen
          name="circuits"
          options={{
            tabBarLabel: t('circuits.header', { locale }),
            tabBarActiveTintColor: '#0ea5e9',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="map-outline" size={size} color={typeof color === 'string' ? color : undefined} />
            ),
          }}
        />
        <Tabs.Screen
          name="record"
          options={{
            tabBarLabel: t('tabs.record', { locale }),
            tabBarActiveTintColor: '#10b981',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="radio-button-on" size={size} color={typeof color === 'string' ? color : undefined} />
            ),
          }}
        />
        <Tabs.Screen
          name="sessions"
          options={{
            tabBarLabel: t('sessions.header', { locale }),
            tabBarActiveTintColor: '#8b5cf6',
            tabBarIcon: ({ color, size }) => (
              <Ionicons name="timer-outline" size={size} color={typeof color === 'string' ? color : undefined} />
            ),
          }}
        />
      </Tabs>
      <MenuDrawer />
    </>
  );
}

export default function TabsLayout() {
  return <TabsNavigator />;
}
