type JobStatus = "PENDING" | "RETRY_WAIT" | "RUNNING" | "SUCCEEDED" | "DEAD";

export function shouldRingForJob({
  jobStatus,
  availableAt,
  now,
  minWaitMs = 10_000,
}: {
  jobStatus: JobStatus;
  availableAt: Date;
  now: number;
  minWaitMs?: number;
}) {
  return (
    (jobStatus === "PENDING" || jobStatus === "RETRY_WAIT") &&
    now - availableAt.getTime() >= minWaitMs
  );
}

export function createRingThrottle({
  intervalMs = 15_000,
  maxEntries = 500,
}: {
  intervalMs?: number;
  maxEntries?: number;
} = {}) {
  const entries = new Map<string, number>();

  return {
    // Best-effort per server instance: serverless instances do not share memory; the worker ignores extra rings and Nginx rate limiting provides the other protections.
    allow(key: string, now: number) {
      const previous = entries.get(key);
      if (previous !== undefined && now - previous < intervalMs) {
        return false;
      }

      entries.delete(key);
      entries.set(key, now);
      while (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        entries.delete(oldestKey);
      }
      return true;
    },
  };
}
