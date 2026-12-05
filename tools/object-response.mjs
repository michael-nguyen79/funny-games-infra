// Object bytes and metadata have already been validated against the manifest.
// Range is optional under RFC 9110 §14.2: this fixture supports one byte range
// and ignores malformed syntax, other units and multipart requests (full 200).
// HEAD ignores Range because RFC 9110 defines Range for GET only. If-Range
// cannot match because this server does not advertise representation validators.
// https://www.rfc-editor.org/rfc/rfc9110.html#section-14.2
// https://developers.cloudflare.com/cache/reference/range-requests/
export function respondToObject(request, response, object) {
  if (!object) {
    response.writeHead(404, {
      "content-type": "text/plain; charset=utf-8",
      "content-length": 9,
      "cache-control": "no-store",
    });
    response.end(request.method === "HEAD" ? undefined : "Not found");
    return;
  }
  const size = BigInt(object.bytes.byteLength);
  let body = object.bytes;
  let status = 200;
  const headers = {
    "content-type": object.contentType,
    "cache-control": object.cacheControl,
    "accept-ranges": "bytes",
  };
  const range = request.headers.range;
  const match =
    request.method === "GET" &&
    request.headers["if-range"] === undefined &&
    typeof range === "string" &&
    /^bytes=[ \t]*(\d*)-(\d*)[ \t]*$/i.exec(range);
  if (match && (match[1] || match[2])) {
    let first, last;
    if (match[1]) {
      first = BigInt(match[1]);
      last = match[2] ? BigInt(match[2]) : size - 1n;
    } else {
      const suffix = BigInt(match[2]);
      first = suffix >= size ? 0n : size - suffix;
      last = size - 1n;
    }
    if (size === 0n || first >= size || last < first) {
      status = 416;
      headers["cache-control"] = "no-store";
      headers["content-range"] = `bytes */${size}`;
      body = object.bytes.subarray(0, 0);
    } else {
      if (last >= size) last = size - 1n;
      status = 206;
      headers["content-range"] = `bytes ${first}-${last}/${size}`;
      body = object.bytes.subarray(Number(first), Number(last) + 1);
    }
  }
  headers["content-length"] = body.byteLength;
  response.writeHead(status, headers);
  response.end(request.method === "HEAD" ? undefined : body);
}
