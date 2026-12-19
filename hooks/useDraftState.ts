import { useEffect, useState } from 'react';

// Transient edits keyed by the item they belong to, so a detail re-mounted in
// another layout (fold, unfold) resumes where it left off. Saving or
// cancelling resets a field through its setter, which clears it here too.
const drafts = new Map<string, Map<string, unknown>>();

export function useDraftState<T>(itemKey: string | undefined, field: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    const stored = itemKey === undefined ? undefined : drafts.get(itemKey);
    return stored?.has(field) ? (stored.get(field) as T) : initial;
  });

  useEffect(() => {
    if (itemKey === undefined) return;
    let stored = drafts.get(itemKey);
    if (!stored) {
      stored = new Map();
      drafts.set(itemKey, stored);
    }
    stored.set(field, value);
  }, [itemKey, field, value]);

  return [value, setValue] as const;
}
