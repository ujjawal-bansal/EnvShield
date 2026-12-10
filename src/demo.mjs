import path from "node:path";
import { Store } from "./store.mjs";
import { seedOrders } from "./gateway.mjs";
import { runGuest } from "./wasm.mjs";
import { sampleGuest } from "./verify.mjs";
import { dispatch } from "./broker.mjs";
export async function demo(st) {
  st.demoProject("demo");
  seedOrders(st, "demo");
  const s = st.grant("demo", "developer-agent");
  try {
    const completed = await runGuest(st, s.bearer, sampleGuest);
    let denied;
    try {
      await dispatch(st, s.bearer, { tool: "github_identity", args: {} });
    } catch (e) {
      denied = e.message;
    }
    return {
      project: "demo",
      session: s.id,
      workload: "isolated WebAssembly",
      completed,
      denied,
      credentialsReturned: 0,
    };
  } finally {
    st.revoke(s.id);
  }
}
