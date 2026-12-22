import { useWindowDimensions } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';

export type SplitLayout = 'row' | 'column';

// Larger than any phone's short side; the unfolded iPhone Duo inner display
// (669 × 951 pt) qualifies in both orientations.
const SPLIT_MIN_SIDE = 600;

// Two panes side by side in landscape and stacked in portrait, so neither
// crosses a foldable's hinge. Null on every window too small to split.
export function useSplitLayout(): SplitLayout | null {
  const { width, height } = useWindowDimensions();
  if (Math.min(width, height) < SPLIT_MIN_SIDE) return null;
  return width >= height ? 'row' : 'column';
}

// Each pane keeps the window insets except on the edge it shares with the
// other pane.
export function leadingPaneInsets(insets: EdgeInsets, split: SplitLayout): EdgeInsets {
  return split === 'row' ? { ...insets, right: 0 } : { ...insets, bottom: 0 };
}

export function trailingPaneInsets(insets: EdgeInsets, split: SplitLayout): EdgeInsets {
  return split === 'row' ? { ...insets, left: 0 } : { ...insets, top: 0 };
}
