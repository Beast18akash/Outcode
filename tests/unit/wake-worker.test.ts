import { afterEach, describe, expect, it, vi } from "vitest";
import { ringWorker } from "../../lib/wake-worker";

const originalWakeUrl = process.env.WORKER_WAKE_URL;
const originalWakeToken = process.env.WORKER_WAKE_TOKEN;

afterEach(() => {
  if (originalWakeUrl === undefined) delete process.env.WORKER_WAKE_URL;
  else process.env.WORKER_WAKE_URL = originalWakeUrl;
  if (originalWakeToken === undefined) delete process.env.WORKER_WAKE_TOKEN;
  else process.env.WORKER_WAKE_TOKEN = originalWakeToken;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function configureWake() {
  process.env.WORKER_WAKE_URL = "https://worker.example.test/wake";
  process.env.WORKER_WAKE_TOKEN = "test-secret-token";
}

describe("ringWorker", () => {
  it("does nothing when wake mode is not configured", async () => {
    delete process.env.WORKER_WAKE_URL;
    delete process.env.WORKER_WAKE_TOKEN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(ringWorker("submit")).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends an authenticated no-store POST", async () => {
    configureWake();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await ringWorker("submit");

    expect(fetchMock).toHaveBeenCalledWith(
      new URL("https://worker.example.test/wake"),
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer test-secret-token" },
        cache: "no-store",
      }),
    );
  });

  it.each([
    ["network", () => Promise.reject(new Error("network failed"))],
    ["timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
    ["http", () => Promise.resolve(new Response(null, { status: 503 }))],
  ])("never throws for a %s failure", async (_kind, response) => {
    configureWake();
    vi.stubGlobal("fetch", vi.fn().mockImplementation(response));

    await expect(ringWorker("retry")).resolves.toBeUndefined();
  });

  it.each([
    "http://worker.example.test/wake",
    "https://user:password@worker.example.test/wake",
    "not a URL",
  ])("rejects an unsafe wake URL", async (wakeUrl) => {
    process.env.WORKER_WAKE_URL = wakeUrl;
    process.env.WORKER_WAKE_TOKEN = "test-secret-token";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await ringWorker("submit");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows HTTP only for localhost", async () => {
    process.env.WORKER_WAKE_URL = "http://localhost:8787/wake";
    process.env.WORKER_WAKE_TOKEN = "test-secret-token";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await ringWorker("submit");

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never logs the configured token or URL", async () => {
    configureWake();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network failed")));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await ringWorker("submit");

    const output = warn.mock.calls.flat().join(" ");
    expect(output).not.toContain("test-secret-token");
    expect(output).not.toContain("worker.example.test");
  });
});
