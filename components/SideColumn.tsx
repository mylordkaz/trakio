import type { ReactNode } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import type { SideColumn as SideColumnLayout } from '@/hooks/useSideColumn';

const BUTTON_SIZE = 44;

export function SideColumn({ column, children }: { column: SideColumnLayout; children: ReactNode }) {
  const { width } = useWindowDimensions();

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: column.top,
        // Measured from the right edge: a pane in a split layout shares that
        // edge with the window, its left edge it does not.
        right: width - column.centerX - BUTTON_SIZE / 2,
        width: BUTTON_SIZE,
        alignItems: 'center',
        gap: 12,
        paddingTop: 8,
      }}
    >
      {children}
    </View>
  );
}

export function SideColumnButton({
  onPress,
  accessibilityLabel,
  accessibilityState,
  children,
}: {
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityState?: { selected?: boolean };
  children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
      style={{ width: BUTTON_SIZE, height: BUTTON_SIZE }}
      className="items-center justify-center rounded-full bg-zinc-200/80 dark:bg-white/10 border border-zinc-300/60 dark:border-white/10"
    >
      {children}
    </Pressable>
  );
}
