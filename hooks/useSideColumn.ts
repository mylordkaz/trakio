import { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getOcclusionRegions } from '@/modules/duo-layout';

export type SideColumn = {
  width: number;
  // First point below the sensor cluster, measured from the top of the screen.
  top: number;
  // Horizontal center of the sensor cluster, so buttons line up with the system icons.
  centerX: number;
};

// Used only when the system reports no occlusion region inside the column.
const FALLBACK_CLEAR_TOP = 160;

// Non-null only on devices whose portrait safe area has a trailing inset
// (iPhone Duo). Normal iPhones report 0 there and always get null.
export function useSideColumn(): SideColumn | null {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [cluster, setCluster] = useState<{ top: number; centerX: number } | null>(null);
  const columnWidth = insets.right;

  useEffect(() => {
    if (columnWidth <= 0) return;
    let cancelled = false;
    void getOcclusionRegions().then((regions) => {
      if (cancelled) return;
      const columnLeft = width - columnWidth;
      const inColumn = regions.filter((region) => region.x + region.width > columnLeft);
      if (inColumn.length === 0) {
        setCluster({ top: FALLBACK_CLEAR_TOP, centerX: columnLeft + columnWidth / 2 });
        return;
      }
      // The system icons are centered on the camera cutout, the narrowest
      // region. The wider status-column region is offset from it.
      const camera = inColumn.reduce((narrowest, region) =>
        region.width < narrowest.width ? region : narrowest,
      );
      setCluster({
        top: Math.max(...inColumn.map((region) => region.y + region.height)),
        centerX: camera.x + camera.marginLeft + (camera.width - camera.marginLeft - camera.marginRight) / 2,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [columnWidth, width, height]);

  if (columnWidth <= 0 || cluster === null) return null;
  return { width: columnWidth, top: cluster.top, centerX: cluster.centerX };
}
