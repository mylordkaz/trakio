import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, Pressable, TextInput, KeyboardAvoidingView, Platform, Alert, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bleedSides, sideInsets } from '@/utils/safeAreaLayout';
import { useSideColumn } from '@/hooks/useSideColumn';
import { SideColumn, SideColumnButton } from '@/components/SideColumn';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import MapView, { Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '@/hooks/useT';
import { useDraftState } from '@/hooks/useDraftState';
import StatusPill from '@/components/StatusPill';
import Card from '@/components/Card';
import EditableSessionTitle from '@/components/EditableSessionTitle';
import LapBreakdown from '@/components/LapBreakdown';
import ProgressBar from '@/components/ProgressBar';
import SessionCompleteDialog from '@/components/SessionCompleteDialog';
import SessionStoryCard from '@/components/share/SessionStoryCard';
import XPostCard from '@/components/share/XPostCard';
import ShareSheetModal from '@/components/share/ShareSheetModal';
import StoryPreviewModal from '@/components/share/StoryPreviewModal';
import XPostPreviewModal from '@/components/share/XPostPreviewModal';
import type { SessionDetail, SessionNoteRow, TrackLeaderboardShareState } from '@/db';
import {
  addSessionNote,
  deleteSession,
  getImuSamplesForSession,
  getImuHeadingSamplesForSession,
  getRejectedGpsPointsForSession,
  deleteSessionNote,
  getSessionById,
  getTrackBestLapMsExcludingSession,
  getTrackLeaderboardShareState,
  setSharedLeaderboardTime,
  updateSessionCar,
  updateSessionName,
  updateSessionNote,
} from '@/db';
import { SESSION_TEST_SEEDS } from '@/db/test-seeds';
import { useColorScheme } from '@/hooks/useColorScheme';
import { listLeaderboardEntries } from '@/services/leaderboard';
import { getOrCreatePublisherId } from '@/services/publisher-id';
import { shareSessionDataExport } from '@/services/share';
import { exportSessionTimeSheetCsv, exportSessionTimeSheetPdf } from '@/services/timesheet-export';

import { useHeaderGradient } from '@/hooks/useHeaderGradient';
import { useLeaderboardShare } from '@/hooks/useLeaderboardShare';
import { useShareSession } from '@/hooks/useShareSession';
import { maybeRequestAppReview } from '@/services/app-review';
import { shouldShowSessionShareButton } from '@/utils/leaderboard-share';
import { getSessionOutcome, shouldOfferShareOnCompletion } from '@/utils/session-complete';
import { useEntitlements } from '@/contexts/EntitlementContext';
import { RAW_DATA_EXPORT_ENABLED } from '@/constants/featureFlags';
import { formatLapTime, formatGapSeconds, formatDateTime, formatDuration, formatSpeed } from '@/utils/format';
import { buildDisplayPolylines, findDisplayHoles, groupPointsIntoLapRuns } from '@/utils/displayLine';
import { bridgeDisplayHoles } from '@/utils/holeBridge';
import { getBestLapRacingLine } from '@/utils/racingLine';
import {
  getBestLap,
  getBestLapMs,
  getTopSpeedKph,
  getTheoreticalBestMs,
  getConsistencyValue,
  getLapBreakdownItems,
  getAverageLapDeltaLabel,
  getTrendBars,
} from '@/utils/session-analytics';
import { useMenu } from '@/contexts/MenuContext';
import {
  formatTrackDisplayLocation,
  getTrackDisplayTitle,
} from '@/utils/track-localization';

const SEEDED_SESSION_IDS = new Set(
  SESSION_TEST_SEEDS.map((seed) => seed.session.id),
);

const CONDITION_EMOJI: Record<string, string> = {
  clear: '☀️',
  cloudy: '⛅️',
  fog: '🌫️',
  rain: '🌧️',
  snow: '❄️',
  storm: '⛈️',
};

function getMapLatitudeDelta(lengthMeters: number | null) {
  if (!lengthMeters) {
    return 0.0035;
  }

  return Math.min(Math.max(lengthMeters / 450000, 0.0015), 0.0055);
}

const LINE_COLOR = '#f59e0b';

type BridgeLine = { lapId: string | null; points: { latitude: number; longitude: number }[] };

// Bridges are derived on every load and never stored; the IMU timeline is
// read only when the line has holes. Holes are those of the per-lap runs the
// measured line is drawn from, so a bridge never overlaps it.
async function loadHoleBridges(
  db: SQLiteDatabase,
  sessionDetail: SessionDetail,
  quarantined: Awaited<ReturnType<typeof getRejectedGpsPointsForSession>>
): Promise<BridgeLine[]> {
  const holes: { fromMs: number; toMs: number; lapId: string | null }[] = [];
  for (const run of groupPointsIntoLapRuns(sessionDetail.gpsPoints, sessionDetail.laps, quarantined)) {
    for (const hole of findDisplayHoles(run.points, {}, run.fillers)) {
      holes.push({ ...hole, lapId: run.lapId });
    }
  }
  if (holes.length === 0) {
    return [];
  }
  try {
    const lapIdByHoleStart = new Map(holes.map((hole) => [hole.fromMs, hole.lapId]));
    const bridges = bridgeDisplayHoles({
      holes,
      fixes: sessionDetail.gpsPoints,
      quarantined,
      samples: await getImuHeadingSamplesForSession(db, sessionDetail.session.id),
      outline: sessionDetail.track.path
        ? { path: sessionDetail.track.path, widthMeters: sessionDetail.track.pathWidthMeters }
        : null,
    });
    return bridges.map((bridge) => ({ lapId: lapIdByHoleStart.get(bridge.fromMs) ?? null, points: bridge.points }));
  } catch {
    return [];
  }
}

function getMapRegion(sessionDetail: SessionDetail | null) {
  if (!sessionDetail) {
    return null;
  }

  const mapLatitudeDelta = getMapLatitudeDelta(sessionDetail.track.lengthMeters);

  if (
    sessionDetail.track.centerLatitude !== null &&
    sessionDetail.track.centerLongitude !== null
  ) {
    return {
      latitude: sessionDetail.track.centerLatitude,
      longitude: sessionDetail.track.centerLongitude,
      latitudeDelta: mapLatitudeDelta,
      longitudeDelta: mapLatitudeDelta * 1.25,
    };
  }

  if (sessionDetail.gpsPoints.length === 0) {
    return null;
  }

  let minLat = sessionDetail.gpsPoints[0].latitude;
  let maxLat = minLat;
  let minLng = sessionDetail.gpsPoints[0].longitude;
  let maxLng = minLng;
  for (const point of sessionDetail.gpsPoints) {
    if (point.latitude < minLat) minLat = point.latitude;
    if (point.latitude > maxLat) maxLat = point.latitude;
    if (point.longitude < minLng) minLng = point.longitude;
    if (point.longitude > maxLng) maxLng = point.longitude;
  }

  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(maxLat - minLat, 0.0015) * 1.4,
    longitudeDelta: Math.max(maxLng - minLng, 0.0015) * 1.4,
  };
}

