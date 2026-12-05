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
test("a decoded successful media request can cancel redundant bytes without a DOM event", () =>
  assert.deepEqual(check([failure()]), [url]));
test("pre-header cancellation requires successful HTTP evidence for the same source", () => {
  assert.deepEqual(check([{ ...failure(), status: undefined }, successor()]), [
    url,
  ]);
  assert.throws(
    () => check([{ ...failure(), status: undefined }]),
    /successful HTTP/,
  );
  assert.throws(
    () =>
      check([
        { ...failure(), status: undefined },
        { ...successor(), url: url + "other" },
      ]),
    /successful HTTP/,
  );
});
test("queued media observations do not require a presentation-time coincidence", () =>
  assert.deepEqual(check([failure()], [{ ...playing(), at: 150000 }]), [url]));
test("inert or metadata-only playback remains a failure", () => {
  for (const events of [
    [],
    [{ ...playing(), time: 0 }],
    [{ ...playing(), ready: 1 }],
    [{ ...playing(), paused: true }],
  ])
    assert.throws(() => check(undefined, events), /decoded playback/);
});
test("decoded playback for another source cannot acknowledge this asset", () =>
  assert.throws(
    () => check(undefined, [{ ...playing(), url: url + "other" }]),
    /decoded playback/,
  ));
test("HTTP errors, non-media requests and genuine network failures remain fatal", () => {
  for (const status of [404, 416, 500])
    assert.throws(() => check([{ ...failure(), status }]), /successful HTTP/);
  assert.throws(
    () => check([{ ...failure(), error: "net::ERR_CONNECTION_RESET" }]),
    /network failure/,
  );
  assert.throws(
    () => check([{ ...failure(), type: "fetch" }]),
    /media request/,
  );
});
test("decoder errors fail even after earlier decoded playback", () =>
  assert.throws(
    () =>
      check(undefined, [
        playing(),
        { url, event: "error", error: "decode failed" },
      ]),
    /decode failed/,
  ));
