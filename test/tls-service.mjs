// Disposable TLS fixture; only inherited socket 3 is accepted.
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
const [key, cert] = process.argv.slice(2);
const server = https.createServer(
  { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
  (req, res) => {
    if (req.headers.host === "api.razorpay.com") {
      const auth = Buffer.from("rzp_test_DemoKey1234567:synthetic-transport-key").toString("base64");
      const valid = req.method === "GET" && req.url === "/v1/payments/pay_DemoLookup1234" &&
        req.headers.authorization === "Basic " + auth;
      res.writeHead(valid ? 200 : 403, { connection: "close" });
      res.end(JSON.stringify({ id: "pay_DemoLookup1234", entity: "payment",
        status: "captured", email: "discard@example.invalid", notes: { private: "ignored" } }));
      return;
    }
    const ok =
      req.method === "GET" &&
      ["/user", "/rate_limit"].includes(req.url) &&
      req.headers.host === "api.github.com" &&
      req.headers.authorization === "Bearer synthetic-transport-key";
    res.writeHead(ok ? 200 : 403, { connection: "close" });
    if (req.url === "/rate_limit") {
      res.end(JSON.stringify({
        resources: {
          core: { limit: 1000, remaining: 0, reset: 1800000000, used: 1000 },
          search: { remaining: 10 },
        },
        extra: "discard-this-field",
      }));
      return;
    }
    res.end(JSON.stringify({ type: "User", extra: "discard-this-field" }));
  },
);
server.emit(
  "connection",
  new net.Socket({ fd: 3, readable: true, writable: true }),
);
