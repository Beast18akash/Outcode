import { describe, expect, it } from "vitest";
import { createRingThrottle, shouldRingForJob } from "../../lib/wake-policy";

describe("shouldRingForJob", () => {
  const now = 20_000;

  it.each([
    ["PENDING", 10_000, true],
    ["PENDING", 10_001, false],
    ["RETRY_WAIT", 10_000, true],
    ["RETRY_WAIT", 10_001, false],
    ["RUNNING", 10_000, false],
    ["SUCCEEDED", 10_000, false],
    ["DEAD", 10_000, false],
  ] as const)("returns %s for %s", (jobStatus, availableAt, expected) => {
    expect(shouldRingForJob({
      jobStatus,
      availableAt: new Date(availableAt),
      now,
    })).toBe(expected);
  });
});

describe("createRingThrottle", () => {
  it("allows first calls, blocks within the interval, and allows after it", () => {
    const throttle = createRingThrottle({ intervalMs: 100 });

    expect(throttle.allow("submission", 0)).toBe(true);
    expect(throttle.allow("submission", 99)).toBe(false);
    expect(throttle.allow("submission", 100)).toBe(true);
  });

  it("evicts the oldest entries beyond the cap", () => {
    const throttle = createRingThrottle({ intervalMs: 1_000, maxEntries: 2 });

    expect(throttle.allow("first", 0)).toBe(true);
    expect(throttle.allow("second", 1)).toBe(true);
    expect(throttle.allow("third", 2)).toBe(true);
    expect(throttle.allow("first", 3)).toBe(true);
  });
});
