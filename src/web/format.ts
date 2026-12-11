/** 75_000 -> "1:15". Null (unknown) -> "—". */
export function duration(ms: number | null): string {
  if (ms === null) return '—';
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

/** Epoch ms -> "23:52:07" in UTC, the simulator's clock. */
export function clock(ms: number | null): string {
  return ms === null ? '—' : new Date(ms).toISOString().slice(11, 19);
}

/** "in_progress" -> "in progress". */
export const label = (value: string) => value.replace('_', ' ');
