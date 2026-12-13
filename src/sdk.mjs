import path from "node:path";
import { agentCall, loadSession } from "./client.mjs";
import { ensure, integer } from "./common.mjs";
import { matchesOutput, outputSchemas } from "./mcp-results.mjs";
import { validateArgs } from "./policy.mjs";

// A server-side, task-scoped client. Never load the store or resolve a raw key.
export function createEnvShieldClient({
  sessionFile = process.env.ENVSHIELD_SESSION_FILE,
  port = Number(process.env.ENVSHIELD_PORT ?? 4317),
} = {}) {
  ensure(typeof sessionFile === "string" && path.isAbsolute(sessionFile), "absolute_session_file_required");
  ensure(integer(port, 1, 65535), "invalid_port");
  const bearer = loadSession(sessionFile);
  async function call(tool, args = {}) {
    const result = await agentCall(port, bearer, { tool, args });
    ensure(matchesOutput(outputSchemas[tool], result), "invalid_tool_result");
    return result;
  }
  return Object.freeze({
    queueSummary: () => call("mysql_queue_summary"),
    async razorpayPaymentStatus(id) {
      ensure(validateArgs("razorpay.status", { id }), "invalid_arguments");
      return call("razorpay_payment_status", { id });
    },
    githubRateLimit: () => call("github_rate_limit"),
    githubIdentity: () => call("github_identity"),
    sessionStatus: () => call("session_status"),
  });
}
