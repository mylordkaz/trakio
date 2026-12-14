import * as ScreenOrientation from 'expo-screen-orientation';
import type { HingeState } from '@/modules/duo-layout';

let hingeOpen = false;
let recordingActive = false;

// Phones stay portrait. The recording screen may rotate, and an open
// foldable shows its inner display, which follows how the device is held.
function applyOrientationPolicy(): Promise<void> {
  return hingeOpen || recordingActive
    ? ScreenOrientation.unlockAsync()
    : ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
}

export function setHingeState(state: HingeState): Promise<void> {
  hingeOpen = state.available && (state.status === 'partiallyOpen' || state.status === 'fullyOpen');
  return applyOrientationPolicy();
}

export function setRecordingOrientation(active: boolean): Promise<void> {
  recordingActive = active;
  return applyOrientationPolicy();
}
