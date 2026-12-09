import { describe, expect, it } from "vitest";
import { computeSleepMs } from "../../worker/src/idle-policy";

describe("computeSleepMs", () => {
  it.each([
    [null, 1_000, 1_000],
    [0, 1_000, 0],
    [-1, 1_000, 0],
    [1, 1_000, 501],
    [500, 1_000, 1_000],
    [1_000, 2_000, 1_500],
    [2_000_000_000, 3_000_000_000, 2_000_000_000],
    [Number.POSITIVE_INFINITY, 1_000, 1_000],
  ])("returns %i ms for next due %s and safety poll %i", (nextDueInMs, safetyPollMs, expected) => {
    expect(computeSleepMs({ nextDueInMs, safetyPollMs })).toBe(expected);
  });
});
