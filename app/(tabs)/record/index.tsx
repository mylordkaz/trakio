import { useMemo, useCallback, useEffect, useRef, useState } from 'react';
import { isTimingConfigured } from '@/utils/timing';
import { View, Text, ScrollView, Pressable, TextInput } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withRepeat, withTiming, Easing, cancelAnimation } from 'react-native-reanimated';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { bleedSides, sideInsets } from '@/utils/safeAreaLayout';
import { useSideColumn } from '@/hooks/useSideColumn';
import { leadingPaneInsets, trailingPaneInsets, useSplitLayout } from '@/hooks/useSplitLayout';
import TrackMapPane from '@/components/circuits/TrackMapPane';
import { SideColumn, SideColumnButton } from '@/components/SideColumn';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Battery from 'expo-battery';
import { useT } from '@/hooks/useT';
import Card from '@/components/Card';
import EditableSessionTitle from '@/components/EditableSessionTitle';
import ProLimitModal from '@/components/ProLimitModal';
import type { TrackListItem } from '@/db';
import { getNextSessionNumber, getOrCreateDefaultUserProfile, getTrackById, getTrackSessionSummary, listTracks } from '@/db';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useHeaderGradient } from '@/hooks/useHeaderGradient';
import { useMenu } from '@/contexts/MenuContext';
import { useExternalGps } from '@/contexts/ExternalGpsContext';
import { useEntitlements } from '@/contexts/EntitlementContext';
import { isSessionQuotaExempt } from '@/services/entitlements';
import { fetchTrackWeather, type TrackWeather } from '@/services/weather';
import {
  FREE_SESSION_LIMIT,
  getSessionQuota,
  type SessionQuota,
} from '@/services/session-quota';
import {
  getCurrentLocationSample,
  getForegroundLocationPermissionState,
  requestForegroundLocationPermission,
} from '@/telemetry/location';
import { formatLapTime } from '@/utils/format';
import { haversineDistanceMeters } from '@/utils/geo';
import {
  getTrackDisplayTitle,
  getTrackSearchText,
  localizeTrack,
} from '@/utils/track-localization';

type ChecklistItemKey = 'gpsLock' | 'battery' | 'startFinishLineSet';

type ChecklistStatus = 'ready' | 'warning' | 'error';

// The checklist holds what a value *is*, not its translated text: a stored
// string would not follow a language change, and making the effect that
// builds it depend on the translator would repeat its database, weather,
// location and battery work on every switch.
type ChecklistValue = { kind: 'key'; key: string } | { kind: 'text'; text: string };

type ChecklistItem = {
  key: ChecklistItemKey;
  value: ChecklistValue;
  status: ChecklistStatus;
};

const AUTO_SELECT_MAX_DISTANCE_M = 2000;

function getChecklistValueClass(status: ChecklistStatus) {
  switch (status) {
    case 'ready':
      return 'text-emerald-400';
    case 'warning':
      return 'text-amber-400';
    case 'error':
      return 'text-red-400';
  }
}

