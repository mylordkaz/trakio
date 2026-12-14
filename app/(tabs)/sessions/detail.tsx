import { useLocalSearchParams, useRouter } from 'expo-router';
import SessionDetailView from '@/components/sessions/SessionDetailView';

export default function SessionDetailScreen() {
  const router = useRouter();
  const { id, completed } = useLocalSearchParams<{ id: string; completed?: string }>();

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
