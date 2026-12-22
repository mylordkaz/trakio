import { useCallback } from 'react';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withDelay,
  Easing,
} from 'react-native-reanimated';
import BrandPanel from '@/components/BrandPanel';

const LANDING_DURATION_MS = 2500;

export default function LandingScreen() {
  const router = useRouter();
  const logoOpacity = useSharedValue(0);
  const textOpacity = useSharedValue(0);
  const contentScale = useSharedValue(0.95);

  const onReady = useCallback(() => {
    SplashScreen.hideAsync();

    const ease = Easing.out(Easing.ease);
    logoOpacity.set(withDelay(100, withTiming(1, { duration: 600, easing: ease })));
    contentScale.set(withDelay(100, withTiming(1, { duration: 800, easing: ease })));
    textOpacity.set(withDelay(400, withTiming(1, { duration: 600, easing: ease })));

    const timer = setTimeout(() => {
      router.replace('/(tabs)/record');
    }, LANDING_DURATION_MS);

    return () => clearTimeout(timer);
  }, [contentScale, logoOpacity, router, textOpacity]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: contentScale.value }],
  }));

  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
  }));

  const textStyle = useAnimatedStyle(() => ({
    opacity: textOpacity.value,
  }));

  return (
    <BrandPanel
      onLayout={onReady}
      containerStyle={containerStyle}
      logoStyle={logoStyle}
      textStyle={textStyle}
    >
      <StatusBar style="light" />
    </BrandPanel>
  );
}