export default function PreSessionScreen() {
  const t = useT();
  const router = useRouter();
  const { trackId } = useLocalSearchParams<{ trackId?: string }>();
  const db = useSQLiteContext();
  const windowInsets = useSafeAreaInsets();
  const sideColumn = useSideColumn();
  const split = useSplitLayout();
  const isWide = split !== null;
  // Beside the map pane the screen keeps only the insets it does not share
  // with it.
  const insets = split ? trailingPaneInsets(windowInsets, split) : windowInsets;
  const [circuits, setCircuits] = useState<TrackListItem[]>([]);
  const [selectedCircuit, setSelectedCircuit] = useState<TrackListItem | null>(null);
  const [showCircuitPicker, setShowCircuitPicker] = useState(false);
  const [isLoadingCircuits, setIsLoadingCircuits] = useState(true);
  const [loadErrorKey, setLoadErrorKey] = useState<string | null>(null);
  // The key is stored, not the message: a translated string held in
  // state would not follow a language change, and making the effect
  // that sets it depend on the translator would re-run a data load.
  const loadError = loadErrorKey ? t(loadErrorKey) : null;
  const [trackSummary, setTrackSummary] = useState<{ lastVisit: string | null; bestLapMs: number | null }>({
    lastVisit: null,
    bestLapMs: null,
  });
  const [sessionNumber, setSessionNumber] = useState(1);
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([
    { key: 'gpsLock', value: { kind: 'key', key: 'telemetry.searching' }, status: 'warning' },
    { key: 'battery', value: { kind: 'key', key: 'common.tbd' }, status: 'warning' },
    { key: 'startFinishLineSet', value: { kind: 'key', key: 'common.tbd' }, status: 'warning' },
  ]);
  const [weather, setWeather] = useState<TrackWeather | null>(null);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const gradientColors = useHeaderGradient('emerald');
  const { openMenu, locale } = useMenu();
  const { selectedDevice } = useExternalGps();
  const { accessStatus } = useEntitlements();
  const quotaExempt = isSessionQuotaExempt(accessStatus);
  const [userCar, setUserCar] = useState<string | null>(null);
  const [customSessionTitle, setCustomSessionTitle] = useState<string | null>(null);
  const [hasManualTrackSelection, setHasManualTrackSelection] = useState(false);
  const [hasResolvedAutoSelection, setHasResolvedAutoSelection] = useState(false);
  const [sessionQuota, setSessionQuota] = useState<SessionQuota | null>(null);
  const [isCheckingQuota, setIsCheckingQuota] = useState(false);
  const [showLimitModal, setShowLimitModal] = useState(false);
  const quotaRefreshGenerationRef = useRef(0);
  const latestQuotaRef = useRef<SessionQuota | null>(null);
  const pulseOpacity = useSharedValue(1);
  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulseOpacity.value }));

  useEffect(() => {
    pulseOpacity.set(
      withRepeat(withTiming(0.3, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1, true)
    );
  }, [pulseOpacity]);

  const badgeOpacity = useSharedValue(0.5);
  const badgeStyle = useAnimatedStyle(() => ({ opacity: badgeOpacity.value }));
  const [circuitSearch, setCircuitSearch] = useState('');
  const sessionTitle: string = customSessionTitle ?? (t('preSession.sessionTitle', { number: sessionNumber }) as string);
  const displaySelectedCircuit = selectedCircuit
    ? localizeTrack(selectedCircuit, locale)
    : null;

  const filteredCircuits = useMemo(() => {
    if (!circuitSearch.trim()) return circuits;
    const query = circuitSearch.toLocaleLowerCase(locale).trim();
    return circuits.filter((circuit) =>
      getTrackSearchText(circuit, locale).includes(query)
    );
  }, [circuits, circuitSearch, locale]);

  useEffect(() => {
    let isMounted = true;

    async function loadCircuits() {
      try {
        setIsLoadingCircuits(true);
        const nextCircuits = await listTracks(db);

        if (!isMounted) {
          return;
        }

        setCircuits(nextCircuits);
        setSelectedCircuit((currentCircuit) => {
          if (currentCircuit) {
            return nextCircuits.find((circuit) => circuit.id === currentCircuit.id) ?? null;
          }

          return null;
        });
        setLoadErrorKey(null);
      } catch {
        if (!isMounted) {
          return;
        }

        setLoadErrorKey('circuits.loadError');
      } finally {
        if (isMounted) {
          setIsLoadingCircuits(false);
        }
      }
    }

    void loadCircuits();

    return () => {
      isMounted = false;
    };
  }, [db]);

  useEffect(() => {
    getOrCreateDefaultUserProfile(db).then((user) => setUserCar(user.car));
  }, [db]);

  useEffect(() => {
    if (!trackId || circuits.length === 0) {
      return;
    }

    const match = circuits.find((c) => c.id === trackId);
    if (match) {
      // The param is a one-shot command from the circuit screen, not derived state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedCircuit(match);
      setHasManualTrackSelection(true);
    }
    router.setParams({ trackId: undefined });
  }, [router, trackId, circuits]);

  useEffect(() => {
    let isMounted = true;

    async function autoSelectNearestTrack() {
      if (hasManualTrackSelection || hasResolvedAutoSelection || circuits.length === 0) {
        return;
      }

      try {
        let permissionState = await getForegroundLocationPermissionState();

        if (permissionState === 'undetermined') {
          permissionState = await requestForegroundLocationPermission();
        }

        if (permissionState !== 'granted') {
          if (isMounted) {
            setHasResolvedAutoSelection(true);
          }
          return;
        }

        const locationSample = await getCurrentLocationSample();

        if (!locationSample) {
          if (isMounted) {
            setHasResolvedAutoSelection(true);
          }
          return;
        }

        let nearestCircuit: TrackListItem | null = null;
        let nearestDistanceM = Number.POSITIVE_INFINITY;

        for (const circuit of circuits) {
          if (circuit.centerLatitude === null || circuit.centerLongitude === null) {
            continue;
          }

          const distanceM = haversineDistanceMeters(
            locationSample.lat,
            locationSample.lng,
            circuit.centerLatitude,
            circuit.centerLongitude
          );

          if (distanceM < nearestDistanceM) {
            nearestDistanceM = distanceM;
            nearestCircuit = circuit;
          }
        }

        if (!isMounted) {
          return;
        }

        if (nearestCircuit && nearestDistanceM <= AUTO_SELECT_MAX_DISTANCE_M) {
          setSelectedCircuit(nearestCircuit);
        }

        setHasResolvedAutoSelection(true);
      } catch {
        if (isMounted) {
          setHasResolvedAutoSelection(true);
        }
      }
    }

    void autoSelectNearestTrack();

    return () => {
      isMounted = false;
    };
  }, [circuits, hasManualTrackSelection, hasResolvedAutoSelection]);

  useEffect(() => {
    let isMounted = true;

    async function loadTrackSummary() {
      if (!selectedCircuit) {
        if (isMounted) {
          setTrackSummary({ lastVisit: null, bestLapMs: null });
        }
        return;
      }

      try {
        const summary = await getTrackSessionSummary(db, selectedCircuit.id);

        if (!isMounted) {
          return;
        }

        setTrackSummary(summary);
      } catch {
        if (!isMounted) {
          return;
        }

        setTrackSummary({ lastVisit: null, bestLapMs: null });
      }
    }

    void loadTrackSummary();

    return () => {
      isMounted = false;
    };
  }, [db, selectedCircuit]);

  useEffect(() => {
    let isMounted = true;

    async function loadWeather() {
      if (
        !selectedCircuit ||
        selectedCircuit.centerLatitude === null ||
        selectedCircuit.centerLongitude === null
      ) {
        if (isMounted) {
          setWeather(null);
        }
        return;
      }

      setWeather(null);

    try {
        const nextWeather = await fetchTrackWeather(
          selectedCircuit.centerLatitude,
          selectedCircuit.centerLongitude
        );

        if (!isMounted) {
          return;
        }

        setWeather(nextWeather);
      } catch {
        if (!isMounted) {
          return;
        }

        setWeather(null);
      }
    }

    void loadWeather();

    return () => {
      isMounted = false;
    };
  }, [selectedCircuit]);

  useEffect(() => {
    let isMounted = true;

    async function loadChecklist() {
      let gpsItem: ChecklistItem = {
        key: 'gpsLock',
        value: { kind: 'key', key: 'telemetry.searching' },
        status: 'warning',
      };
      let batteryItem: ChecklistItem = {
        key: 'battery',
        value: { kind: 'key', key: 'common.tbd' },
        status: 'warning',
      };
      let startFinishItem: ChecklistItem = {
        key: 'startFinishLineSet',
        value: { kind: 'key', key: 'common.tbd' },
        status: 'warning',
      };

      if (selectedDevice) {
        // The device only connects once recording starts, so selection is the
        // strongest pre-session signal; a failed connect falls back to phone
        // GPS in the recording flow.
        gpsItem = {
          key: 'gpsLock',
          value: { kind: 'text', text: selectedDevice.name },
          status: 'ready',
        };
      } else {
        try {
          let permissionState = await getForegroundLocationPermissionState();

          if (permissionState === 'undetermined') {
            permissionState = await requestForegroundLocationPermission();
          }

          if (permissionState === 'denied') {
            gpsItem = {
              key: 'gpsLock',
              value: { kind: 'key', key: 'telemetry.blocked' },
              status: 'error',
            };
          } else if (permissionState === 'granted') {
            const locationSample = await getCurrentLocationSample();
            const accuracyM = locationSample?.accuracyM ?? null;

            if (accuracyM === null) {
              gpsItem = {
                key: 'gpsLock',
                value: { kind: 'key', key: 'telemetry.searching' },
                status: 'warning',
              };
            } else if (accuracyM <= 10) {
              gpsItem = {
                key: 'gpsLock',
                value: { kind: 'key', key: 'telemetry.strong' },
                status: 'ready',
              };
            } else {
              gpsItem = {
                key: 'gpsLock',
                value: { kind: 'key', key: 'telemetry.weak' },
                status: 'warning',
              };
            }
          }
        } catch {
          gpsItem = {
            key: 'gpsLock',
            value: { kind: 'key', key: 'telemetry.searching' },
            status: 'warning',
          };
        }
      }

      try {
        const batteryLevel = await Battery.getBatteryLevelAsync();

        batteryItem = {
          key: 'battery',
          value: { kind: 'text', text: `${Math.round(batteryLevel * 100)}%` },
          status: 'ready',
        };
      } catch {
        batteryItem = {
          key: 'battery',
          value: { kind: 'key', key: 'common.tbd' },
          status: 'warning',
        };
      }

      if (selectedCircuit) {
        try {
          const trackDetail = await getTrackById(db, selectedCircuit.id);
          const hasStartFinishLine = isTimingConfigured(trackDetail?.timingLines ?? []);

          startFinishItem = {
            key: 'startFinishLineSet',
            value: { kind: 'key', key: hasStartFinishLine ? 'common.ok' : 'common.tbd' },
            status: hasStartFinishLine ? 'ready' : 'error',
          };
        } catch {
          startFinishItem = {
            key: 'startFinishLineSet',
            value: { kind: 'key', key: 'common.tbd' },
            status: 'error',
          };
        }
      }

      if (!isMounted) {
        return;
      }

      setChecklistItems([gpsItem, batteryItem, startFinishItem]);
    }

    void loadChecklist();

    return () => {
      isMounted = false;
    };
  }, [db, selectedCircuit, selectedDevice]);

  useEffect(() => {
    // A quota computed under the previous entitlement must not gate the next
    // one: a just-upgraded pro user would otherwise hit a stale free-tier
    // block from the superseded-read fallback.
    latestQuotaRef.current = null;
  }, [db, quotaExempt]);

  const refreshQuota = useCallback(async (): Promise<SessionQuota | null> => {
    const generation = ++quotaRefreshGenerationRef.current;
    const quota = await getSessionQuota(db, quotaExempt);
    if (generation !== quotaRefreshGenerationRef.current) {
      // A superseded read means a fresher concurrent refresh won; its result
      // must still gate the caller rather than letting null skip the check.
      return latestQuotaRef.current;
    }

    latestQuotaRef.current = quota;
    setSessionQuota(quota);
    return quota;
  }, [db, quotaExempt]);

  useFocusEffect(
    useCallback(() => {
      setCustomSessionTitle(null);

      let isMounted = true;
      void getNextSessionNumber(db)
        .then((next) => {
          if (isMounted) {
            setSessionNumber(next);
          }
        })
        .catch(() => undefined);

      return () => { isMounted = false; };
    }, [db])
  );

  useFocusEffect(
    useCallback(() => {
      void refreshQuota().catch(() => undefined);
    }, [refreshQuota]),
  );

  function navigateToRecording() {
    if (!selectedCircuit) {
      return;
    }

    router.push({
      pathname: '/(tabs)/record/recording',
      params: {
        trackId: selectedCircuit.id,
        sessionName: sessionTitle,
        condition: weather?.conditionKey ?? '',
        temperatureC: weather?.temperatureC != null ? String(weather.temperatureC) : '',
      },
    });
  }

  async function handleStartSession() {
    if (!selectedCircuit || isCheckingQuota) {
      return;
    }

    setIsCheckingQuota(true);
    try {
      const quota = await refreshQuota();
      if (quota && !quota.canRecord) {
        setShowLimitModal(true);
        return;
      }

      navigateToRecording();
    } catch {
      // Quota lookup must not make GPS recording depend on a non-critical read.
      navigateToRecording();
    } finally {
      setIsCheckingQuota(false);
    }
  }

  function formatTrackLength(lengthMeters: number | null) {
    if (lengthMeters === null) {
      return t('common.tbd');
    }

    return `${(lengthMeters / 1000).toFixed(3)} km`;
  }

  function formatLastVisit(value: string | null) {
    if (!value) {
      return t('common.tbd');
    }

    return new Date(value).toLocaleDateString(locale === 'ja' ? 'ja-JP' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  function formatTemperature(value: number | null) {
    if (value === null) {
      return t('common.tbd');
    }

    return `${Math.round(value)}°C`;
  }

  function formatWindSpeed(value: number | null) {
    if (value === null) {
      return t('common.tbd');
    }

    return `${Math.round(value)} km/h`;
  }

  const readyChecklistCount = checklistItems.filter((item) => item.status === 'ready').length;
  const isSessionReady =
    checklistItems.find((i) => i.key === 'gpsLock')?.status === 'ready' &&
    checklistItems.find((i) => i.key === 'startFinishLineSet')?.status === 'ready';

  useEffect(() => {
    if (isSessionReady) {
      badgeOpacity.set(1);
      badgeOpacity.set(
        withRepeat(withTiming(0.5, { duration: 1200, easing: Easing.inOut(Easing.ease) }), -1, true)
      );
    } else {
      cancelAnimation(badgeOpacity);
      badgeOpacity.set(withTiming(0.5, { duration: 300 }));
    }
  }, [isSessionReady, badgeOpacity]);

  const content = (
    <View className="flex-1 bg-zinc-50 dark:bg-zinc-900 overflow-hidden">
      <ScrollView
        contentContainerStyle={{ paddingBottom: 40, ...sideInsets(insets) }}
        showsVerticalScrollIndicator={false}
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
          <View className="flex-row items-center justify-between mb-3">
            <View className="flex-row items-center gap-3">
              {!sideColumn && (
                <Pressable onPress={openMenu} hitSlop={8}>
                  <Ionicons name="menu" size={22} color={isDark ? '#a1a1aa' : '#71717a'} />
                </Pressable>
              )}
              <Text className="text-xs text-zinc-500 dark:text-zinc-400">{t('preSession.title')}</Text>
            </View>
            <Animated.View style={badgeStyle} className="flex-row items-center gap-2 rounded-full bg-emerald-500/15 dark:bg-emerald-500/30 px-3 py-1.5 border border-emerald-600/30 dark:border-emerald-400/40">
              <View className="h-2.5 w-2.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
              <Text className="text-sm font-medium text-emerald-700 dark:text-emerald-400">{t('session.ready')}</Text>
            </Animated.View>
          </View>

          {/* Title + READY badge */}
          <View className="mb-4">
            <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('preSession.readyToRecord')}</Text>
            <EditableSessionTitle title={sessionTitle} onChangeTitle={(t) => setCustomSessionTitle(t)} />
          </View>

          {/* Track Selection */}
          <View className="rounded-3xl bg-white/80 dark:bg-black/40 border border-zinc-200 dark:border-white/10 p-4">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('preSession.selectedCircuit')}</Text>
              <Pressable onPress={() => { setShowCircuitPicker(!showCircuitPicker); setCircuitSearch(''); }}>
                <Text className="text-sm font-medium text-emerald-400">
                  {showCircuitPicker ? t('common.done') : t('common.change')}
                </Text>
              </Pressable>
            </View>

            {isLoadingCircuits ? (
              <View className="rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-3">
                <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('circuits.loadingTracks')}</Text>
              </View>
            ) : loadError ? (
              <View className="rounded-2xl bg-red-500/10 border border-red-500/20 px-3 py-3">
                <Text className="text-sm text-red-700 dark:text-red-200">{loadError}</Text>
              </View>
            ) : !selectedCircuit && circuits.length === 0 ? (
              <View className="rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-3">
                <Text className="text-sm font-medium text-zinc-900 dark:text-white">{t('circuits.noTracksFound')}</Text>
                <Text className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                  {t('circuits.noTracksFoundHint')}
                </Text>
              </View>
            ) : !selectedCircuit && !showCircuitPicker && !hasResolvedAutoSelection ? (
              <Animated.View style={pulseStyle} className="rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-3">
                <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('preSession.detectingTrack')}</Text>
              </Animated.View>
            ) : !selectedCircuit && !showCircuitPicker ? (
              <Pressable
                onPress={() => { setShowCircuitPicker(true); setCircuitSearch(''); }}
                className="flex-row items-center justify-between rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-3"
              >
                <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('preSession.selectTrack')}</Text>
                <Ionicons name="chevron-forward" size={16} color="#71717a" />
              </Pressable>
            ) : selectedCircuit && !showCircuitPicker ? (
              <Pressable onPress={() => setShowCircuitPicker(true)}>
                <View className="flex-row items-center justify-between">
                  <View className="flex-1">
                    <Text className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-white">
                      {getTrackDisplayTitle(selectedCircuit, locale)}
                    </Text>
                    <Text className="text-sm text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {[displaySelectedCircuit?.country, formatTrackLength(selectedCircuit.lengthMeters), t('preSession.cornersCount', { count: selectedCircuit.corners ?? 0 })]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="#71717a" />
                </View>
                <View className="flex-row gap-2 mt-3">
                  <View className="flex-1 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-2">
                    <Text className="text-xs text-zinc-400 dark:text-zinc-500 mb-0.5">{t('preSession.lastVisit')}</Text>
                    <Text className="text-sm font-medium text-zinc-900 dark:text-white">{formatLastVisit(trackSummary.lastVisit)}</Text>
                  </View>
                  <View className="flex-1 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-2">
                    <Text className="text-xs text-zinc-400 dark:text-zinc-500 mb-0.5">{t('session.bestLap')}</Text>
                    <Text className="text-sm font-medium text-zinc-900 dark:text-white">{formatLapTime(trackSummary.bestLapMs)}</Text>
                  </View>
                </View>
              </Pressable>
            ) : (
              <View className="gap-2">
                <View className="flex-row items-center rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-2">
                  <Ionicons name="search" size={16} color={isDark ? '#a1a1aa' : '#71717a'} />
                  <TextInput
                    className="flex-1 ml-2 text-sm text-zinc-900 dark:text-white p-0"
                    placeholder={t('circuits.searchTracks')}
                    placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
                    value={circuitSearch}
                    onChangeText={setCircuitSearch}
                    autoCorrect={false}
                  />
                  {circuitSearch.length > 0 && (
                    <Pressable onPress={() => setCircuitSearch('')} hitSlop={8}>
                      <Ionicons name="close-circle" size={16} color={isDark ? '#71717a' : '#a1a1aa'} />
                    </Pressable>
                  )}
                </View>
                <ScrollView
                  style={{ maxHeight: 250 }}
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {filteredCircuits.length > 0 ? (
                    filteredCircuits.map((circuit) => (
                      <Pressable
                        key={circuit.id}
                        onPress={() => {
                          setSelectedCircuit(circuit);
                          setHasManualTrackSelection(true);
                          setShowCircuitPicker(false);
                          setCircuitSearch('');
                        }}
                        className={`flex-row items-center justify-between rounded-2xl px-3 py-2.5 mb-2 border ${
                          selectedCircuit?.id === circuit.id
                            ? 'bg-emerald-500/10 border-emerald-400/30'
                            : 'bg-zinc-100 dark:bg-white/5 border-zinc-200 dark:border-white/10'
                        }`}
                      >
                        <View>
                          <Text className="text-sm font-medium text-zinc-900 dark:text-white">
                            {getTrackDisplayTitle(circuit, locale)}
                          </Text>
                          <Text className="text-xs text-zinc-400 dark:text-zinc-500">
                            {formatTrackLength(circuit.lengthMeters)} · {t('preSession.cornersCount', { count: circuit.corners ?? 0 })}
                          </Text>
                        </View>
                        {selectedCircuit?.id === circuit.id && (
                          <Ionicons name="checkmark" size={16} color="#34d399" />
                        )}
                      </Pressable>
                    ))
                  ) : (
                    <View className="rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-3 py-3">
                      <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('circuits.noTracksFound')}</Text>
                    </View>
                  )}
                </ScrollView>
              </View>
            )}
          </View>

          {/* Car */}
          <Pressable
            onPress={() => router.push('/profile')}
            className="mt-3 rounded-3xl bg-white/80 dark:bg-black/40 border border-zinc-200 dark:border-white/10 px-4 py-3.5 flex-row items-center"
          >
            <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('profile.car')}</Text>
            <Text className={`flex-1 text-sm font-medium text-center ${userCar ? 'text-zinc-900 dark:text-white' : 'text-zinc-400 dark:text-zinc-500'}`}>
              {userCar ?? t('preSession.setCar')}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={isDark ? '#52525b' : '#a1a1aa'} />
          </Pressable>

          {/* Start button */}
          <View className="mt-4">
            {accessStatus === 'resolved_free' && sessionQuota?.limit != null ? (
              <View className="mb-2 flex-row items-center justify-between px-1">
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t('pro.sessionUsage', {
                    used: sessionQuota?.used ?? 0,
                    limit: sessionQuota?.limit ?? FREE_SESSION_LIMIT,
                  })}
                </Text>
                <Pressable onPress={() => router.push('/pro')} hitSlop={8}>
                  <Text className="text-xs font-medium text-violet-600 dark:text-violet-400">
                    {t('pro.viewPro')}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            <Pressable
              onPress={() => void handleStartSession()}
              disabled={isCheckingQuota}
              className="w-full rounded-2xl bg-emerald-500 py-4 items-center disabled:opacity-60"
            >
              <Text className="text-sm font-semibold text-black">
                {isCheckingQuota ? t('common.loading') : t('session.start')}
              </Text>
            </Pressable>
          </View>
        </LinearGradient>

        <View className="px-5 py-4 gap-4">
          {/* Conditions */}
          <View className="flex-row gap-3">
            <View className="flex-1 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-3">
              <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">{t('preSession.condition')}</Text>
              <Text className="text-2xl mb-1 text-center">{weather?.emoji ?? '—'}</Text>
              <Text className="text-sm font-semibold text-zinc-900 dark:text-white text-center">
                {weather ? t(`preSession.${weather.conditionKey}`) : t('common.tbd')}
              </Text>
            </View>
            <View className="flex-1 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-3">
              <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">{t('preSession.airTemp')}</Text>
              <View className="flex-1 justify-center">
                <Text className="text-lg font-semibold text-zinc-900 dark:text-white text-center">{formatTemperature(weather?.temperatureC ?? null)}</Text>
              </View>
            </View>
            <View className="flex-1 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-3">
              <Text className="text-xs text-zinc-500 dark:text-zinc-400 mb-1">{t('preSession.wind')}</Text>
              <View className="flex-1 justify-center">
                <Text className="text-lg font-semibold text-zinc-900 dark:text-white text-center">{formatWindSpeed(weather?.windSpeedKph ?? null)}</Text>
                <Text className="text-xs text-zinc-500 dark:text-zinc-400 text-center">{weather?.windDirectionCardinal ?? t('common.tbd')}</Text>
              </View>
            </View>
          </View>

          {/* Session Checklist */}
          <Card>
            <View className="flex-row items-center justify-between mb-3">
              <View>
                <Text className="text-sm font-medium text-zinc-900 dark:text-white">{t('preSession.sessionChecklist')}</Text>
                <Text className="text-xs text-zinc-500 dark:text-zinc-400">{t('preSession.checklistSubtitle')}</Text>
              </View>
              <Text className="text-sm text-emerald-400">{t('preSession.allReady', { count: readyChecklistCount, total: checklistItems.length })}</Text>
            </View>
            <View className="gap-2">
              {checklistItems.map((item) => (
                <View key={item.key} className="flex-row items-center justify-between rounded-2xl bg-zinc-50 dark:bg-black/20 px-3 py-2.5 border border-zinc-100 dark:border-white/5">
                  <Text className="text-sm text-zinc-900 dark:text-white">{t(`preSession.${item.key}`)}</Text>
                  <Text className={`text-sm font-medium ${getChecklistValueClass(item.status)}`}>{item.value.kind === 'key' ? t(item.value.key) : item.value.text}</Text>
                </View>
              ))}
            </View>
          </Card>
        </View>
      </ScrollView>
      <ProLimitModal
        visible={showLimitModal}
        used={sessionQuota?.used ?? 0}
        limit={sessionQuota?.limit ?? FREE_SESSION_LIMIT}
        onClose={() => setShowLimitModal(false)}
        onManageSessions={() => {
          setShowLimitModal(false);
          router.push('/(tabs)/sessions');
        }}
        onViewPro={() => {
          setShowLimitModal(false);
          router.push('/pro');
        }}
      />
      {sideColumn && (
        <SideColumn column={sideColumn}>
          <SideColumnButton onPress={openMenu} accessibilityLabel={t('common.openMenu')}>
            <Ionicons name="menu" size={22} color={isDark ? '#e4e4e7' : '#3f3f46'} />
          </SideColumnButton>
        </SideColumn>
      )}
    </View>
  );

  if (!isWide) {
    return content;
  }

  return (
    <View
      className={`flex-1 ${split === 'row' ? 'flex-row' : 'flex-col'} bg-zinc-50 dark:bg-zinc-900 overflow-hidden`}
    >
      <SafeAreaInsetsContext.Provider value={leadingPaneInsets(windowInsets, split)}>
        <View className="flex-1">
          <TrackMapPane key={selectedCircuit?.id ?? ''} trackId={selectedCircuit?.id ?? null} />
        </View>
      </SafeAreaInsetsContext.Provider>
      {/* Equal halves put the divider on the hinge of an unfolded display. */}
      <View
        className={`flex-1 ${split === 'row' ? 'border-l' : 'border-t'} border-zinc-200 dark:border-white/10 overflow-hidden`}
      >
        {content}
      </View>
    </View>
  );
}
