import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { observeAssetRequests } from "./asset-idle.mjs";

function pageFixture() {
  const page = new EventEmitter();
  page.waitForTimeout = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  page.waitForLoadState = () => {
    throw new Error("A frame lifecycle marker can remain stale after reload");
  };
  return page;
}
const request = (name) => ({
  url: () => `https://game.example/releases/v1/${name}`,
});

test("completed assets settle even when the page lifecycle marker is stale", async () => {
  const page = pageFixture();
  const idle = observeAssetRequests(page);
  const script = request("runtime.js");
  page.emit("request", script);
  setTimeout(() => page.emit("requestfinished", script), 10);
  await idle({ quietMs: 10, timeoutMs: 200 });
});

test("a media response header does not stand in for its completed body", async () => {
  const page = pageFixture();
  const idle = observeAssetRequests(page);
  const music = request("audio/music.mp3");
  page.emit("request", music);
  page.emit("response", { request: () => music, status: () => 200 });
  let bodyFinished = false;
  setTimeout(() => {
    bodyFinished = true;
    page.emit("requestfinished", music);
  }, 30);
  await idle({ quietMs: 10, timeoutMs: 200 });
  assert.equal(bodyFinished, true);
});

test("a late worklet request restarts the quiet window", async () => {
  const page = pageFixture();
  const idle = observeAssetRequests(page);
  const worklet = request("audio-worklet.js");
  let bodyFinished = false;
  setTimeout(() => page.emit("request", worklet), 5);
  setTimeout(() => {
    bodyFinished = true;
    page.emit("requestfinished", worklet);
  }, 35);
  await idle({ quietMs: 20, timeoutMs: 200 });
  assert.equal(bodyFinished, true);
});

test("a failed request settles so the caller can report its collected error", async () => {
  const page = pageFixture();
  const idle = observeAssetRequests(page);
  const missing = request("missing.wasm");
  page.emit("request", missing);
  setTimeout(() => page.emit("requestfailed", missing), 10);
  await idle({ quietMs: 10, timeoutMs: 200 });
});

test("an unfinished asset times out with its URL", async () => {
  const page = pageFixture();
  const idle = observeAssetRequests(page);
  page.emit("request", request("stalled.wasm"));
  await assert.rejects(
    idle({ quietMs: 5, timeoutMs: 30 }),
    /assets.*stalled\.wasm/,
  );
});

test("data and blob resources do not create HTTP download obligations", async () => {
  const page = pageFixture();
  const idle = observeAssetRequests(page);
  page.emit("request", { url: () => "data:image/png;base64,AA==" });
  page.emit("request", { url: () => "blob:https://game.example/worklet" });
  await idle({ quietMs: 5, timeoutMs: 100 });
});
