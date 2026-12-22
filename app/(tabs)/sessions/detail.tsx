import { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import SessionDetailView from '@/components/sessions/SessionDetailView';
import { useSplitLayout } from '@/hooks/useSplitLayout';

export default function SessionDetailScreen() {
  const router = useRouter();
  const { id, completed } = useLocalSearchParams<{ id: string; completed?: string }>();
  const split = useSplitLayout();

  // Unfolding makes room for the list beside this session, so the list takes
  // it over as its selection, completion dialog included.
  useEffect(() => {
    if (split !== null && id) {
      router.dismissTo({ pathname: '/(tabs)/sessions', params: { selectedId: id, completed } });
    }
  }, [split, id, completed, router]);

  return (
    <SessionDetailView
      id={id}
      completed={completed}
      onBack={() => router.back()}
      onDeleted={() => router.back()}
      onCompletionClosed={() => router.setParams({ completed: undefined })}
    />
  );
}
