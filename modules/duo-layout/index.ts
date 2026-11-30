import { requireOptionalNativeModule } from 'expo-modules-core';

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

type DuoLayoutNativeModule = {
  getOcclusionRegions(): Promise<OcclusionRegion[]>;
};

const DuoLayout = requireOptionalNativeModule<DuoLayoutNativeModule>('DuoLayout');

export function getOcclusionRegions(): Promise<OcclusionRegion[]> {
  return DuoLayout ? DuoLayout.getOcclusionRegions() : Promise.resolve([]);
}
