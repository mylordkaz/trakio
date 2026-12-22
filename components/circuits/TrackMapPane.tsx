import { useEffect, useState } from "react";
import { useSQLiteContext } from "expo-sqlite";
import type { TrackDetail } from "@/db";
import { getTrackById } from "@/db";
import TrackMap from "@/components/circuits/TrackMap";
import BrandPanel from "@/components/BrandPanel";

type Props = {
  trackId: string | null;
};

// The map of one track, filling its container. The caller keys it by track
// id so the map re-centres on a change instead of keeping the old region.
export default function TrackMapPane({ trackId }: Props) {
  const db = useSQLiteContext();
  const [circuit, setCircuit] = useState<TrackDetail | null>(null);

  useEffect(() => {
    if (!trackId) return;
    let cancelled = false;
    void getTrackById(db, trackId)
      .then((track) => {
        if (!cancelled) setCircuit(track);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [db, trackId]);

  if (!trackId || !circuit) {
    return <BrandPanel />;
  }

  return <TrackMap circuit={circuit} />;
}
