import { useWindowDimensions } from 'react-native';

// Wider than any phone held portrait; the unfolded iPhone Duo inner display
// (669 × 951 pt) qualifies in both orientations.
const WIDE_LAYOUT_MIN_WIDTH = 600;

export function useWideLayout(): boolean {
  return useWindowDimensions().width >= WIDE_LAYOUT_MIN_WIDTH;
}
