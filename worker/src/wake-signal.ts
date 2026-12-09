export type WakeWaitResult = "ring" | "timeout" | "shutdown";

export function createWakeSignal() {
  let pendingRing = false;
  let waiting: ((result: WakeWaitResult) => void) | undefined;

  return {
    ring() {
      if (waiting) {
        const resolve = waiting;
        waiting = undefined;
        resolve("ring");
        return;
      }

      pendingRing = true;
    },
    wait(ms: number, shutdownSignal: Promise<void>): Promise<WakeWaitResult> {
      if (pendingRing) {
        pendingRing = false;
        return Promise.resolve("ring");
      }

      return new Promise((resolve) => {
        let settled = false;
        let timeout: ReturnType<typeof setTimeout> | undefined;

        const finish = (result: WakeWaitResult) => {
          if (settled) {
            return;
          }
          settled = true;
          if (timeout) {
            clearTimeout(timeout);
          }
          if (waiting === finish) {
            waiting = undefined;
          }
          resolve(result);
        };

        waiting = finish;
        timeout = setTimeout(() => finish("timeout"), Math.max(0, ms));
        void shutdownSignal.then(() => finish("shutdown"));
      });
    },
  };
}
