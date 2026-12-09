import { afterEach, describe, expect, it, vi } from "vitest";
import { request } from "node:http";
import { createWakeServer } from "../../worker/src/wake-server";

type WakeServer = Awaited<ReturnType<typeof createWakeServer>>;

const token = "a".repeat(32);
const wakeServers: WakeServer[] = [];

afterEach(async () => {
  await Promise.all(wakeServers.splice(0).map((wakeServer) => wakeServer.close()));
});

function sendRequest({
  port,
  method,
  path,
  authorization,
}: {
  port: number;
  method: string;
  path: string;
  authorization?: string;
}) {
  return new Promise<{ statusCode: number | undefined; headers: Record<string, string | string[] | undefined> }>((resolve, reject) => {
    const clientRequest = request({
      host: "127.0.0.1",
      port,
      method,
      path,
      headers: authorization === undefined ? undefined : { Authorization: authorization },
    }, (response) => {
      response.resume();
      response.once("end", () => resolve({
        statusCode: response.statusCode,
        headers: response.headers,
      }));
    });
    clientRequest.once("error", reject);
    clientRequest.end();
  });
}

async function startWakeServer(onWake = vi.fn()) {
  const wakeServer = await createWakeServer({ token, port: 0, onWake });
  wakeServers.push(wakeServer);
  return { wakeServer, onWake };
}

describe("createWakeServer", () => {
  it("accepts an authenticated POST wake request", async () => {
    const { wakeServer, onWake } = await startWakeServer();

    const response = await sendRequest({
      port: wakeServer.port,
      method: "POST",
      path: "/wake",
      authorization: `Bearer ${token}`,
    });

    expect(response.statusCode).toBe(204);
    expect(onWake).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["wrong token", `Bearer ${"b".repeat(32)}`],
    ["missing token", undefined],
    ["empty token", "Bearer"],
  ])("rejects a %s", async (_label, authorization) => {
    const { wakeServer, onWake } = await startWakeServer();

    const response = await sendRequest({
      port: wakeServer.port,
      method: "POST",
      path: "/wake",
      authorization,
    });

    expect(response.statusCode).toBe(401);
    expect(onWake).not.toHaveBeenCalled();
  });

  it("rejects unsupported methods", async () => {
    const { wakeServer } = await startWakeServer();

    const response = await sendRequest({
      port: wakeServer.port,
      method: "GET",
      path: "/wake",
    });

    expect(response.statusCode).toBe(405);
    expect(response.headers.allow).toBe("POST");
  });

  it.each(["/other", "/wake?x=1"])("rejects POST %s", async (path) => {
    const { wakeServer } = await startWakeServer();

    const response = await sendRequest({
      port: wakeServer.port,
      method: "POST",
      path,
      authorization: `Bearer ${token}`,
    });

    expect(response.statusCode).toBe(404);
  });

  it("rejects when the requested port is already in use", async () => {
    const { wakeServer } = await startWakeServer();

    await expect(
      createWakeServer({ token, port: wakeServer.port, onWake: vi.fn() }),
    ).rejects.toBeInstanceOf(Error);
  });
});
