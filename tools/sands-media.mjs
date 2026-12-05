import assert from "node:assert/strict";

// Chromium may cancel a byte range when it seeks for Ogg metadata, seeks the
// playhead, or releases a media source. This is not a blanket ERR_ABORTED rule:
// require a successful response, the matching lifecycle, and decoded playback.
export function validateSandsMediaCancellations({ records, events }) {
  for (const event of events)
    assert.notEqual(
      event.event,
      "error",
      `Sands media error: ${event.error || event.url}`,
    );
  const urls = new Set();
  for (const record of records.filter((item) => item.error)) {
    assert.equal(record.type, "media", "Cancellation was not a media request");
    assert.equal(
      record.error,
      "net::ERR_ABORTED",
      `Sands media network failure: ${record.error}`,
    );
    const successfulReplacement = records.some(
      (next) =>
        next.url === record.url &&
        [200, 206].includes(next.status) &&
        next.finished &&
        next.started >= record.failed - 1000 &&
        next.started <= record.failed + 2000,
    );
    assert.ok(
      [200, 206].includes(record.status) ||
        (record.status === undefined && successfulReplacement),
      `Sands cancelled media had no successful HTTP response: ${record.url}`,
    );
    assert.ok(
      events.some(
        (event) =>
          event.url === record.url &&
          event.ready >= 2 &&
          event.time > 0 &&
          event.paused === false,
      ),
      `Sands media never reached decoded playback: ${record.url}`,
    );
    const lifecycle = events.some(
      (event) =>
        event.url === record.url &&
        ["abort", "emptied", "seeking", "seeked", "pagehide"].includes(
          event.event,
        ) &&
        Math.abs(event.at - record.failed) < 2000,
    );
    const replacement = records.some(
      (next) =>
        next.url === record.url &&
        next.range &&
        next.range !== record.range &&
        next.status === 206 &&
        next.finished &&
        next.started >= record.failed - 1000 &&
        next.started <= record.failed + 2000,
    );
    assert.ok(
      lifecycle || replacement,
      `Sands cancelled media had no matching seek/source lifecycle: ${record.url}`,
    );
    urls.add(record.url);
  }
  return [...urls];
}

export async function observeSandsMedia(context, entrypoint) {
  const bases = new Set();
  const addRelease = (entry) => bases.add(new URL("./", entry).href);
  addRelease(entrypoint);
  const permitted = (url) =>
    [...bases].some(
      (base) =>
        url.startsWith(base) &&
        /^assets\/music\/[a-zA-Z0-9_.-]+\.(ogg|m4a)$/.test(
          url.slice(base.length),
        ),
    );
  const records = new Map(),
    events = [];
  const candidate = (request) =>
    request.resourceType() === "media" && permitted(request.url());
  const record = (request) => {
    if (!records.has(request))
      records.set(request, {
        url: request.url(),
        type: request.resourceType(),
        range: request.headers().range,
        started: Date.now(),
      });
    return records.get(request);
  };
  await context.exposeBinding(
    "__funnygamesSandsMediaEvent",
    ({ frame }, event) => {
      // Only observations from the actual release frame can justify a cancellation.
      if (
        permitted(event.url) &&
        [...bases].some((base) => frame.url().startsWith(base))
      )
        events.push(event);
    },
  );
  await context.addInitScript(() => {
    const report = window.__funnygamesSandsMediaEvent;
    const elements = new Set();
    const emit = (el, event, previous) => {
      const url = el.currentSrc || el.src || previous;
      if (!url?.startsWith("http")) return;
      void report({
        url,
        event,
        at: Date.now(),
        ready: el.readyState,
        time: el.currentTime,
        paused: el.paused,
        error: el.error?.message,
      }).catch(() => {});
    };
    // A pass-through constructor observer: no source, time, playback, gain, or
    // game state is changed. Detached new Audio() elements are absent from DOM.
    window.Audio = new Proxy(window.Audio, {
      construct(Target, args, NewTarget) {
        const el = Reflect.construct(Target, args, NewTarget);
        let previous;
        elements.add(el);
        for (const event of [
          "loadstart",
          "loadedmetadata",
          "canplay",
          "playing",
          "timeupdate",
          "abort",
          "emptied",
          "seeking",
          "seeked",
          "error",
        ])
          el.addEventListener(event, () => {
            emit(el, event, previous);
            if (el.currentSrc || el.src) previous = el.currentSrc || el.src;
          });
        return el;
      },
    });
    window.addEventListener("pagehide", () => {
      for (const el of elements) emit(el, "pagehide");
    });
  });
  context.on("page", (page) => {
    page.on("request", (request) => {
      if (candidate(request)) record(request);
    });
    page.on("response", (response) => {
      if (candidate(response.request()))
        record(response.request()).status = response.status();
    });
    page.on("requestfinished", (request) => {
      if (candidate(request)) record(request).finished = Date.now();
    });
    page.on("requestfailed", (request) => {
      if (candidate(request))
        Object.assign(record(request), {
          failed: Date.now(),
          error: request.failure()?.errorText,
        });
    });
  });
  return {
    addRelease,
    // Streaming media may pause an HTTP body while retaining a playable buffer.
    // Its HTTP/body/decoder checks below replace generic whole-request idling.
    observes: candidate,
    handles: (request) =>
      candidate(request) && request.failure()?.errorText === "net::ERR_ABORTED",
    async verify() {
      const all = [...records.values()];
      validateSandsMediaCancellations({ records: all, events });
      assert.ok(
        all.length &&
          events.some(
            (event) =>
              event.ready >= 2 && event.time > 0 && event.paused === false,
          ),
        "Sands music never reached decoded playback",
      );
      for (const url of new Set(all.map((record) => record.url))) {
        const response = await context.request.get(url, { timeout: 15000 });
        assert.equal(
          response.status(),
          200,
          `Sands full music fetch failed: ${url}`,
        );
        const bytes = await response.body();
        assert.ok(bytes.length > 0, `Sands music body was empty: ${url}`);
        const length = response.headers()["content-length"];
        if (length !== undefined)
          assert.equal(
            bytes.length,
            Number(length),
            `Sands music body was truncated: ${url}`,
          );
        assert.match(
          response.headers()["content-type"] || "",
          /^audio\/(ogg|mp4|mpeg)(?:;|$)/,
          `Sands music response had the wrong MIME: ${url}`,
        );
      }
      validateSandsMediaCancellations({
        records: [...records.values()],
        events,
      });
    },
  };
}
