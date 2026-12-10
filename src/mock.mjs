// Trusted synthetic service. HTTP runs over the inherited full-duplex descriptor.
import http from "node:http";
import net from "node:net";
import { hash, equal } from "./common.mjs";
const verifier = process.env.ES_MOCK_VERIFIER;
const s = new net.Socket({ fd: 3, readable: true, writable: true });
const server = http.createServer((req, res) => {
  res.setHeader("Connection", "close");
  res.setHeader("Content-Type", "application/json");
  const bearer = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
  if (!equal(verifier, hash(bearer))) {
    res.writeHead(401);
    return res.end("{}");
  }
  const match = /^\/v1\/payments\/([1-3])$/.exec(req.url);
  if (!match || req.method !== "GET") {
    res.writeHead(404);
    return res.end("{}");
  }
  res.end(
    JSON.stringify({
      status: ["paid", "pending", "declined"][Number(match[1]) - 1],
    }),
  );
});
server.emit("connection", s);
