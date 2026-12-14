import type { ReactNode } from 'react';
import { Text, Image, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { type AnimatedStyle } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useT } from '@/hooks/useT';

type Props = {
  onLayout?: (event: LayoutChangeEvent) => void;
  // Animated styles for the landing screen's reveal; static elsewhere.
  containerStyle?: StyleProp<AnimatedStyle<ViewStyle>>;
  logoStyle?: StyleProp<AnimatedStyle<ViewStyle>>;
  textStyle?: StyleProp<AnimatedStyle<ViewStyle>>;
  children?: ReactNode;
};

// The Trakio mark on its gradient, filling its container.
export default function BrandPanel({ onLayout, containerStyle, logoStyle, textStyle, children }: Props) {
  const t = useT();

  return (
    <LinearGradient
      colors={['#0d2233', '#0b1f30', '#0a1a28']}
      locations={[0, 0.5, 1]}
      start={{ x: 0.15, y: 0 }}
      end={{ x: 0.85, y: 1 }}
      onLayout={onLayout}
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
    >
      {children}
      <Animated.View style={[{ alignItems: 'center' }, containerStyle]}>
        <Animated.View style={logoStyle}>
          <Image
            source={require('../assets/images/icon.png')}
            style={{ width: 120, height: 120, borderRadius: 28 }}
            resizeMode="contain"
          />
        </Animated.View>

        <Animated.View style={[{ alignItems: 'center', marginTop: 24 }, textStyle]}>
          <Text
            style={{
              fontSize: 42,
              fontWeight: '700',
              fontStyle: 'italic',
              letterSpacing: 1,
              color: '#ffffff',
              textShadowColor: 'rgba(20,160,180,0.4)',
              textShadowOffset: { width: 0, height: 0 },
              textShadowRadius: 16,
            }}
          >
            {t('home.title')}
          </Text>

          <Text
            style={{
              marginTop: 8,
              fontSize: 13,
              fontWeight: '500',
              letterSpacing: 3,
              textTransform: 'uppercase',
              color: 'rgba(255,255,255,0.4)',
            }}
          >
            {t('home.subtitle')}
          </Text>

          <LinearGradient
            colors={['#14b8c8', '#0ea5e9']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ width: 60, height: 3, borderRadius: 1.5, marginTop: 20 }}
          />
        </Animated.View>
      </Animated.View>
    </LinearGradient>
  );
}
