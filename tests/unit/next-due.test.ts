import { describe, expect, it, vi } from "vitest";
import { getNextDueInMs } from "../../worker/src/queue";

describe("getNextDueInMs", () => {
  it("returns null when the database reports no due job", async () => {
    const prisma: Parameters<typeof getNextDueInMs>[0] = {
      $queryRaw: vi.fn().mockResolvedValue([{ nextDueInMs: null }]),
    };

    await expect(getNextDueInMs(prisma)).resolves.toBeNull();
  });
});
