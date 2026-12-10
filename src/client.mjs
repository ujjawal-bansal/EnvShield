import http from "node:http";
import { ensure, Fault, privateRead } from "./common.mjs";
export function loadSession(file) {
  const s = JSON.parse(privateRead(file, 2048));
  ensure(
    typeof s.bearer === "string" && s.bearer.length === 43,
    "invalid_session_file",
  );
  return s.bearer;
}
export function agentCall(port, bearer, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method: "POST",
        path: "/api/agent",
        agent: false,
        headers: {
          authorization: "Bearer " + bearer,
          "content-type": "application/json",
        },
      },
      (res) => {
        let out = "";
        res.on("error", () => reject(new Fault("broker_unavailable")));
        res.on("data", (b) => {
          out += b;
          if (out.length > 65536) res.destroy();
        });
        res.on("end", () => {
          try {
            const j = JSON.parse(out);
            if (res.statusCode !== 200)
              throw new Fault(j.error ?? "broker_denied");
            resolve(j);
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.setTimeout(6000, () => req.destroy());
    req.on("error", () => reject(new Fault("broker_unavailable")));
    req.end(JSON.stringify(body));
  });
}
