import { useRouter, useLocalSearchParams } from "expo-router";
import CircuitDetail from "@/components/circuits/CircuitDetail";

export default function CircuitDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  return <CircuitDetail id={id} onBack={() => router.back()} />;
}
