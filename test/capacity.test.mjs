import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { makeServer } from "../src/server.mjs";

test("busy agent requests leave room for admin and release capacity on failure", async () => {
  const server = makeServer({}, { port: 4317, ticket: "fixture" }),
    pending = [];
  function begin(url, auth) {
    const req = new PassThrough();
    req.method = "POST";
    req.url = url;
    req.headers = {
      host: "127.0.0.1:4317",
      authorization: "Bearer " + auth,
      "content-type": "application/json",
    };
    let finish;
    const done = new Promise((ok) => (finish = ok));
    const res = {
      headersSent: false,
      setHeader() {},
      writeHead(code) {
        this.code = code;
        this.headersSent = true;
      },
      end(data) {
        finish([this.code, JSON.parse(data)]);
      },
    };
    server.emit("request", req, res);
    return { req, done };
  }
  const bearer = "a".repeat(43);
  for (let i = 0; i < 16; i++) pending.push(begin("/api/agent", bearer));
  assert.equal((await begin("/api/agent", bearer).done)[0], 429);
  const admin = begin("/api/admin", "fixture");
  admin.req.end('{"action":"unused"}');
  assert.deepEqual(await admin.done, [403, { error: "unknown_action" }]);
  for (const p of pending) p.req.end("{");
  for (const p of pending)
    assert.deepEqual(await p.done, [403, { error: "invalid_json" }]);
  const fresh = begin("/api/agent", bearer);
  fresh.req.end("{");
  assert.equal((await fresh.done)[0], 403);
});
