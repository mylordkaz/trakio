import type { EdgeInsets } from 'react-native-safe-area-context';

// Keeps content inside the side safe areas (the iPhone Duo sensor column).
export function sideInsets(insets: EdgeInsets) {
  return { paddingLeft: insets.left, paddingRight: insets.right };
}

// Lets a full-bleed header pull back out of sideInsets() while its own
// content stays padded away from the edges.
export function bleedSides(insets: EdgeInsets, padding: number) {
  return {
    marginLeft: -insets.left,
    marginRight: -insets.right,
    paddingLeft: insets.left + padding,
    paddingRight: insets.right + padding,
  };
}
