// Observe actual HTTP requests rather than a frame's cached lifecycle marker.
// The caller separately rejects response failures, page errors and bad origins.
export function observeAssetRequests(
  page,
  { ignoreRequest = () => false } = {},
) {
  const pending = new Set();
  let changedAt = performance.now();
  page.on("request", (request) => {
    if (!/^https?:/.test(request.url()) || ignoreRequest(request)) return;
    pending.add(request);
    changedAt = performance.now();
  });
  const finish = (request) => {
    if (pending.delete(request)) changedAt = performance.now();
  };
  page.on("requestfinished", finish);
  page.on("requestfailed", finish);

  return async ({ quietMs = 500, timeoutMs = 15000 } = {}) => {
    const deadline = performance.now() + timeoutMs;
    while (true) {
      const now = performance.now();
      if (pending.size === 0 && now - changedAt >= quietMs) return;
      if (now >= deadline) {
        throw new Error(
          `Timed out waiting for assets: ${[...pending].map((request) => request.url()).join(", ") || "quiet window"}`,
        );
      }
      await page.waitForTimeout(Math.min(50, quietMs, deadline - now));
    }
  };
}