type Props = {
  id: string | undefined;
  // '1' on arrival from a just-ended recording; shows the completion dialog.
  completed?: string;
  // Absent when the detail is a pane beside the list rather than a pushed screen.
  onBack?: () => void;
  onCompletionClosed?: () => void;
  onDeleted: () => void;
  // Fired after any edit the list may display (name, car, notes).
  onChanged?: () => void;
};

export default function SessionDetailView({
  id,
  completed,
  onBack,
  onCompletionClosed,
  onDeleted,
  onChanged,
}: Props) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const sideColumn = useSideColumn();
  const router = useRouter();
  const db = useSQLiteContext();
  const gradientColors = useHeaderGradient('violet');
  const { colorScheme } = useColorScheme();
  const { locale } = useMenu();
  const isDark = colorScheme === 'dark';
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [shareState, setShareState] = useState<TrackLeaderboardShareState | null>(null);
  const [isSharedNow, setIsSharedNow] = useState(false);
  // Set only on arrival from a just-ended recording, from local data only so
  // the dialog never waits on the network: the user's best on this track
  // before the session, and the time already on the leaderboard.
  const [completion, setCompletion] = useState<{
    previousTrackBestLapMs: number | null;
    sharedLapTimeMs: number | null;
  } | null>(null);
  const [isLoadingSession, setIsLoading] = useState(true);
  const isLoading = id ? isLoadingSession : false;
  const [loadErrorKey, setLoadErrorKey] = useState<string | null>(null);
  // The key is stored, not the message: a translated string held in
  // state would not follow a language change, and making the effect
  // that sets it depend on the translator would re-run a data load.
  const loadError = !id ? t('sessions.sessionNotFound') : loadErrorKey ? t(loadErrorKey) : null;
  const [isEditing, setIsEditing] = useDraftState(id, 'isEditing', false);
  const [newNote, setNewNote] = useDraftState(id, 'newNote', '');
  const [editingNoteId, setEditingNoteId] = useDraftState<string | null>(id, 'editingNoteId', null);
  const [editingNoteText, setEditingNoteText] = useDraftState(id, 'editingNoteText', '');
  const [isEditingCar, setIsEditingCar] = useDraftState(id, 'isEditingCar', false);
  // The car being typed; the saved car is read from the session itself.
  const [carText, setCarText] = useDraftState(id, 'carText', '');
  const [selectedLapId, setSelectedLapId] = useDraftState<string | null>(id, 'selectedLapId', null);
  const [quarantinedPoints, setQuarantinedPoints] = useState<
    Awaited<ReturnType<typeof getRejectedGpsPointsForSession>>
  >([]);
  const [holeBridges, setHoleBridges] = useState<{ sessionId: string; bridges: BridgeLine[] } | null>(
    null
  );
  const { storyCardRef, xPostCardRef, ...share } = useShareSession(sessionDetail);
  const { hasProAccess } = useEntitlements();
  const leaderboardShare = useLeaderboardShare(sessionDetail?.track.id);

  const loadShareState = useCallback(async (nextSessionDetail: SessionDetail) => {
    try {
      const trackId = nextSessionDetail.track.id;
      let nextShareState = await getTrackLeaderboardShareState(db, trackId);
      if (
        nextShareState.sharedLapTimeMs === null &&
        shouldShowSessionShareButton(nextShareState, getBestLapMs(nextSessionDetail))
      ) {
        // A pre-tracking (1.3.1) share may exist only on the server; adopt
        // it before showing a reshare button.
        try {
          const publisherId = await getOrCreatePublisherId();
          const entries = await listLeaderboardEntries(trackId, publisherId);
          const ownEntry = entries.find((entry) => entry.isCurrentUser);
          if (ownEntry) {
            await setSharedLeaderboardTime(db, trackId, ownEntry.lapTimeMs);
            nextShareState = {
              ...nextShareState,
              sharedLapTimeMs: ownEntry.lapTimeMs,
            };
          }
        } catch {
          // Offline — the button may show; a share is a harmless upsert.
        }
      }
      setShareState(nextShareState);
    } catch {
      // The share button is optional; session detail renders regardless.
    }
  }, [db]);

  useEffect(() => {
    if (!id) return;
    const sessionId = id;

    async function loadSession() {
      try {
        const nextSessionDetail = await getSessionById(db, sessionId);

        if (!nextSessionDetail) {
          setLoadErrorKey('sessions.sessionNotFound');
          setSessionDetail(null);
          return;
        }

        setSessionDetail(nextSessionDetail);
        const quarantined = await getRejectedGpsPointsForSession(db, nextSessionDetail.session.id).catch(
          () => []
        );
        setQuarantinedPoints(quarantined);
        void loadHoleBridges(db, nextSessionDetail, quarantined).then((bridges) =>
          setHoleBridges({ sessionId: nextSessionDetail.session.id, bridges })
        );
        setLoadErrorKey(null);
        // Share eligibility may wait on the leaderboard server; the session and
        // its completion dialog render without it.
        void loadShareState(nextSessionDetail);
      } catch {
        setLoadErrorKey('sessions.unableToLoadSession');
      } finally {
        setIsLoading(false);
      }
    }

    void loadSession();
  }, [db, id, loadShareState]);

  // The flag may arrive after the session is shown (the list hands a
  // finished session to an existing pane), so it is handled whenever it is
  // set rather than read once at mount. Closing the dialog clears it.
  const loadedSessionId = sessionDetail?.session.id ?? null;
  const loadedTrackId = sessionDetail?.track.id ?? null;
  useEffect(() => {
    if (completed !== '1' || loadedSessionId === null || loadedTrackId === null) return;
    let cancelled = false;
    void (async () => {
      const previousTrackBestLapMs = await getTrackBestLapMsExcludingSession(
        db,
        loadedTrackId,
        loadedSessionId
      );
      const { sharedLapTimeMs } = await getTrackLeaderboardShareState(db, loadedTrackId);
      if (!cancelled) {
        setCompletion({ previousTrackBestLapMs, sharedLapTimeMs });
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [completed, db, loadedSessionId, loadedTrackId]);

  async function handleAddNote() {
    const text = newNote.trim();
    if (!text || !sessionDetail) {
      return;
    }

    const note = await addSessionNote(db, sessionDetail.session.id, text);
    setSessionDetail({ ...sessionDetail, notes: [...sessionDetail.notes, note] });
    setNewNote('');
    onChanged?.();
  }

  function handleExportData() {
    if (!sessionDetail) {
      return;
    }

    if (!hasProAccess) {
      router.push('/pro');
      return;
    }

    Alert.alert(t('sessions.exportData'), t('sessions.exportChooseFormat'), [
      {
        text: t('sessions.exportPdf'),
        onPress: () => {
          void exportSessionTimeSheetPdf(sessionDetail).then((result) => {
            if (!result.ok) Alert.alert(t('sessions.exportFailed'));
          });
        },
      },
      {
        text: t('sessions.exportCsv'),
        onPress: () => {
          void exportSessionTimeSheetCsv(sessionDetail).then((result) => {
            if (!result.ok) Alert.alert(t('sessions.exportFailed'));
          });
        },
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  }

  async function handleUpdateNote(noteId: string) {
    const text = editingNoteText.trim();
    if (!text || !sessionDetail) {
      return;
    }

    await updateSessionNote(db, noteId, text);
    setSessionDetail({
      ...sessionDetail,
      notes: sessionDetail.notes.map((note) =>
        note.id === noteId ? { ...note, note: text } : note
      ),
    });
    setEditingNoteId(null);
    setEditingNoteText('');
    onChanged?.();
  }

  async function handleDeleteNote(noteId: string) {
    if (!sessionDetail) {
      return;
    }

    await deleteSessionNote(db, noteId);
    setSessionDetail({
      ...sessionDetail,
      notes: sessionDetail.notes.filter((note) => note.id !== noteId),
    });
    onChanged?.();
  }

  async function handleSaveCar() {
    if (!sessionDetail) return;
    const trimmed = carText.trim() || null;
    await updateSessionCar(db, sessionDetail.session.id, trimmed);
    setSessionDetail({
      ...sessionDetail,
      session: { ...sessionDetail.session, car: trimmed },
    });
    setIsEditingCar(false);
    onChanged?.();
  }

  async function handleChangeTitle(newTitle: string) {
    if (!sessionDetail) return;
    await updateSessionName(db, sessionDetail.session.id, newTitle);
    setSessionDetail({
      ...sessionDetail,
      session: { ...sessionDetail.session, name: newTitle },
    });
    onChanged?.();
  }

  function handleDeleteSession() {
    if (!sessionDetail) return;
    Alert.alert(
      t('sessions.deleteTitle'),
      t('sessions.deleteMessage', { name: sessionDetail.session.name }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            await deleteSession(db, sessionDetail.session.id);
            onDeleted();
          },
        },
      ]
    );
  }

  function startEditingNote(note: SessionNoteRow) {
    setEditingNoteId(note.id);
    setEditingNoteText(note.note);
  }

  function cancelEditingNote() {
    setEditingNoteId(null);
    setEditingNoteText('');
  }

  const bestLapMs = getBestLapMs(sessionDetail);
  const isSeededSession = sessionDetail
    ? SEEDED_SESSION_IDS.has(sessionDetail.session.id)
    : false;
  const showShareButton =
    !isSeededSession &&
    !isSharedNow &&
    shareState !== null &&
    shouldShowSessionShareButton(shareState, bestLapMs);

  async function handleShareBest() {
    if (!shareState || shareState.userBestLapMs === null) return;
    const shared = await leaderboardShare.share(shareState.userBestLapMs);
    if (shared) {
      setIsSharedNow(true);
    }
  }

  const completionOutcome = completion
    ? getSessionOutcome(bestLapMs, completion.previousTrackBestLapMs)
    : null;
  const offerShareOnCompletion =
    completion !== null &&
    completionOutcome !== null &&
    shouldOfferShareOnCompletion(completionOutcome, bestLapMs, completion.sharedLapTimeMs);

  function handleCloseCompletion() {
    setCompletion(null);
    onCompletionClosed?.();
    // The share offer and the App Store review dialog must not stack on one
    // visit; the review request retries on a later session.
    if (sessionDetail && !offerShareOnCompletion) {
      void maybeRequestAppReview(db, sessionDetail.session);
    }
  }

  const topSpeedKph = getTopSpeedKph(sessionDetail);
  const theoreticalBestMs = getTheoreticalBestMs(sessionDetail);
  const lapBreakdownItems = getLapBreakdownItems(sessionDetail);
  const trendBars = getTrendBars(sessionDetail);
  const mapRegion = getMapRegion(sessionDetail);
  const runBoundaryLines =
    sessionDetail?.timingLines.filter(
      (timingLine) =>
        timingLine.type === 'start_finish' ||
        timingLine.type === 'start' ||
        timingLine.type === 'finish'
    ) ?? [];
  const sectorLines = sessionDetail?.timingLines.filter((timingLine) => timingLine.type === 'sector') ?? [];
  const bestLap = getBestLap(sessionDetail);
  const displayTrackTitle = sessionDetail
    ? getTrackDisplayTitle(sessionDetail.track, locale)
    : null;
  const displayTrackLocation = sessionDetail
    ? formatTrackDisplayLocation(sessionDetail.track, locale)
    : '';

  // Every lap's polylines are built once and stay mounted; selecting a lap
  // only swaps stroke colors. Mounting/unmounting map children on selection
  // is a known instability with react-native-maps on the new architecture.
  const lapLineGroups = useMemo(() => {
    const points = sessionDetail?.gpsPoints ?? [];
    if (points.length === 0) {
      return [];
    }

    const runs = groupPointsIntoLapRuns(points, sessionDetail?.laps ?? [], quarantinedPoints);
    const displayPointBudget = Math.max(250, Math.floor(6000 / runs.length));

    return runs.map((run) => ({
      key: run.key,
      lapId: run.lapId,
      segments: buildDisplayPolylines(
        run.points,
        { maxDisplayPoints: displayPointBudget },
        run.fillers
      ),
    }));
  }, [sessionDetail, quarantinedPoints]);
  const bridgeLineGroups =
    sessionDetail && holeBridges?.sessionId === sessionDetail.session.id ? holeBridges.bridges : [];
  const lapIdsWithPoints = useMemo(() => {
    const lapIds = new Set<string>();
    for (const group of lapLineGroups) {
      if (group.lapId !== null && group.segments.length > 0) {
        lapIds.add(group.lapId);
      }
    }
    return lapIds;
  }, [lapLineGroups]);
  const activeLapId = selectedLapId !== null && lapIdsWithPoints.has(selectedLapId) ? selectedLapId : null;
  const selectableLaps = (sessionDetail?.laps ?? []).filter((lap) => lapIdsWithPoints.has(lap.id));

  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={0}
      style={{ backgroundColor: isDark ? '#18181b' : '#fafafa' }}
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
          <View className="flex-row items-center justify-between mb-4">
            {!sideColumn && onBack && (
              <Pressable onPress={onBack}>
                <Text className="text-sm font-medium text-violet-400">{t('common.back')}</Text>
              </Pressable>
            )}
            <Text className="ml-auto text-xs text-zinc-500 dark:text-zinc-400">
              {displayTrackTitle ?? t('common.track')}
            </Text>
          </View>

          <View className="flex-row items-start justify-between mb-5">
            <View className="flex-1 mr-3">
              <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('sessions.recordedSession')}</Text>
              <EditableSessionTitle
                title={sessionDetail?.session.name ?? t('sessions.recordedSession')}
                onChangeTitle={handleChangeTitle}
              />
              <Text className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
                {sessionDetail ? formatDateTime(sessionDetail.session.startedAt, locale, t('common.tbd')) : t('common.loading')}
              </Text>
            </View>
            {sessionDetail?.displayStatus ? (
              <StatusPill
                text={
                  sessionDetail.displayStatus === 'Best'
                    ? t('sessions.bestRun')
                    : t('sessions.recent')
                }
                color="violet"
              />
            ) : null}
          </View>

          <View className="rounded-3xl bg-white/80 dark:bg-black/40 border border-zinc-200 dark:border-white/10 p-4">
            <View className="rounded-3xl border border-zinc-200 dark:border-white/10 bg-zinc-200 dark:bg-zinc-950/80 mb-3 h-80 overflow-hidden">
              {mapRegion ? (
                <MapView
                  provider={PROVIDER_GOOGLE}
                  initialRegion={mapRegion}
                  mapType="satellite"
                  rotateEnabled={true}
                  pitchEnabled={true}
                  toolbarEnabled={false}
                  style={{ flex: 1 }}
                >
                  {lapLineGroups.map((group) => {
                    const isVisible = activeLapId === null || group.lapId === activeLapId;
                    const strokeColor = isVisible ? LINE_COLOR : 'transparent';
                    const strokeWidth = activeLapId !== null && isVisible ? 3.5 : 3;

                    return group.segments.map((segment, segmentIndex) => (
                      <Polyline
                        key={`${group.key}-${segmentIndex}`}
                        coordinates={segment}
                        strokeColor={strokeColor}
                        strokeColors={Platform.OS === 'ios' ? [strokeColor] : undefined}
                        strokeWidth={strokeWidth}
                      />
                    ));
                  })}
                  {bridgeLineGroups.map((group, index) => {
                    const isVisible = activeLapId === null || group.lapId === activeLapId;
                    const strokeColor = isVisible ? LINE_COLOR : 'transparent';

                    return (
                      <Polyline
                        key={`bridge-${index}`}
                        coordinates={group.points}
                        strokeColor={strokeColor}
                        strokeColors={Platform.OS === 'ios' ? [strokeColor] : undefined}
                        strokeWidth={activeLapId !== null && isVisible ? 3.5 : 3}
                      />
                    );
                  })}
                  {runBoundaryLines.map((line) => (
                    <Polyline
                      key={line.id}
                      coordinates={[line.a, line.b]}
                      strokeColor="#ef4444"
                      strokeColors={
                        Platform.OS === 'ios' ? ['#ef4444'] : undefined
                      }
                      strokeWidth={4}
                    />
                  ))}
                  {sectorLines.map((sectorLine) => (
                    <Polyline
                      key={sectorLine.id}
                      coordinates={[sectorLine.a, sectorLine.b]}
                      strokeColor="#e5e7eb"
                      strokeColors={
                        Platform.OS === 'ios' ? ['#e5e7eb'] : undefined
                      }
                      strokeWidth={2}
                    />
                  ))}
                </MapView>
              ) : (
                <View className="flex-1 items-center justify-center p-5">
                  <Text className="text-zinc-400 dark:text-zinc-500 text-sm">{t('circuits.trackMap')}</Text>
                </View>
              )}
            </View>
            {selectableLaps.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                className="mb-3"
                contentContainerStyle={{ gap: 8 }}
              >
                <Pressable
                  onPress={() => setSelectedLapId(null)}
                  className={`rounded-full px-3.5 py-1.5 border ${
                    activeLapId === null
                      ? 'bg-violet-500 border-violet-500'
                      : 'bg-zinc-100 dark:bg-white/5 border-zinc-200 dark:border-white/10'
                  }`}
                >
                  <Text
                    className={`text-xs font-medium ${
                      activeLapId === null ? 'text-white' : 'text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    {t('sessions.allLaps')}
                  </Text>
                </Pressable>
                {selectableLaps.map((lap) => (
                  <Pressable
                    key={lap.id}
                    onPress={() => setSelectedLapId(lap.id)}
                    className={`rounded-full px-3.5 py-1.5 border ${
                      activeLapId === lap.id
                        ? 'bg-violet-500 border-violet-500'
                        : 'bg-zinc-100 dark:bg-white/5 border-zinc-200 dark:border-white/10'
                    }`}
                  >
                    <Text
                      className={`text-xs font-medium ${
                        activeLapId === lap.id ? 'text-white' : 'text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {`L${lap.lapNumber}${bestLap?.id === lap.id ? ' ★' : ''}`}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-1.5">
                <View className="h-0.5 w-3 rounded-full bg-red-500" />
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('circuits.startFinish')}
                </Text>
              </View>
              <View className="flex-row items-center gap-1.5">
                <View className="h-0.5 w-3 rounded-full" style={{ backgroundColor: '#e5e7eb' }} />
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('circuits.sectors')}
                </Text>
              </View>
              <View className="flex-row items-center gap-1.5">
                <View className="h-0.5 w-3 rounded-full" style={{ backgroundColor: LINE_COLOR }} />
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('sessions.gpsLine')}
                </Text>
              </View>
            </View>
          </View>
        </LinearGradient>

        <View className="px-5 py-4 gap-4">
          {loadError ? (
            <Card>
              <Text className="text-sm text-red-700 dark:text-red-200">{loadError}</Text>
            </Card>
          ) : null}

          {isLoading ? (
            <Card>
              <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('sessions.loadingSession')}</Text>
            </Card>
          ) : null}

          <View className="gap-2">
            {isSharedNow ? (
              <View className="flex-row justify-end">
                <Text className="text-xs font-medium text-emerald-500">
                  ✓ {t('leaderboard.timeIsLive')}
                </Text>
              </View>
            ) : showShareButton ? (
              <View className="flex-row justify-end">
                <Pressable
                  onPress={handleShareBest}
                  disabled={leaderboardShare.isSharing}
                  hitSlop={8}
                >
                  <Text
                    className={`text-xs font-medium ${
                      leaderboardShare.isSharing
                        ? 'text-zinc-400 dark:text-zinc-500'
                        : 'text-sky-500'
                    }`}
                  >
                    {leaderboardShare.isSharing
                      ? t('leaderboard.sharing')
                      : t('leaderboard.shareToLeaderboard')}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            <View className="rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-4">
              <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">{t('session.bestLap')}</Text>
              <Text
                className="text-zinc-900 dark:text-white text-center"
                style={{ fontSize: 40, lineHeight: 44, fontWeight: '600', fontVariant: ['tabular-nums'] }}
              >
                {formatLapTime(bestLapMs)}
              </Text>
            </View>
          </View>

          <View className="flex-row gap-3">
            {[
              { label: t('session.topSpeed'), value: formatSpeed(topSpeedKph, t('common.tbd')) },
              {
                label: t('session.duration'),
                value: sessionDetail
                  ? formatDuration(sessionDetail.session.startedAt, sessionDetail.session.endedAt, t('common.tbd'))
                  : t('common.tbd'),
              },
              {
                label: t('session.totalLaps'),
                value: `${sessionDetail?.session.totalLaps ?? 0}`,
              },
            ].map((metric) => (
              <View key={metric.label} className="flex-1 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-3">
                <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">{metric.label}</Text>
                <Text className="text-lg font-semibold text-zinc-900 dark:text-white">{metric.value}</Text>
              </View>
            ))}
          </View>

          <Card>
            <View className="flex-row items-center">
              <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('profile.car')}</Text>
              {isEditingCar ? (
                <TextInput
                  style={{ flex: 1, color: isDark ? '#e4e4e7' : '#3f3f46', fontSize: 15, padding: 0, textAlign: 'center' }}
                  value={carText}
                  onChangeText={setCarText}
                  placeholder={t('sessions.carPlaceholder')}
                  placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
                  returnKeyType="done"
                  autoFocus
                  onSubmitEditing={() => void handleSaveCar()}
                  onBlur={() => void handleSaveCar()}
                />
              ) : (
                <Text className={`flex-1 text-sm font-medium text-center ${sessionDetail?.session.car ? 'text-zinc-700 dark:text-zinc-200' : 'text-zinc-400 dark:text-zinc-500'}`}>
                  {sessionDetail?.session.car || t('sessions.carPlaceholder')}
                </Text>
              )}
              <Pressable
                onPress={() => {
                  setCarText(sessionDetail?.session.car ?? '');
                  setIsEditingCar(true);
                }}
                hitSlop={8}
              >
                <Text className="text-sm font-medium text-violet-400">{t('common.edit')}</Text>
              </Pressable>
            </View>
          </Card>

          {sessionDetail !== null && (sessionDetail.session.condition || sessionDetail.session.temperatureC !== null) ? (
            <Card>
              <View className="flex-row items-center">
                <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('preSession.condition')}</Text>
                <View className="flex-1 flex-row justify-center items-center gap-1.5">
                  {sessionDetail.session.condition && sessionDetail.session.condition !== 'unknown' ? (
                    <>
                      <Text style={{ fontSize: 15 }}>{CONDITION_EMOJI[sessionDetail.session.condition] ?? '—'}</Text>
                      <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                        {t(`preSession.${sessionDetail.session.condition}`)}
                      </Text>
                    </>
                  ) : null}
                </View>
                {sessionDetail.session.temperatureC !== null ? (
                  <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                    {`${Math.round(sessionDetail.session.temperatureC)}°C`}
                  </Text>
                ) : null}
              </View>
            </Card>
          ) : null}

          <Card>
            <View className="mb-4">
              <Text className="text-sm font-medium text-zinc-900 dark:text-white">{t('sessions.sessionInsights')}</Text>
              <Text className="text-xs text-zinc-500 dark:text-zinc-400">{t('sessions.performanceSummary')}</Text>
            </View>

            <View className="mb-4">
              <ProgressBar
                label={t('postSession.consistency')}
                value={`${getConsistencyValue(sessionDetail)}%`}
                color="bg-white dark:bg-white"
              />
            </View>

            <View className="mb-4">
              <View className="flex-row justify-between mb-1">
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">{t('sessions.theoreticalBest')}</Text>
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">{formatLapTime(theoreticalBestMs)}</Text>
              </View>
              <View className="flex-row items-center gap-2">
                <View className="flex-1 h-2 rounded-full bg-zinc-200 dark:bg-white/10 overflow-hidden">
                  <View
                    className="h-full rounded-full bg-violet-400"
                    style={{
                      width:
                        bestLapMs !== null && theoreticalBestMs !== null && bestLapMs > 0
                          ? `${Math.max(0, Math.min(100, Math.round((theoreticalBestMs / bestLapMs) * 100)))}%`
                          : '0%',
                    }}
                  />
                </View>
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('sessions.gap', {
                    gap:
                      bestLapMs !== null && theoreticalBestMs !== null
                        ? formatGapSeconds(bestLapMs - theoreticalBestMs, t('common.tbd'))
                        : t('common.tbd'),
                  })}
                </Text>
              </View>
              <Text className="text-xs text-zinc-400 dark:text-zinc-500 mt-1">{t('sessions.bestSectorsCombined')}</Text>
            </View>

            <View>
              <View className="flex-row justify-between mb-2">
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">{t('sessions.lapDeltaTrend')}</Text>
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('sessions.avgPerLap', { delta: getAverageLapDeltaLabel(sessionDetail, t('common.tbd')) })}
                </Text>
              </View>
              <View className="flex-row gap-1.5 items-end h-16">
                {trendBars.map((bar) => (
                  <View key={bar.lap} className="flex-1 items-center">
                    <View
                      className={`w-full rounded-md ${bar.best ? 'bg-violet-400' : 'bg-zinc-300 dark:bg-zinc-700'}`}
                      style={{ height: `${bar.height}%` }}
                    />
                  </View>
                ))}
              </View>
              <View className="flex-row justify-between mt-1">
                <Text className="text-xs text-zinc-400 dark:text-zinc-500">
                  {t('sessions.lapLabel', { number: trendBars[0]?.lap ?? 0 })}
                </Text>
                <Text className="text-xs text-zinc-400 dark:text-zinc-500">
                  {t('sessions.lapLabel', { number: trendBars[trendBars.length - 1]?.lap ?? 0 })}
                </Text>
              </View>
            </View>
          </Card>

          {lapBreakdownItems.length > 0 ? (
            <LapBreakdown laps={lapBreakdownItems} accentColor="violet" />
          ) : (
            <Card>
              <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('sessions.noLapDataYet')}</Text>
            </Card>
          )}

          <Card>
            <View className="flex-row items-center justify-between mb-3">
              <View>
                <Text className="text-sm font-medium text-zinc-900 dark:text-white">{t('sessions.sessionNotes')}</Text>
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">{t('sessions.sessionNotesSubtitle')}</Text>
              </View>
              <Pressable
                onPress={() => {
                  setIsEditing(!isEditing);
                  cancelEditingNote();
                  setNewNote('');
                }}
                className="rounded-full px-4 py-2"
                hitSlop={8}
              >
                <Text className="text-sm font-medium text-violet-400">
                  {isEditing ? t('common.done') : t('common.edit')}
                </Text>
              </Pressable>
            </View>
            <View className="gap-2">
              {sessionDetail?.notes.length ? (
                sessionDetail.notes.map((note) => (
                  <View key={note.id}>
                    {editingNoteId === note.id ? (
                      <View className="rounded-2xl bg-zinc-50 dark:bg-black/20 border border-violet-400/40 p-4">
                        <TextInput
                          style={{ color: isDark ? '#e4e4e7' : '#3f3f46', fontSize: 15, padding: 0, minHeight: 48 }}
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
                            <Text className="text-sm font-medium text-zinc-600 dark:text-zinc-300">{t('common.cancel')}</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => handleUpdateNote(note.id)}
                            className="rounded-xl px-5 py-2.5 bg-violet-500"
                            hitSlop={4}
                          >
                            <Text className="text-sm font-medium text-white">{t('common.save')}</Text>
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
                            <Ionicons name="remove-circle" size={22} color="#ef4444" />
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={isEditing ? () => startEditingNote(note) : undefined}
                          disabled={!isEditing}
                          className="flex-1 rounded-2xl bg-zinc-50 dark:bg-black/20 px-4 py-3 border border-zinc-100 dark:border-white/5"
                        >
                          <Text className="text-sm text-zinc-700 dark:text-zinc-200 leading-5">{note.note}</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))
              ) : !isEditing ? (
                <View className="rounded-2xl bg-zinc-50 dark:bg-black/20 px-4 py-3 border border-zinc-100 dark:border-white/5">
                  <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('sessions.noSessionNotesYet')}</Text>
                </View>
              ) : null}

              {isEditing ? (
                <View className="rounded-2xl bg-zinc-50 dark:bg-black/20 border border-dashed border-zinc-300 dark:border-white/10 p-4">
                  <TextInput
                    style={{ color: isDark ? '#e4e4e7' : '#3f3f46', fontSize: 15, padding: 0, minHeight: 44 }}
                    placeholder={t('sessions.addSessionNotePlaceholder')}
                    placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
                    value={newNote}
                    onChangeText={setNewNote}
                    onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 300)}
                    multiline
                  />
                  {newNote.trim().length > 0 ? (
                    <Pressable
                      onPress={handleAddNote}
                      className="mt-3 self-end rounded-xl px-5 py-2.5 bg-violet-500"
                      hitSlop={4}
                    >
                      <Text className="text-sm font-medium text-white">{t('circuits.addNote')}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          </Card>
        </View>

        <View className="px-5 pb-5 pt-1 flex-row gap-3">
          <Pressable
            onPress={handleExportData}
            // Developer path: the raw JSON export (full telemetry, IMU,
            // quarantine) stays reachable behind a long-press only.
            onLongPress={RAW_DATA_EXPORT_ENABLED ? () => {
              if (sessionDetail) {
                void Promise.all([
                  getImuSamplesForSession(db, sessionDetail.session.id).catch(() => []),
                  getRejectedGpsPointsForSession(db, sessionDetail.session.id).catch(() => []),
                ]).then(([imuSamples, rejectedGpsPoints]) =>
                  shareSessionDataExport(sessionDetail, imuSamples, rejectedGpsPoints)
                );
              }
            } : undefined}
            disabled={!sessionDetail}
            className="flex-1 rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 py-3.5 items-center"
          >
            <View className="flex-row items-center gap-1.5">
              {!hasProAccess ? <Ionicons name="lock-closed" size={13} color="#8b5cf6" /> : null}
              <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                {t('sessions.exportData')}
              </Text>
            </View>
          </Pressable>
          <Pressable
            onPress={share.openShareSheet}
            disabled={share.isSharing || !sessionDetail}
            className={`flex-1 rounded-2xl py-3.5 items-center ${share.isSharing || !sessionDetail ? 'bg-violet-500/60' : 'bg-violet-500'}`}
          >
            <Text className="text-sm font-semibold text-white">
              {share.isSharing ? t('sessions.preparingShare') : t('sessions.share')}
            </Text>
          </Pressable>
          <Pressable
            onPress={handleDeleteSession}
            className="rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 py-3.5 px-3.5 items-center justify-center"
          >
            <Ionicons name="trash-outline" size={18} color="#ef4444" />
          </Pressable>
        </View>

        {sessionDetail ? (
          <View
            ref={storyCardRef}
            collapsable={false}
            pointerEvents="none"
            style={{ position: 'absolute', left: -10000, top: 0 }}
          >
            <SessionStoryCard
              sessionName={sessionDetail.session.name ?? t('sessions.recordedSession')}
              circuitName={displayTrackTitle ?? sessionDetail.track.name}
              location={displayTrackLocation}
              car={sessionDetail.session.car}
              bestLap={formatLapTime(bestLapMs)}
              totalLaps={`${sessionDetail.session.totalLaps}`}
              topSpeed={formatSpeed(topSpeedKph, t('common.tbd'))}
              bestLapLabel={t('sessions.storyBestLap')}
              totalLapsLabel={t('sessions.storyTotalLaps')}
              topSpeedLabel={t('sessions.storyTopSpeed')}
              variant={share.storyTemplate}
              backgroundImageUri={share.photoUri ?? undefined}
              racingLinePoints={getBestLapRacingLine(sessionDetail)}
              gpsUnavailableLabel={t('sessions.storyGpsUnavailable')}
            />
          </View>
        ) : null}

        {sessionDetail ? (
          <View
            ref={xPostCardRef}
            collapsable={false}
            pointerEvents="none"
            style={{ position: 'absolute', left: -10000, top: 0 }}
          >
            <XPostCard
              sessionName={sessionDetail.session.name ?? t('sessions.recordedSession')}
              circuitName={displayTrackTitle ?? sessionDetail.track.name}
              location={displayTrackLocation}
              car={sessionDetail.session.car}
              bestLap={formatLapTime(bestLapMs)}
              totalLaps={`${sessionDetail.session.totalLaps}`}
              topSpeed={formatSpeed(topSpeedKph, t('common.tbd'))}
              bestLapLabel={t('sessions.storyBestLap')}
              totalLapsLabel={t('sessions.storyTotalLaps')}
              topSpeedLabel={t('sessions.storyTopSpeed')}
            />
          </View>
        ) : null}
      </ScrollView>
      {sideColumn && (
        <SideColumn column={sideColumn}>
          {onBack && (
            <SideColumnButton onPress={onBack} accessibilityLabel={t('common.back')}>
              <Ionicons name="chevron-back" size={22} color={isDark ? '#e4e4e7' : '#3f3f46'} />
            </SideColumnButton>
          )}
        </SideColumn>
      )}

      {completion && completionOutcome && sessionDetail && displayTrackTitle ? (
        <SessionCompleteDialog
          trackId={sessionDetail.track.id}
          trackTitle={displayTrackTitle}
          outcome={completionOutcome}
          bestLapMs={bestLapMs}
          isBestLapEstimated={bestLap?.lapTimeMs === bestLapMs && bestLap?.isTimingEstimated === 1}
          improvementMs={
            bestLapMs !== null && completion.previousTrackBestLapMs !== null
              ? completion.previousTrackBestLapMs - bestLapMs
              : null
          }
          offerShare={offerShareOnCompletion}
          onShared={() => setIsSharedNow(true)}
          onClose={handleCloseCompletion}
        />
      ) : null}

      <ShareSheetModal
        visible={share.isShareSheetVisible}
        onClose={() => share.setIsShareSheetVisible(false)}
        onSelectInstagramStory={share.openInstagramStoryPreview}
        onSelectXPost={share.openXPostPreview}
      />

      <StoryPreviewModal
        visible={share.isStoryPreviewVisible}
        isSharing={share.isSharing}
        storyTemplate={share.storyTemplate}
        photoUri={share.photoUri}
        storyCardData={sessionDetail ? {
          sessionName: sessionDetail.session.name ?? t('sessions.recordedSession'),
          circuitName: displayTrackTitle ?? sessionDetail.track.name,
          location: displayTrackLocation,
          car: sessionDetail.session.car,
          bestLap: formatLapTime(bestLapMs),
          totalLaps: `${sessionDetail.session.totalLaps}`,
          topSpeed: formatSpeed(topSpeedKph, t('common.tbd')),
          racingLinePoints: getBestLapRacingLine(sessionDetail),
        } : null}
        onClose={share.closeStoryPreview}
        onShare={share.handleShareSession}
        onSaveToGallery={share.handleSaveToGallery}
        onPickPhoto={share.handlePickPhoto}
        onTemplateChange={share.onTemplateChange}
      />

      <XPostPreviewModal
        visible={share.isXPostPreviewVisible}
        isSharing={share.isSharing}
        cardData={sessionDetail ? {
          sessionName: sessionDetail.session.name ?? t('sessions.recordedSession'),
          circuitName: displayTrackTitle ?? sessionDetail.track.name,
          location: displayTrackLocation,
          car: sessionDetail.session.car,
          bestLap: formatLapTime(bestLapMs),
          totalLaps: `${sessionDetail.session.totalLaps}`,
          topSpeed: formatSpeed(topSpeedKph, t('common.tbd')),
        } : null}
        onClose={share.closeXPostPreview}
        onShare={share.handleShareToX}
        onSaveToGallery={share.handleSaveXPostToGallery}
      />
    </View>
    </KeyboardAvoidingView>
  );
}
