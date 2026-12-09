type WakeSource = "submit" | "retry";

const WAKE_TIMEOUT_MS = 2_500;

export async function ringWorker(source: WakeSource) {
  const wakeUrl = process.env.WORKER_WAKE_URL?.trim();
  const wakeToken = process.env.WORKER_WAKE_TOKEN?.trim();
  if (!wakeUrl || !wakeToken) {
    return;
  }

  let url: URL;
  try {
    url = new URL(wakeUrl);
  } catch {
    console.warn(`wake-ring source=${source} result=failed reason=invalid-url`);
    return;
  }

  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost"))
  ) {
    console.warn(`wake-ring source=${source} result=failed reason=invalid-url`);
    return;
  }

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${wakeToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
    });

    if (response.ok) {
      console.info(`wake-ring source=${source} result=ok`);
      return;
    }

    console.warn(`wake-ring source=${source} result=failed reason=http-${response.status}`);
  } catch (error) {
    const reason = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
      ? "timeout"
      : "network";
    console.warn(`wake-ring source=${source} result=failed reason=${reason}`);
  }
}
