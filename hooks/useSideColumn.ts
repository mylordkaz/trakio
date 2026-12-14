import { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  addOcclusionRegionListener,
  getOcclusionRegions,
  type OcclusionRegion,
} from '@/modules/duo-layout';

export type SideColumn = {
  width: number;
  // First point below the sensor cluster, measured from the top of the screen.
  top: number;
  // Horizontal center of the sensor cluster, so buttons line up with the system icons.
  centerX: number;
};

type Cluster = { top: number; centerX: number };

// Used only when the system reports no occlusion region inside the column.
const FALLBACK_CLEAR_TOP = 160;

function clusterFor(regions: OcclusionRegion[], width: number, columnWidth: number): Cluster {
  const columnLeft = width - columnWidth;
  const inColumn = regions.filter((region) => region.x + region.width > columnLeft);
  if (inColumn.length === 0) {
    return { top: FALLBACK_CLEAR_TOP, centerX: columnLeft + columnWidth / 2 };
  }
  // The system icons are centered on the camera cutout, the narrowest
  // region. The wider status-column region is offset from it.
  const camera = inColumn.reduce((narrowest, region) =>
    region.width < narrowest.width ? region : narrowest,
  );
  return {
    top: Math.max(...inColumn.map((region) => region.y + region.height)),
    centerX: camera.x + camera.marginLeft + (camera.width - camera.marginLeft - camera.marginRight) / 2,
  };
}

// Non-null only on devices whose portrait safe area has a trailing inset
// (iPhone Duo). Normal iPhones report 0 there and always get null.
export function useSideColumn(): SideColumn | null {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [cluster, setCluster] = useState<Cluster | null>(null);
  const columnWidth = insets.right;

  useEffect(() => {
    if (columnWidth <= 0) return;
    let cancelled = false;
    const apply = (regions: OcclusionRegion[]) => setCluster(clusterFor(regions, width, columnWidth));
    void getOcclusionRegions().then((regions) => {
      if (!cancelled) apply(regions);
    });
    // The cluster grows during a Live Activity; the buttons follow it.
    const subscription = addOcclusionRegionListener(apply);
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [columnWidth, width, height]);

  if (columnWidth <= 0 || cluster === null) return null;
  return { width: columnWidth, top: cluster.top, centerX: cluster.centerX };
}
