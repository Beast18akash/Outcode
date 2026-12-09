import { afterEach, describe, expect, it, vi } from "vitest";
import { createWakeSignal } from "../../worker/src/wake-signal";

function createShutdownSignal() {
  let resolve!: () => void;
  const signal = new Promise<void>((resolveSignal) => {
    resolve = resolveSignal;
  });
  return { signal, resolve };
}

describe("createWakeSignal", () => {
  afterEach(() => {
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("returns a stored ring immediately", async () => {
    vi.useFakeTimers();
    const wakeSignal = createWakeSignal();
    const shutdown = createShutdownSignal();

    wakeSignal.ring();

    await expect(wakeSignal.wait(1_000, shutdown.signal)).resolves.toBe("ring");
  });

  it("returns when a ring arrives during a wait", async () => {
    vi.useFakeTimers();
    const wakeSignal = createWakeSignal();
    const shutdown = createShutdownSignal();
    const waiting = wakeSignal.wait(1_000, shutdown.signal);

    wakeSignal.ring();

    await expect(waiting).resolves.toBe("ring");
  });

  it("returns after the timeout", async () => {
    vi.useFakeTimers();
    const wakeSignal = createWakeSignal();
    const shutdown = createShutdownSignal();
    const waiting = wakeSignal.wait(1_000, shutdown.signal);

    await vi.advanceTimersByTimeAsync(1_000);

    await expect(waiting).resolves.toBe("timeout");
  });

  it("returns when shutdown arrives", async () => {
    vi.useFakeTimers();
    const wakeSignal = createWakeSignal();
    const shutdown = createShutdownSignal();
    const waiting = wakeSignal.wait(1_000, shutdown.signal);

    shutdown.resolve();

    await expect(waiting).resolves.toBe("shutdown");
  });

  it("coalesces several rings into one pending wake", async () => {
    vi.useFakeTimers();
    const wakeSignal = createWakeSignal();
    const shutdown = createShutdownSignal();

    wakeSignal.ring();
    wakeSignal.ring();

    await expect(wakeSignal.wait(1_000, shutdown.signal)).resolves.toBe("ring");

    const nextWait = wakeSignal.wait(1_000, shutdown.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(nextWait).resolves.toBe("timeout");
  });

  it("clears the timeout after a ring", async () => {
    vi.useFakeTimers();
    const wakeSignal = createWakeSignal();
    const shutdown = createShutdownSignal();
    const waiting = wakeSignal.wait(1_000, shutdown.signal);

    wakeSignal.ring();
    await expect(waiting).resolves.toBe("ring");
  });
});
