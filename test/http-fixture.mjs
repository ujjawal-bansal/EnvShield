// The inherited stream exercises node:http where a test host disallows listening sockets.
import net from "node:net";
import { Store } from "../src/store.mjs";
import { makeServer } from "../src/server.mjs";
const store = new Store(process.argv[2]),
  sock = new net.Socket({ fd: 3, readable: true, writable: true });
const server = makeServer(store, {
  port: 4317,
  ticket: process.env.FIXTURE_TICKET,
});
sock.once("close", () => {
  store.close();
});
server.emit("connection", sock);
