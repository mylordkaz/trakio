import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, View, Text, ScrollView, TextInput, Pressable, RefreshControl } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { bleedSides, sideInsets } from '@/utils/safeAreaLayout';
import { useSideColumn } from '@/hooks/useSideColumn';
import { leadingPaneInsets, trailingPaneInsets, useSplitLayout } from '@/hooks/useSplitLayout';
import { SideColumn, SideColumnButton } from '@/components/SideColumn';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useT } from '@/hooks/useT';
import StatusPill from '@/components/StatusPill';
import type { SessionListItem } from '@/db';
import { listSessions, deleteSession } from '@/db';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useHeaderGradient } from '@/hooks/useHeaderGradient';
import { useMenu } from '@/contexts/MenuContext';
import { formatLapTime } from '@/utils/format';
import { getTrackDisplayTitle } from '@/utils/track-localization';
import SessionDetailView from '@/components/sessions/SessionDetailView';

const FILTER_KEYS = ['sessions.all', 'sessions.recent', 'sessions.best'] as const;

function formatSessionDate(value: string, locale: string) {
  return new Date(value).toLocaleDateString(locale === 'ja' ? 'ja-JP' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatSessionTime(value: string, locale: string) {
  return new Date(value).toLocaleTimeString(locale === 'ja' ? 'ja-JP' : 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function SessionListScreen() {
  const t = useT();
  const windowInsets = useSafeAreaInsets();
  const sideColumn = useSideColumn();
  const split = useSplitLayout();
  const isWide = split !== null;
  // Beside the detail pane the list keeps only the insets it does not share
  // with it.
  const insets = split ? trailingPaneInsets(windowInsets, split) : windowInsets;
  const router = useRouter();
  const isFocused = useIsFocused();
  const {
    trackId,
    trackName: trackNameParam,
    selectedId: selectedIdParam,
    completed: completedParam,
  } = useLocalSearchParams<{
    trackId?: string;
    trackName?: string;
    selectedId?: string;
    completed?: string;
  }>();
  const db = useSQLiteContext();
  const [activeFilter, setActiveFilter] = useState(0);
  const [activeTrackFilter, setActiveTrackFilter] = useState<string | null>(null);
  const [activeTrackFilterName, setActiveTrackFilterName] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [loadedAtMs, setLoadedAtMs] = useState(() => Date.now());
  const [isLoading, setIsLoading] = useState(true);
  const [loadErrorKey, setLoadErrorKey] = useState<string | null>(null);
  // The key is stored, not the message: a translated string held in
  // state would not follow a language change, and making the effect
  // that sets it depend on the translator would re-run a data load.
  const loadError = loadErrorKey ? t(loadErrorKey) : null;
  const [editMode, setEditMode] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The session whose completion dialog is still to be shown in the pane.
  const [completedId, setCompletedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const gradientColors = useHeaderGradient('violet');
  const { openMenu, locale } = useMenu();

  useEffect(() => {
    if (!trackId) {
      return;
    }

    // The params are a one-shot command from the circuit screen, not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActiveTrackFilter(trackId);
    setActiveTrackFilterName(trackNameParam ?? null);
    router.replace('/(tabs)/sessions');
  }, [router, trackId, trackNameParam]);

  useEffect(() => {
    if (!selectedIdParam) return;

    // The params are a one-shot command from the detail screen on unfold, not
    // derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedId(selectedIdParam);
    setCompletedId(completedParam === '1' ? selectedIdParam : null);
    router.setParams({ selectedId: undefined, completed: undefined });
  }, [router, selectedIdParam, completedParam]);

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;

      async function loadSessions() {
        try {
          setIsLoading(true);
          const nextSessions = await listSessions(db);

          if (!isMounted) {
            return;
          }

          setSessions(nextSessions);
          setLoadedAtMs(Date.now());
          setLoadErrorKey(null);
        } catch {
          if (!isMounted) {
            return;
          }

          setLoadErrorKey('sessions.unableToLoadSession');
        } finally {
          if (isMounted) {
            setIsLoading(false);
          }
        }
      }

      void loadSessions();

      return () => {
        isMounted = false;
        setActiveTrackFilter(null);
        setActiveTrackFilterName(null);
      };
    }, [db])
  );

  const sessionTrackTitle = (session: SessionListItem) =>
    getTrackDisplayTitle(
      {
        id: session.trackId,
        name: session.trackName,
        layoutName: session.trackLayoutName,
      },
      locale,
    );

  const filteredSessions = sessions.filter((session) => {
    const dateLabel = formatSessionDate(session.startedAt, locale);
    const displayTrackName = sessionTrackTitle(session);
    const matchesTrack = !activeTrackFilter || session.trackId === activeTrackFilter;
    const matchesSearch =
      !search ||
      session.name.toLowerCase().includes(search.toLowerCase()) ||
      session.trackName.toLowerCase().includes(search.toLowerCase()) ||
      displayTrackName
        .toLocaleLowerCase(locale)
        .includes(search.toLocaleLowerCase(locale)) ||
      dateLabel.toLowerCase().includes(search.toLowerCase());
    const matchesFilter =
      activeFilter === 0 ||
      (activeFilter === 1 && (loadedAtMs - new Date(session.startedAt).getTime()) <= 7 * 24 * 60 * 60 * 1000) ||
      (activeFilter === 2 && session.displayStatus === 'Best');

    return matchesTrack && matchesSearch && matchesFilter;
  });

  // A selection that the current filter no longer lists falls back to the
  // first listed session, so the detail pane always shows something listed.
  const activeId =
    selectedId !== null && filteredSessions.some((session) => session.id === selectedId)
      ? selectedId
      : (filteredSessions[0]?.id ?? null);

  // Folding takes the pane away; once the user chose a session, whatever the
  // pane shows stays open as a pushed screen instead of vanishing, with its
  // completion dialog if due.
  const wasSplitRef = useRef(isWide);
  useEffect(() => {
    const wasSplit = wasSplitRef.current;
    wasSplitRef.current = isWide;
    if (wasSplit && !isWide && isFocused && selectedId !== null && activeId !== null) {
      router.push({
        pathname: '/(tabs)/sessions/detail',
        params: { id: activeId, completed: completedId === activeId ? '1' : undefined },
      });
    }
  }, [isWide, isFocused, selectedId, activeId, completedId, router]);

  const activeTrackSession = activeTrackFilter
    ? sessions.find((session) => session.trackId === activeTrackFilter) ?? null
    : null;
  const activeTrackName = !activeTrackFilter
    ? null
    : activeTrackSession
      ? sessionTrackTitle(activeTrackSession)
      : activeTrackFilterName
        ? getTrackDisplayTitle(
            { id: activeTrackFilter, name: activeTrackFilterName, layoutName: null },
            locale,
          )
        : null;

  const handleDeleteSession = useCallback(
    (session: SessionListItem) => {
      Alert.alert(
        t('sessions.deleteTitle'),
        t('sessions.deleteMessage', { name: session.name }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('common.delete'),
            style: 'destructive',
            onPress: async () => {
              await deleteSession(db, session.id);
              setSessions((prev) => prev.filter((s) => s.id !== session.id));
            },
          },
        ]
      );
    },
    [db, t]
  );

  // Quiet refetch after the detail pane edits a session; a failure leaves the
  // list as it is and the next focus reloads it.
  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await listSessions(db));
    } catch {
      return;
    }
  }, [db]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setActiveTrackFilter(null);
    setActiveTrackFilterName(null);
    setSearch('');
    setActiveFilter(0);
    try {
      const nextSessions = await listSessions(db);
      setSessions(nextSessions);
      setLoadedAtMs(Date.now());
      setLoadErrorKey(null);
    } catch {
      setLoadErrorKey('sessions.unableToLoadSession');
    } finally {
      setRefreshing(false);
    }
  }, [db]);

  const list = (
    <Pressable
      className="flex-1 bg-zinc-50 dark:bg-zinc-900 overflow-hidden"
      onPress={() => {
        if (editMode) {
          setEditMode(false);
        }
      }}
    >
      <ScrollView
        contentContainerStyle={{ paddingBottom: 40, ...sideInsets(insets) }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#8b5cf6" />
        }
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
            <View className="flex-row items-center gap-3">
              {!sideColumn && (
                <Pressable onPress={openMenu} hitSlop={8}>
                  <Ionicons name="menu" size={22} color={isDark ? '#a1a1aa' : '#71717a'} />
                </Pressable>
              )}
              <Text className="text-xs text-zinc-500 dark:text-zinc-400">{t('sessions.header')}</Text>
            </View>
            {!sideColumn && (
              <Pressable onPress={() => setEditMode((prev) => !prev)}>
                <Text className="text-base font-medium text-violet-400">
                  {editMode ? t('common.done') : t('common.edit')}
                </Text>
              </Pressable>
            )}
          </View>

          <View className="mb-5">
            <Text className="text-sm text-zinc-500 dark:text-zinc-400 mb-1">{t('sessions.subtitle')}</Text>
            <Text className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-white">{t('sessions.title')}</Text>
          </View>

          <View className="rounded-3xl bg-white/80 dark:bg-black/40 border border-zinc-200 dark:border-white/10 p-3">
            <View className="flex-row items-center gap-3 rounded-2xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 px-4 py-3">
              <Ionicons name="search" size={16} color={isDark ? '#a1a1aa' : '#71717a'} />
              <TextInput
                style={{ flex: 1, fontSize: 14, color: isDark ? '#fff' : '#18181b', padding: 0 }}
                placeholder={t('sessions.searchPlaceholder')}
                placeholderTextColor={isDark ? '#a1a1aa' : '#71717a'}
                value={search}
                onChangeText={setSearch}
              />
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingTop: 12 }}
            >
              {FILTER_KEYS.map((key, index) => (
                <Pressable
                  key={key}
                  onPress={() => setActiveFilter(index)}
                  className={`rounded-full px-3 py-1.5 border ${
                    activeFilter === index
                      ? 'bg-violet-500 border-violet-400'
                      : 'bg-zinc-200 dark:bg-white/10 border-zinc-200 dark:border-white/10'
                  }`}
                >
                  <Text
                    className={`text-sm ${
                      activeFilter === index ? 'text-white' : 'text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    {t(key)}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </LinearGradient>

        {activeTrackFilter && activeTrackName ? (
          <View className="px-5 pt-3">
            <Pressable
              onPress={() => { setActiveTrackFilter(null); setActiveTrackFilterName(null); }}
              className="self-start flex-row items-center gap-1 rounded-full px-2.5 py-1 bg-zinc-200 dark:bg-white/10 border border-zinc-300 dark:border-white/10"
              accessibilityRole="button"
            >
              <Text className="text-xs text-zinc-600 dark:text-zinc-300">
                {t('sessions.trackFilterLabel', { name: activeTrackName })}
              </Text>
              <Ionicons name="close-circle" size={12} color={isDark ? '#a1a1aa' : '#71717a'} />
            </Pressable>
          </View>
        ) : null}

        <View className="px-5 py-4 gap-3">
          {isLoading ? (
            <View className="rounded-3xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-4">
              <Text className="text-sm text-zinc-500 dark:text-zinc-400">{t('sessions.loadingSessions')}</Text>
            </View>
          ) : null}

          {loadError ? (
            <View className="rounded-3xl bg-red-500/10 border border-red-500/20 p-4">
              <Text className="text-sm text-red-700 dark:text-red-200">{loadError}</Text>
            </View>
          ) : null}

          {!isLoading && !loadError && filteredSessions.length === 0 ? (
            <View className="rounded-3xl bg-zinc-100 dark:bg-white/5 border border-zinc-200 dark:border-white/10 p-4">
              <Text className="text-sm font-medium text-zinc-900 dark:text-white">{t('sessions.noSessionsFound')}</Text>
              <Text className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                {t('sessions.noSessionsFoundHint')}
              </Text>
            </View>
          ) : null}

          {filteredSessions.map((session) => (
            <View key={session.id} className="flex-row items-center gap-3">
              <Pressable
                onPress={() => {
                  if (editMode) {
                    setEditMode(false);
                    return;
                  }

                  if (isWide) {
                    setSelectedId(session.id);
                    return;
                  }

                  router.push({ pathname: '/(tabs)/sessions/detail', params: { id: session.id } });
                }}
                className={`flex-1 rounded-3xl bg-zinc-100 dark:bg-white/5 border p-4 ${
                  isWide && session.id === activeId
                    ? 'border-violet-500'
                    : 'border-zinc-200 dark:border-white/10'
                }`}
              >
                <View className="flex-row justify-between items-start mb-3">
                  <View className="flex-1 mr-3">
                    <Text className="text-base font-semibold leading-tight text-zinc-900 dark:text-white">{session.name}</Text>
                    <Text className="text-sm text-zinc-500 dark:text-zinc-400">
                      {sessionTrackTitle(session)}
                    </Text>
                  </View>
                  {session.displayStatus ? <StatusPill text={session.displayStatus} color="violet" /> : null}
                </View>
                <View className="flex-row gap-3 mb-3">
                  <View className="flex-1 rounded-2xl bg-zinc-50 dark:bg-black/20 border border-zinc-100 dark:border-white/5 px-3 py-2.5">
                    <Text className="text-xs text-zinc-400 dark:text-zinc-500 mb-1">{t('sessions.date')}</Text>
                    <Text className="text-sm font-medium text-zinc-900 dark:text-white">{formatSessionDate(session.startedAt, locale)}</Text>
                  </View>
                  <View className="flex-1 rounded-2xl bg-zinc-50 dark:bg-black/20 border border-zinc-100 dark:border-white/5 px-3 py-2.5">
                    <Text className="text-xs text-zinc-400 dark:text-zinc-500 mb-1">{t('sessions.startTime')}</Text>
                    <Text className="text-sm font-medium text-zinc-900 dark:text-white">{formatSessionTime(session.startedAt, locale)}</Text>
                  </View>
                </View>
                <View className="flex-row items-center justify-between rounded-2xl bg-zinc-50 dark:bg-black/20 border border-zinc-100 dark:border-white/5 px-3 py-2.5">
                  <View>
                    <Text className="text-xs text-zinc-400 dark:text-zinc-500 mb-1">{t('session.bestLap')}</Text>
                    <Text className="text-sm font-semibold text-zinc-900 dark:text-white">{formatLapTime(session.bestLapMs)}</Text>
                  </View>
                  <View className="items-end">
                    <Text className="text-xs text-zinc-400 dark:text-zinc-500 mb-1">{t('sessions.laps')}</Text>
                    <Text className="text-sm font-semibold text-zinc-900 dark:text-white">{session.totalLaps}</Text>
                  </View>
                </View>
              </Pressable>
              {editMode ? (
                <Pressable
                  onPress={(event) => {
                    event.stopPropagation();
                    handleDeleteSession(session);
                  }}
                >
                  <Ionicons name="remove-circle" size={24} color="#ef4444" />
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>

        {/* TODO: Export not yet implemented
        <View className="px-5 pb-5 pt-1">
          <Pressable className="w-full rounded-2xl border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 py-3.5 items-center">
            <Text className="text-sm font-medium text-zinc-900 dark:text-white">{t('sessions.exportSessions')}</Text>
          </Pressable>
        </View>
        */}
      </ScrollView>
      {sideColumn && (
        <SideColumn column={sideColumn}>
          <SideColumnButton onPress={openMenu} accessibilityLabel={t('common.openMenu')}>
            <Ionicons name="menu" size={22} color={isDark ? '#e4e4e7' : '#3f3f46'} />
          </SideColumnButton>
          <SideColumnButton
            onPress={() => setEditMode((prev) => !prev)}
            accessibilityLabel={editMode ? t('common.done') : t('common.edit')}
            accessibilityState={{ selected: editMode }}
          >
            <Ionicons
              name={editMode ? 'checkmark' : 'pencil'}
              size={20}
              color={editMode ? '#a78bfa' : isDark ? '#e4e4e7' : '#3f3f46'}
            />
          </SideColumnButton>
        </SideColumn>
      )}
    </Pressable>
  );

  if (!isWide) {
    return list;
  }

  return (
    <View
      className={`flex-1 ${split === 'row' ? 'flex-row' : 'flex-col'} bg-zinc-50 dark:bg-zinc-900 overflow-hidden`}
    >
      <SafeAreaInsetsContext.Provider value={leadingPaneInsets(windowInsets, split)}>
        <View className="flex-1">
          {activeId !== null ? (
            // Keyed so every session starts from a fresh detail: loading
            // state and note drafts must not carry over from the previous one.
            <SessionDetailView
              key={activeId}
              id={activeId}
              completed={activeId === completedId ? '1' : undefined}
              onCompletionClosed={() => setCompletedId(null)}
              onDeleted={() =>
                setSessions((prev) => prev.filter((session) => session.id !== activeId))
              }
              onChanged={refreshSessions}
            />
          ) : (
            <View className="flex-1 items-center justify-center p-5">
              <Text className="text-sm text-zinc-400 dark:text-zinc-500">
                {t('sessions.noSessionsFound')}
              </Text>
            </View>
          )}
        </View>
      </SafeAreaInsetsContext.Provider>
      {/* Equal halves put the divider on the hinge of an unfolded display. */}
      <View
        className={`flex-1 ${split === 'row' ? 'border-l' : 'border-t'} border-zinc-200 dark:border-white/10 overflow-hidden`}
      >
        {list}
      </View>
    </View>
  );
}
