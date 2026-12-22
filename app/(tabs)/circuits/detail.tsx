import { useEffect } from "react";
import { useRouter, useLocalSearchParams } from "expo-router";
import CircuitDetail from "@/components/circuits/CircuitDetail";
import { useSplitLayout } from "@/hooks/useSplitLayout";

export default function CircuitDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const split = useSplitLayout();

  // Unfolding makes room for the list beside this circuit, so the list takes
  // it over as its selection.
  useEffect(() => {
    if (split !== null && id) {
      router.dismissTo({ pathname: "/(tabs)/circuits", params: { selectedId: id } });
    }
  }, [split, id, router]);

  return <CircuitDetail id={id} onBack={() => router.back()} />;
}
