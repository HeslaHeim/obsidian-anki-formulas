import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomInt } from "node:crypto";
import { loopback, Rejected } from "../src/anki";

test("transport refuses nonnumeric destinations and ports outside the valid range", () => {
  for (const p of [0, 1.5, -1, 65536, Infinity, NaN, "http://example.org" as unknown as number])
    assert.throws(() => loopback(p), /端口/);
});

test("local HTTP harness checks v6, auth, malformed replies and refusal to follow redirects", async () => {
  const key = "local-test-key";
  let mode = "ok";
  const seen: string[] = [];
  const port = randomInt(31000, 58000);
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    seen.push(req.url!);
    assert.equal(req.socket.remoteAddress, "127.0.0.1");
    assert.equal(req.headers.host, "127.0.0.1:" + port);
    assert.equal(req.headers.origin, undefined);
    assert.equal(req.method, "POST");
    assert.equal(body.key, key);
    assert.equal(body.version, 6);
    if (mode === "redirect") {
      res.writeHead(307, { Location: `http://127.0.0.1:${port}/must-not-be-called` });
      res.end();
    } else if (mode === "bad") res.end("{}");
    else if (mode === "rejected") res.end(JSON.stringify({ result: null, error: "wrong " + key }));
    else if (mode === "timeout") setTimeout(() => res.end("{}"), 250);
    else res.end(JSON.stringify({ error: null, result: 6 }));
  });
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(port, "127.0.0.1", resolve),
  );
  try {
    const call = loopback(port, key, 1500);
    assert.equal(await call("version"), 6);
    mode = "redirect";
    await assert.rejects(call("version"), /307/);
    mode = "bad";
    await assert.rejects(call("version"), /AnkiConnect v6/);
    mode = "rejected";
    await assert.rejects(
      call("version"),
      (e: unknown) => e instanceof Rejected && !e.message.includes(key),
    );
    mode = "timeout";
    await assert.rejects(loopback(port, key, 80)("version"), /超时/);
    assert.deepEqual(seen, Array(5).fill("/"));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
