import { useMemo, useState } from "react";
import { View, Text, Pressable, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import MapView, {
  Polygon,
  Polyline,
  PROVIDER_GOOGLE,
  type MapStyleElement,
} from "react-native-maps";
import { SCHEMATIC_MAP_STYLE } from "@/constants/mapStyle";
import { buildTrackRibbon } from "@/utils/trackRibbon";
import { useT } from "@/hooks/useT";
import type { Coordinate, TrackDetail } from "@/db";

function getMapLatitudeDelta(lengthMeters: number | null) {
  if (!lengthMeters) {
    return 0.0035;
  }

  return Math.min(Math.max(lengthMeters / 450000, 0.0015), 0.0055);
}

// Margin between the track's own bounds and the edges of the map card.
const MAP_BOUNDS_PADDING = 1.25;

function getPathRegion(path: Coordinate[] | null) {
  if (!path || path.length < 2) {
    return null;
  }

  let minLatitude = path[0].latitude;
  let maxLatitude = path[0].latitude;
  let minLongitude = path[0].longitude;
  let maxLongitude = path[0].longitude;

  for (const point of path) {
    minLatitude = Math.min(minLatitude, point.latitude);
    maxLatitude = Math.max(maxLatitude, point.latitude);
    minLongitude = Math.min(minLongitude, point.longitude);
    maxLongitude = Math.max(maxLongitude, point.longitude);
  }

  return {
    latitude: (minLatitude + maxLatitude) / 2,
    longitude: (minLongitude + maxLongitude) / 2,
    latitudeDelta:
      Math.max(maxLatitude - minLatitude, 0.0005) * MAP_BOUNDS_PADDING,
    longitudeDelta:
      Math.max(maxLongitude - minLongitude, 0.0005) * MAP_BOUNDS_PADDING,
  };
}

type Props = {
  circuit: TrackDetail | null;
};

// Fills its container; the container sets the size and clipping.
export default function TrackMap({ circuit }: Props) {
  const t = useT();
  const [isSchematic, setIsSchematic] = useState(false);
  // A point-to-point layout has two of these, so they are filtered rather
  // than found: drawing only the first would hide the finish line.
  const runBoundaryLines =
    circuit?.timingLines.filter(
      (timingLine) =>
        timingLine.type === "start_finish" ||
        timingLine.type === "start" ||
        timingLine.type === "finish",
    ) ?? [];
  const sectorLines =
    circuit?.timingLines.filter((timingLine) => timingLine.type === "sector") ??
    [];
  const trackPath = circuit?.path ?? null;
  const trackWidthMeters = circuit?.pathWidthMeters ?? undefined;
  const trackRibbon = useMemo(
    () => buildTrackRibbon(trackPath, trackWidthMeters),
    [trackPath, trackWidthMeters],
  );
  const mapLatitudeDelta = getMapLatitudeDelta(circuit?.lengthMeters ?? null);
  const mapRegion =
    getPathRegion(trackPath) ??
    (circuit?.centerLatitude && circuit?.centerLongitude
      ? {
          latitude: circuit.centerLatitude,
          longitude: circuit.centerLongitude,
          latitudeDelta: mapLatitudeDelta,
          longitudeDelta: mapLatitudeDelta * 1.25,
        }
      : null);

  return (
    <View className="flex-1">
      {mapRegion ? (
        <>
          <MapView
            provider={PROVIDER_GOOGLE}
            initialRegion={mapRegion}
            mapType={isSchematic ? "standard" : "satellite"}
            customMapStyle={
              isSchematic
                ? (SCHEMATIC_MAP_STYLE as unknown as MapStyleElement[])
                : undefined
            }
            rotateEnabled={true}
            pitchEnabled={true}
            toolbarEnabled={false}
            style={{ flex: 1 }}
          >
            {trackRibbon?.fill.map((band, index) => (
              // A zero stroke width is falsy to the iOS Google
              // provider, which then keeps its default 1pt black
              // outline; stroking in the fill colour is what keeps
              // the band cuts invisible.
              <Polygon
                key={`surface-${index}`}
                coordinates={band}
                fillColor="#d4d4d8"
                strokeColor="#d4d4d8"
                strokeWidth={1}
              />
            ))}
            {trackRibbon?.edges.map((edge, index) => (
              <Polyline
                key={`kerb-${index}`}
                coordinates={edge}
                strokeColor="#ffffff"
                strokeColors={Platform.OS === "ios" ? ["#ffffff"] : undefined}
                strokeWidth={2}
              />
            ))}
            {sectorLines.map((sectorLine) => (
              <Polyline
                key={sectorLine.id}
                coordinates={[sectorLine.a, sectorLine.b]}
                strokeColor="#18181b"
                strokeColors={Platform.OS === "ios" ? ["#18181b"] : undefined}
                strokeWidth={2}
              />
            ))}
            {runBoundaryLines.map((line) => (
              <Polyline
                key={line.id}
                coordinates={[line.a, line.b]}
                strokeColor="#ef4444"
                strokeColors={Platform.OS === "ios" ? ["#ef4444"] : undefined}
                strokeWidth={3}
              />
            ))}
          </MapView>
          <Pressable
            onPress={() => setIsSchematic((current) => !current)}
            hitSlop={8}
            className="absolute bottom-3 right-3 h-11 w-11 items-center justify-center rounded-full bg-black/60 border border-white/10"
          >
            <Ionicons name="layers-outline" size={20} color="#ffffff" />
          </Pressable>
        </>
      ) : (
        <View className="flex-1 items-center justify-center p-5">
          <Text className="text-zinc-400 dark:text-zinc-500 text-sm">
            {t("circuits.trackMap")}
          </Text>
        </View>
      )}
    </View>
  );
}
