import assert from "node:assert/strict";
import test from "node:test";
import { validateSandsMediaCancellations } from "./sands-media.mjs";
const url =
  "https://game.example/releases/" +
  "a".repeat(40) +
  "-1-1/assets/music/reverie.harp.ogg";
const failure = () => ({
  url,
  type: "media",
  range: "bytes=0-",
  status: 206,
  started: 1,
  failed: 20,
  error: "net::ERR_ABORTED",
});
const playing = () => ({
  url,
  event: "timeupdate",
  at: 50,
  ready: 4,
  time: 0.2,
  paused: false,
});
const successor = () => ({
  url,
  type: "media",
  range: "bytes=3637248-",
  status: 206,
  started: 21,
  finished: 30,
});
const check = (records = [failure(), successor()], events = [playing()]) =>
  validateSandsMediaCancellations({ records, events });
test("metadata-tail replacement requires a completed successful range and decoded playback", () =>
  assert.deepEqual(check(), [url]));
test("a pre-header cancellation needs a successful completed replacement", () => {
  assert.deepEqual(check([{ ...failure(), status: undefined }, successor()]), [
    url,
  ]);
  assert.throws(
    () =>
      check(
        [{ ...failure(), status: undefined }],
        [playing(), { url, event: "seeked", at: 20 }],
      ),
    /successful HTTP/,
  );
});
test("a decoded source reset or seek acknowledges a successful media cancellation", () => {
  for (const event of ["abort", "emptied", "seeking", "seeked", "pagehide"])
    assert.deepEqual(check([failure()], [playing(), { url, event, at: 20 }]), [
      url,
    ]);
});
test("inert media and resets without decoded playback fail", () => {
  assert.throws(() => check([failure(), successor()], []), /decoded playback/);
  assert.throws(
    () => check([failure()], [{ url, event: "abort", at: 20 }]),
    /decoded playback/,
  );
});
test("a bare abort, unrelated source, or unfinished replacement fails", () => {
  assert.throws(() => check([failure()], [playing()]), /lifecycle/);
  assert.throws(
    () => check([failure(), { ...successor(), url: url + "other" }]),
    /lifecycle/,
  );
  assert.throws(
    () => check([failure(), { ...successor(), finished: undefined }]),
    /lifecycle/,
  );
});
test("HTTP errors and other network failures cannot be reclassified", () => {
  for (const status of [404, 416, 500])
    assert.throws(
      () => check([{ ...failure(), status }, successor()]),
      /successful HTTP/,
    );
  assert.throws(
    () =>
      check([
        { ...failure(), error: "net::ERR_CONNECTION_RESET" },
        successor(),
      ]),
    /network failure/,
  );
  assert.throws(
    () => check([{ ...failure(), type: "fetch" }, successor()]),
    /media request/,
  );
});
test("decode errors fail even with later playback and valid ranges", () =>
  assert.throws(
    () =>
      check(undefined, [
        playing(),
        { url, event: "error", error: "decode failed", at: 20 },
      ]),
    /decode failed/,
  ));
