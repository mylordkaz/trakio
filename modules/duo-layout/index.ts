import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

export type OcclusionRegion = {
  // Frame in root-view points, margins included.
  x: number;
  y: number;
  width: number;
  height: number;
  marginTop: number;
  marginLeft: number;
  marginBottom: number;
  marginRight: number;
};

export type HingeStatus = 'unknown' | 'closed' | 'partiallyOpen' | 'fullyOpen';

export type HingeState = {
  // False on every device without a hinge.
  available: boolean;
  status: HingeStatus;
};

type DuoLayoutEvents = {
  onHingeChange(state: HingeState): void;
  onReservedRegionsChange(event: { regions: OcclusionRegion[] }): void;
};

type DuoLayoutNativeModule = {
  getOcclusionRegions(): Promise<OcclusionRegion[]>;
  startHingeUpdates(): Promise<HingeState>;
  addListener<EventName extends keyof DuoLayoutEvents>(
    eventName: EventName,
    listener: DuoLayoutEvents[EventName],
  ): EventSubscription;
};

const NO_HINGE: HingeState = { available: false, status: 'unknown' };

const DuoLayout = requireOptionalNativeModule<DuoLayoutNativeModule>('DuoLayout');

export function getOcclusionRegions(): Promise<OcclusionRegion[]> {
  return DuoLayout ? DuoLayout.getOcclusionRegions() : Promise.resolve([]);
}

export function startHingeUpdates(): Promise<HingeState> {
  return DuoLayout ? DuoLayout.startHingeUpdates() : Promise.resolve(NO_HINGE);
}

export function addHingeListener(listener: (state: HingeState) => void): EventSubscription | null {
  return DuoLayout ? DuoLayout.addListener('onHingeChange', listener) : null;
}

// Fires with the full active list whenever an occlusion region appears,
// disappears or moves, e.g. the Dynamic Island expanding for a Live Activity.
export function addOcclusionRegionListener(
  listener: (regions: OcclusionRegion[]) => void,
): EventSubscription | null {
  return DuoLayout
    ? DuoLayout.addListener('onReservedRegionsChange', (event) => listener(event.regions))
    : null;
}
