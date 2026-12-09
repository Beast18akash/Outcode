const DUE_SLACK_MS = 500;
const MAX_SLEEP_MS = 2_000_000_000;

export function computeSleepMs({
  nextDueInMs,
  safetyPollMs,
}: {
  nextDueInMs: number | null;
  safetyPollMs: number;
}) {
  const safetyLimit = Number.isFinite(safetyPollMs)
    ? Math.min(Math.max(0, safetyPollMs), MAX_SLEEP_MS)
    : MAX_SLEEP_MS;

  if (nextDueInMs === null) {
    return safetyLimit;
  }

  if (nextDueInMs <= 0) {
    return 0;
  }

  if (!Number.isFinite(nextDueInMs)) {
    return safetyLimit;
  }

  return Math.min(nextDueInMs + DUE_SLACK_MS, safetyLimit);
}
