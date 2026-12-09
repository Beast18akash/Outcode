import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const REJECTED_REQUEST_LOG_INTERVAL_MS = 60_000;
const HEADER_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_HEADER_SIZE = 8 * 1024;

function hash(value: string) {
  return createHash("sha256").update(value).digest();
}

export function createWakeServer({
  token,
  port,
  onWake,
}: {
  token: string;
  port: number;
  onWake: () => void;
}) {
  const expectedAuthorizationHash = hash(`Bearer ${token}`);
  let lastRejectedRequestAt = 0;

  const logRejectedRequest = () => {
    const now = Date.now();
    if (now - lastRejectedRequestAt >= REJECTED_REQUEST_LOG_INTERVAL_MS) {
      lastRejectedRequestAt = now;
      console.warn("Worker wake request rejected.");
    }
  };

  const server = createServer({ maxHeaderSize: MAX_HEADER_SIZE }, (request, response) => {
    request.resume();

    if (request.method !== "POST") {
      logRejectedRequest();
      response.writeHead(405, { Allow: "POST" });
      response.end();
      return;
    }

    if (request.url !== "/wake") {
      logRejectedRequest();
      response.writeHead(404);
      response.end();
      return;
    }

    const authorization = request.headers.authorization;
    const authorizationHash = hash(typeof authorization === "string" ? authorization : "");
    if (!timingSafeEqual(expectedAuthorizationHash, authorizationHash)) {
      logRejectedRequest();
      response.writeHead(401);
      response.end();
      return;
    }

    onWake();
    response.writeHead(204);
    response.end();
  });

  server.headersTimeout = HEADER_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = HEADER_TIMEOUT_MS;
  server.maxHeadersCount = 32;
  server.listen(port, "0.0.0.0");

  return {
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
    }),
  };
}
