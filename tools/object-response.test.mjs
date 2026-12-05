import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { after, before, test } from "node:test";
import { respondToObject } from "./object-response.mjs";

const bytes = Buffer.from([0, 1, 2, 3, 4, 250, 251, 252, 253, 254]);
const objects = new Map([
  [
    "/releases/test/assets/music.ogg",
    {
      bytes,
      contentType: "audio/ogg",
      cacheControl: "public, max-age=31536000, immutable",
    },
  ],
  [
    "/releases/test/empty",
    {
      bytes: Buffer.alloc(0),
      contentType: "application/octet-stream",
      cacheControl: "no-cache",
    },
  ],
]);
let server, origin;
before(async () => {
  server = createServer((req, res) =>
    respondToObject(
      req,
      res,
      objects.get(new URL(req.url, "http://localhost").pathname),
    ),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function get({
  range,
  method = "GET",
  pathname = "/releases/test/assets/music.ogg",
  headers = {},
} = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      origin + pathname,
      {
        method,
        headers: {
          ...headers,
          ...(range === undefined ? {} : { Range: range }),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("complete object has exact binary bytes, length, MIME and immutable cache headers", async () => {
  const response = await get();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, bytes);
  assert.equal(response.headers["content-length"], "10");
  assert.equal(response.headers["accept-ranges"], "bytes");
  assert.equal(response.headers["content-type"], "audio/ogg");
  assert.equal(
    response.headers["cache-control"],
    "public, max-age=31536000, immutable",
  );
  assert.equal(response.headers["content-range"], undefined);
});

for (const [range, expected, contentRange] of [
  ["bytes=2-4", [2, 3, 4], "bytes 2-4/10"],
  ["bytes=8-", [253, 254], "bytes 8-9/10"],
  ["bytes=-3", [252, 253, 254], "bytes 7-9/10"],
  ["bytes=-99", [0, 1, 2, 3, 4, 250, 251, 252, 253, 254], "bytes 0-9/10"],
  ["bytes=8-999", [253, 254], "bytes 8-9/10"],
  ["bytes=0-", [0, 1, 2, 3, 4, 250, 251, 252, 253, 254], "bytes 0-9/10"],
  ["bytes=9-9", [254], "bytes 9-9/10"],
  ["BYTES= 1-2", [1, 2], "bytes 1-2/10"],
  ["bytes=9-999999999999999999999999999999", [254], "bytes 9-9/10"],
])
  test(`single range ${range} returns only requested bytes`, async () => {
    const response = await get({ range });
    assert.equal(response.status, 206);
    assert.deepEqual([...response.body], expected);
    assert.equal(response.headers["content-length"], String(expected.length));
    assert.equal(response.headers["content-range"], contentRange);
    assert.equal(response.headers["accept-ranges"], "bytes");
    assert.equal(response.headers["content-type"], "audio/ogg");
    assert.equal(
      response.headers["cache-control"],
      "public, max-age=31536000, immutable",
    );
  });

for (const range of [
  "bytes=10-",
  "bytes=100-200",
  "bytes=-0",
  "bytes=8-2",
  "bytes=999999999999999999999999999999-",
])
  test(`unsatisfiable range ${range} has empty 416 with object size`, async () => {
    const response = await get({ range });
    assert.equal(response.status, 416);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["content-range"], "bytes */10");
    assert.equal(response.headers["content-length"], "0");
    assert.equal(response.body.length, 0);
  });

// RFC 9110 §14.2 permits ignoring Range. This single-range fixture ignores
// malformed syntax, unsupported units and multipart requests as a full 200.
for (const range of [
  "bytes=",
  "bytes=-",
  "bytes=abc-def",
  "bytes=1-2,5-6",
  "items=1-2",
  "bytes=+1-2",
])
  test(`unsupported or malformed ${range} falls back to full object`, async () => {
    const response = await get({ range });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, bytes);
    assert.equal(response.headers["content-length"], "10");
    assert.equal(response.headers["content-range"], undefined);
  });

test("HEAD has full GET headers and no body, ignoring Range on a non-GET method", async () => {
  for (const range of [undefined, "bytes=2-4", "bytes=99-"]) {
    const response = await get({ method: "HEAD", range });
    assert.equal(response.status, 200);
    assert.equal(response.body.length, 0);
    assert.equal(response.headers["content-length"], "10");
    assert.equal(response.headers["accept-ranges"], "bytes");
    assert.equal(response.headers["content-range"], undefined);
  }
});

test("empty objects have zero length and no satisfiable byte range", async () => {
  const response = await get({ pathname: "/releases/test/empty" });
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-length"], "0");
  const range = await get({
    pathname: "/releases/test/empty",
    range: "bytes=0-",
  });
  assert.equal(range.status, 416);
  assert.equal(range.headers["content-range"], "bytes */0");
  assert.equal(range.body.length, 0);
});

test("If-Range cannot match an unadvertised validator and gets the full representation", async () => {
  const response = await get({
    range: "bytes=1-2",
    headers: { "If-Range": '"unknown"' },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, bytes);
});

test("unknown exact paths stay 404 with no index fallback, including HEAD and Range", async () => {
  for (const pathname of [
    "/",
    "/releases/test/",
    "/releases/test/missing.ogg",
    "/releases/other/assets/music.ogg",
  ]) {
    for (const method of ["GET", "HEAD"]) {
      const response = await get({ pathname, method, range: "bytes=0-" });
      assert.equal(response.status, 404);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.equal(response.headers["content-range"], undefined);
      assert.equal(
        response.body.toString(),
        method === "HEAD" ? "" : "Not found",
      );
    }
  }
});
