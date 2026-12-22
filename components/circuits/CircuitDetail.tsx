import { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { bleedSides, sideInsets } from "@/utils/safeAreaLayout";
import { useSideColumn } from "@/hooks/useSideColumn";
import { SideColumn, SideColumnButton } from "@/components/SideColumn";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import TrackMap from "@/components/circuits/TrackMap";
import { useT, type TranslateFn } from "@/hooks/useT";
import { useDraftState } from "@/hooks/useDraftState";
import StatusPill from "@/components/StatusPill";
import Card from "@/components/Card";
import type { TrackDetail, TrackNoteRow } from "@/db";
import {
  getTrackById,
  setTrackFavorite,
  getTrackLeaderboardShareState,
  setSharedLeaderboardTime,
  addTrackNote,
  updateTrackNote,
  deleteTrackNote,
} from "@/db";
import LeaderboardPreviewCard from "@/components/LeaderboardPreviewCard";
import {
  listLeaderboardEntries,
  type LeaderboardEntry,
} from '@/services/leaderboard';
import { getOrCreatePublisherId } from '@/services/publisher-id';
import { useColorScheme } from "@/hooks/useColorScheme";
import { useHeaderGradient } from "@/hooks/useHeaderGradient";
import { formatLapTime, formatSectorTime } from "@/utils/format";
import { useMenu } from "@/contexts/MenuContext";
import {
  formatTrackDisplayLocation,
  localizeTrack,
} from "@/utils/track-localization";

function formatTrackLength(lengthMeters: number | null, t: TranslateFn) {
  if (lengthMeters === null) {
    return t("common.tbd");
  }

  return `${(lengthMeters / 1000).toFixed(3)} km`;
}

function formatDirection(direction: TrackDetail["direction"], t: TranslateFn) {
  if (!direction) {
    return t("common.tbd");
  }

  return direction === "clockwise"
    ? t("circuits.clockwise")
    : t("circuits.counterclockwise");
}

type Props = {
  id: string | undefined;
  // Absent when the detail is a pane beside the list rather than a pushed screen.
  onBack?: () => void;
  // When the list owns the favorite, the pane reads and toggles it there so
  // both stay in sync; otherwise the detail reads and writes it itself.
  favorite?: { isFavorite: boolean; onToggle: () => void };
};

export default function CircuitDetail({ id, onBack, favorite }: Props) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const sideColumn = useSideColumn();
  const router = useRouter();
  const db = useSQLiteContext();
  const [circuit, setCircuit] = useState<TrackDetail | null>(null);
  const [isLoadingTrack, setIsLoading] = useState(true);
  const isLoading = id ? isLoadingTrack : false;
  const [loadErrorKey, setLoadErrorKey] = useState<string | null>(null);
  // The key is stored, not the message: a translated string held in
  // state would not follow a language change, and making the effect
  // that sets it depend on the translator would re-run a data load.
  const loadError = !id ? t("circuits.trackNotFound") : loadErrorKey ? t(loadErrorKey) : null;
  const [leaderboardEntries, setLeaderboardEntries] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardErrorKey, setLeaderboardErrorKey] = useState<string | null>(null);
  // The key is stored, not the message: a translated string held in
  // state would not follow a language change, and making the effect
  // that sets it depend on the translator would re-run a data load.
  const leaderboardError = leaderboardErrorKey ? t(leaderboardErrorKey) : null;
  const [userBestLapMs, setUserBestLapMs] = useState<number | null>(null);
  const [isEditing, setIsEditing] = useDraftState(id, "isEditing", false);
  const [newNote, setNewNote] = useDraftState(id, "newNote", "");
  const [editingNoteId, setEditingNoteId] = useDraftState<string | null>(id, "editingNoteId", null);
  const [editingNoteText, setEditingNoteText] = useDraftState(id, "editingNoteText", "");
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";
  const scrollRef = useRef<ScrollViewInstance>(null);
  const gradientColors = useHeaderGradient("sky");
  const { locale } = useMenu();

  useEffect(() => {
    if (!id) return;
    const trackId = id;

    async function loadCircuit() {
      try {
        const nextCircuit = await getTrackById(db, trackId);

        if (!nextCircuit) {
          setLoadErrorKey("circuits.trackNotFound");
          setCircuit(null);
          return;
        }

        setCircuit(nextCircuit);
        setLoadErrorKey(null);
      } catch {
        setLoadErrorKey("circuits.unableToLoadTrack");
      } finally {
        setIsLoading(false);
      }
    }

    void loadCircuit();
  }, [db, id]);

  useEffect(() => {
    if (!id) return;
    const trackId = id;

    let isMounted = true;

    async function loadLeaderboard() {
      try {
        setLeaderboardLoading(true);
        setLeaderboardErrorKey(null);
        try {
          const shareState = await getTrackLeaderboardShareState(db, trackId);
          if (!isMounted) return;
          setUserBestLapMs(shareState.userBestLapMs);
        } catch {
          // Share state is local-only; the board still renders without it.
        }
        const publisherId = await getOrCreatePublisherId();
        const entries = await listLeaderboardEntries(trackId, publisherId);
        if (!isMounted) return;
        setLeaderboardEntries(entries);
        const ownEntry = entries.find((entry) => entry.isCurrentUser);
        if (ownEntry) {
          void setSharedLeaderboardTime(db, trackId, ownEntry.lapTimeMs).catch(
            () => undefined,
          );
        }
      } catch {
        if (!isMounted) return;
        setLeaderboardErrorKey('leaderboard.unableToLoad');
        setLeaderboardEntries([]);
      } finally {
        if (isMounted) {
          setLeaderboardLoading(false);
        }
      }
    }

    void loadLeaderboard();

    return () => {
      isMounted = false;
    };
  }, [db, id]);

  async function handleAddNote() {
    const text = newNote.trim();
    if (!text || !circuit) return;

    const note = await addTrackNote(db, circuit.id, text);
    setCircuit({ ...circuit, notes: [...circuit.notes, note] });
    setNewNote("");
  }

  async function handleUpdateNote(noteId: string) {
    const text = editingNoteText.trim();
    if (!text || !circuit) return;

    await updateTrackNote(db, noteId, text);
    setCircuit({
      ...circuit,
      notes: circuit.notes.map((n) =>
        n.id === noteId ? { ...n, note: text } : n,
      ),
    });
    setEditingNoteId(null);
    setEditingNoteText("");
  }

  const isFavorite = favorite ? favorite.isFavorite : (circuit?.isFavorite ?? false);

  async function handleToggleFavorite() {
    if (favorite) {
      favorite.onToggle();
      return;
    }

    if (!circuit) return;

    const next = !circuit.isFavorite;

    try {
      await setTrackFavorite(db, circuit.id, next);
    } catch {
      return;
    }

    setCircuit({ ...circuit, isFavorite: next });
  }

  async function handleDeleteNote(noteId: string) {
    if (!circuit) return;

    await deleteTrackNote(db, noteId);
    setCircuit({
      ...circuit,
      notes: circuit.notes.filter((n) => n.id !== noteId),
    });
  }

  function startEditingNote(note: TrackNoteRow) {
    setEditingNoteId(note.id);
    setEditingNoteText(note.note);
  }

  function cancelEditingNote() {
    setEditingNoteId(null);
    setEditingNoteText("");
  }

  const displayCircuit = circuit ? localizeTrack(circuit, locale) : null;
  const personalBest = circuit?.personalBest ?? null;
  const sectorCount = circuit?.sectorCount ?? 0;

  function formatSetOnDate(iso: string): string {
    const d = new Date(iso);
    return d.toLocaleDateString(locale === "ja" ? "ja-JP" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  const favoriteIcon = (
    <FontAwesome6
      name="star"
      solid={isFavorite}
      size={20}
      color={isFavorite ? "#f59e0b" : isDark ? "#71717a" : "#a1a1aa"}
    />
  );

  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={0}
      style={{ backgroundColor: isDark ? "#18181b" : "#fafafa" }}
    >
      <View className="flex-1 bg-zinc-50 dark:bg-zinc-900 overflow-hidden">
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ paddingBottom: 40, ...sideInsets(insets) }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <LinearGradient
            colors={gradientColors}
            locations={[0, 0.5, 1]}
            style={{
              paddingTop: insets.top + 20,
              ...bleedSides(insets, 20),
              paddingBottom: 16,
            }}
          >
            {/* Header */}
            <View className="flex-row items-center justify-between mb-4">
              {!sideColumn && onBack && (
                <Pressable onPress={onBack}>
                  <Text className="text-sm font-medium text-sky-400">
                    {t("common.back")}
                  </Text>
                </Pressable>
              )}
              <Text className="ml-auto text-xs text-zinc-500 dark:text-zinc-400">
                {t("circuits.trackDetails")}
              </Text>
            </View>

            {/* Title + status */}
            <View className="flex-row items-start justify-between mb-5">
              <View className="flex-1 mr-3">
                <Text className="text-sm text-zinc-500 dark:text-zinc-400">
                  {t("circuits.circuitProfile")}
                </Text>
                <Text className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">
                  {displayCircuit?.name ?? t("common.track")}
                </Text>
                <Text className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
                  {circuit
                    ? formatTrackDisplayLocation(circuit, locale)
                    : isLoading
                      ? t("common.loading")
                      : t("common.track")}
                </Text>
              </View>
              <View className="items-end gap-2">
                {!sideColumn && (
                  <Pressable
                    onPress={handleToggleFavorite}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t("circuits.toggleFavorite")}
                    accessibilityState={{ selected: isFavorite }}
                  >
                    {favoriteIcon}
                  </Pressable>
                )}
                <StatusPill
                  text={displayCircuit?.layoutName ?? t("common.track")}
                  color="sky"
                />
              </View>
            </View>

            {/* Track layout card */}
            <View className="rounded-3xl bg-white/80 dark:bg-black/40 border border-zinc-200 dark:border-white/10 p-4">
              <View className="rounded-3xl border border-zinc-200 dark:border-white/10 bg-zinc-200 dark:bg-zinc-950/80 mb-3 h-80 overflow-hidden">
                <TrackMap circuit={circuit} />
              </View>
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-3">
                  <View className="flex-row items-center gap-1.5">
                    <View className="h-0.5 w-3 rounded-full bg-red-500" />
                    <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                      {t("circuits.startFinish")}
                    </Text>
                  </View>
                  <View className="flex-row items-center gap-1.5">
                    <View className="h-0.5 w-3 rounded-full bg-zinc-900 dark:bg-zinc-950 dark:border dark:border-white/30" />
                    <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                      {t("circuits.sectors")}
                    </Text>
                  </View>
                </View>
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                  {circuit
                    ? t("circuits.sectorsConfigured", {
                        count: circuit.sectorCount,
                      })
                    : t("circuits.loadingTimingLines")}
                </Text>
              </View>
            </View>
          </LinearGradient>

          <View className="px-5 py-4 gap-4">
            {loadError ? (
              <Card>
                <Text className="text-sm text-red-700 dark:text-red-200">
                  {loadError}
                </Text>
              </Card>
            ) : null}

            {isLoading ? (
              <Card>
                <Text className="text-sm text-zinc-500 dark:text-zinc-400">
                  {t("circuits.loadingTrack")}
                </Text>
              </Card>
            ) : null}

            {/* Stats row */}
            <View className="flex-row gap-3">
              {[
                {
                  label: t("circuits.length"),
                  value: formatTrackLength(circuit?.lengthMeters ?? null, t),
                },
                {
                  label: t("circuits.corners"),
                  value: `${circuit?.corners ?? t("common.tbd")}`,
                },
                {
                  label: t("circuits.direction"),
                  value: formatDirection(circuit?.direction ?? null, t),
                },
              ].map((s) => (
                <View
                  key={s.label}
                  className="flex-1 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-3"
                >
                  <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">
                    {s.label}
                  </Text>
                  <Text className="text-sm font-semibold text-zinc-900 dark:text-white">
                    {s.value}
                  </Text>
                </View>
              ))}
            </View>

            {/* Personal Best */}
            <Card>
              <View className="flex-row items-center justify-between mb-3">
                <View>
                  <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                    {t("circuits.personalBest")}
                  </Text>
                  <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("circuits.personalBestSubtitle")}
                  </Text>
                </View>
                <Pressable
                  hitSlop={8}
                  onPress={() =>
                    router.push({
                      pathname: "/(tabs)/sessions",
                      params: {
                        trackId: circuit?.id ?? "",
                        trackName: circuit?.name ?? "",
                      },
                    })
                  }
                >
                  <Text className="text-sm font-medium text-sky-500">
                    {t("circuits.history")}
                  </Text>
                </Pressable>
              </View>

              {/* Best Lap time card */}
              <View className="rounded-2xl bg-zinc-50 dark:bg-black/20 border border-zinc-100 dark:border-white/5 p-4 mb-3">
                <View className="flex-row items-start justify-between">
                  <View className="flex-1">
                    <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">
                      {t("session.bestLap")}
                    </Text>
                    <Text
                      className={
                        personalBest
                          ? "text-zinc-900 dark:text-white"
                          : "text-zinc-400 dark:text-zinc-600"
                      }
                      style={{
                        fontSize: 40,
                        lineHeight: 44,
                        fontWeight: "600",
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {personalBest
                        ? formatLapTime(personalBest.lapTimeMs)
                        : "--:--.---"}
                    </Text>
                  </View>
                  {personalBest ? (
                    <View className="items-end pt-1">
                      <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                        {t("circuits.setOn")}
                      </Text>
                      <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                        {formatSetOnDate(personalBest.setOn)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {/* Sector tiles */}
              {sectorCount > 0 ? (
                <>
                  <View className="flex-row gap-2 mb-2">
                    {Array.from({ length: sectorCount }, (_, i) => {
                      const sectorMs = personalBest?.sectors[i] ?? null;
                      return (
                        <View
                          key={i}
                          className="flex-1 rounded-2xl bg-zinc-50 dark:bg-black/20 border border-zinc-100 dark:border-white/5 p-3"
                        >
                          <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">
                            {t("circuits.sectorLabel", { number: i + 1 })}
                          </Text>
                          <Text
                            className={
                              sectorMs !== null
                                ? "text-zinc-900 dark:text-white"
                                : "text-zinc-400 dark:text-zinc-600"
                            }
                            style={{
                              fontSize: 18,
                              fontWeight: "500",
                              fontVariant: ["tabular-nums"],
                            }}
                          >
                            {sectorMs !== null
                              ? formatSectorTime(sectorMs)
                              : "---.---"}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                  <Text className="text-xs text-zinc-400 dark:text-zinc-500 text-center">
                    {t("circuits.gpsApproximatedSplits")}
                  </Text>
                </>
              ) : null}
            </Card>

            {/* Leaderboard */}
            {circuit ? (
              <LeaderboardPreviewCard
                trackId={circuit.id}
                personalBestMs={userBestLapMs}
                entries={leaderboardEntries}
                isLoading={leaderboardLoading}
                loadError={leaderboardError}
                onShareSuccess={async () => {
                  try {
                    const shareState = await getTrackLeaderboardShareState(db, circuit.id);
                    setUserBestLapMs(shareState.userBestLapMs);
                    const publisherId = await getOrCreatePublisherId();
                    const entries = await listLeaderboardEntries(circuit.id, publisherId);
                    setLeaderboardEntries(entries);
                    setLeaderboardErrorKey(null);
                  } catch {
                    // Share succeeded; refreshing local state and the board is
                    // best-effort and will retry on next mount.
                  }
                }}
                onSeeAll={() =>
                  router.push({
                    pathname: '/(tabs)/circuits/leaderboard',
                    params: {
                      id: circuit.id,
                    },
                  })
                }
              />
            ) : null}

            {/* Driver Notes */}
            <Card>
              <View className="flex-row items-center justify-between mb-3">
                <View>
                  <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                    {t("circuits.driverNotes")}
                  </Text>
                  <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("circuits.driverNotesSubtitle")}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    setIsEditing(!isEditing);
                    cancelEditingNote();
                    setNewNote("");
                  }}
                  className="rounded-full px-4 py-2"
                  hitSlop={8}
                >
                  <Text className="text-sm font-medium text-sky-500">
                    {isEditing ? t("common.done") : t("common.edit")}
                  </Text>
                </Pressable>
              </View>
              <View className="gap-2">
                {circuit?.notes.length ? (
                  circuit.notes.map((note) => (
                    <View key={note.id}>
                      {editingNoteId === note.id ? (
                        <View className="rounded-2xl bg-zinc-50 dark:bg-black/20 border border-sky-400/40 p-4">
                          <TextInput
                            style={{
                              color: isDark ? "#e4e4e7" : "#3f3f46",
                              fontSize: 15,
                              padding: 0,
                              minHeight: 48,
                            }}
                            value={editingNoteText}
                            onChangeText={setEditingNoteText}
                            autoFocus
                            multiline
                          />
                          <View className="flex-row gap-3 justify-end mt-3">
                            <Pressable
                              onPress={cancelEditingNote}
                              className="rounded-xl px-5 py-2.5 bg-zinc-200 dark:bg-white/10"
                              hitSlop={4}
                            >
                              <Text className="text-sm font-medium text-zinc-600 dark:text-zinc-300">
                                {t("common.cancel")}
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() => handleUpdateNote(note.id)}
                              className="rounded-xl px-5 py-2.5 bg-sky-500"
                              hitSlop={4}
                            >
                              <Text className="text-sm font-medium text-white">
                                {t("common.save")}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : (
                        <View className="flex-row items-center gap-2">
                          {isEditing ? (
                            <Pressable
                              onPress={() => handleDeleteNote(note.id)}
                              className="items-center justify-center w-10 h-10 rounded-full bg-red-500/10"
                              hitSlop={4}
                            >
                              <Ionicons
                                name="remove-circle"
                                size={22}
                                color="#ef4444"
                              />
                            </Pressable>
                          ) : null}
                          <Pressable
                            onPress={
                              isEditing
                                ? () => startEditingNote(note)
                                : undefined
                            }
                            disabled={!isEditing}
                            className="flex-1 rounded-2xl bg-zinc-50 dark:bg-black/20 px-4 py-3 border border-zinc-100 dark:border-white/5"
                          >
                            <Text className="text-sm text-zinc-700 dark:text-zinc-200 leading-5">
                              {note.note}
                            </Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
                  ))
                ) : !isEditing ? (
                  <View className="rounded-2xl bg-zinc-50 dark:bg-black/20 px-4 py-3 border border-zinc-100 dark:border-white/5">
                    <Text className="text-sm text-zinc-500 dark:text-zinc-400">
                      {t("circuits.noDriverNotesYet")}
                    </Text>
                  </View>
                ) : null}

                {isEditing ? (
                  <View className="rounded-2xl bg-zinc-50 dark:bg-black/20 border border-dashed border-zinc-300 dark:border-white/10 p-4">
                    <TextInput
                      style={{
                        color: isDark ? "#e4e4e7" : "#3f3f46",
                        fontSize: 15,
                        padding: 0,
                        minHeight: 44,
                      }}
                      placeholder={t("circuits.addNotePlaceholder")}
                      placeholderTextColor={isDark ? "#71717a" : "#a1a1aa"}
                      value={newNote}
                      onChangeText={setNewNote}
                      onFocus={() =>
                        setTimeout(
                          () =>
                            scrollRef.current?.scrollToEnd({ animated: true }),
                          300,
                        )
                      }
                      multiline
                    />
                    {newNote.trim().length > 0 ? (
                      <Pressable
                        onPress={handleAddNote}
                        className="mt-3 self-end rounded-xl px-5 py-2.5 bg-sky-500"
                        hitSlop={4}
                      >
                        <Text className="text-sm font-medium text-white">
                          {t("circuits.addNote")}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </Card>
          </View>

          {/* Bottom buttons */}
          <View className="px-5 pb-5 pt-1 flex-row gap-3">
            <Pressable
              onPress={() =>
                router.push({
                  pathname: "/(tabs)/sessions",
                  params: {
                    trackId: circuit?.id ?? "",
                    trackName: circuit?.name ?? "",
                  },
                })
              }
              className="flex-1 rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 py-3.5 items-center"
            >
              <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                {t("circuits.viewHistory")}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => router.push({ pathname: "/(tabs)/record", params: { trackId: circuit?.id } })}
              className="flex-1 rounded-2xl bg-sky-500 py-3.5 items-center"
            >
              <Text className="text-sm font-semibold text-black">
                {t("session.start")}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
        {sideColumn && (
          <SideColumn column={sideColumn}>
            {onBack && (
              <SideColumnButton
                onPress={onBack}
                accessibilityLabel={t("common.back")}
              >
                <Ionicons
                  name="chevron-back"
                  size={22}
                  color={isDark ? "#e4e4e7" : "#3f3f46"}
                />
              </SideColumnButton>
            )}
            <SideColumnButton
              onPress={handleToggleFavorite}
              accessibilityLabel={t("circuits.toggleFavorite")}
              accessibilityState={{ selected: isFavorite }}
            >
              {favoriteIcon}
            </SideColumnButton>
          </SideColumn>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
