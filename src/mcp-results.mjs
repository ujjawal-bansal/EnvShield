import { plain } from "./common.mjs";
import { razorpayStates } from "./policy.mjs";

const object = (properties) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
const array = (items) => ({ type: "array", items });
const string = { type: "string" };
const boolean = { type: "boolean" };
const count = { type: "integer", minimum: 0 };
const status = { type: "string", enum: ["paid", "pending", "declined"] };

export const outputSchemas = {
  session_status: object({
    id: string, project: string, agent: string, expires: count,
    operations: array(string),
    revision: count,
    remaining: object({ session: count, minute: count, daily: count, budget: count }),
  }),
  list_references: object({ references: array(object({ reference: string, enabled: boolean })) }),
  check_reference: object({ available: boolean }),
  check_permission: object({ allowed: boolean }),
  payment_status: object({ status }),
  list_orders: object({ orders: array(object({ id: { type: "integer", minimum: 1 }, status })) }),
  github_identity: object({ accountType: { type: "string", enum: ["User", "Organization", "Bot"] } }),
  github_rate_limit: object({ limit: count, remaining: count, resetAt: count }),
  razorpay_payment_status: object({ status: { type: "string", enum: razorpayStates } }),
  mysql_queue_summary: object({ waitingCount: count, averageWaitMinutes: count }),
};

// Check only the closed shapes above. Never interpret schemas supplied by a client.
export function matchesOutput(schema, value) {
  switch (schema.type) {
    case "object":
      return plain(value) && Object.keys(value).length === schema.required.length &&
        schema.required.every((key) => Object.hasOwn(value, key) &&
          matchesOutput(schema.properties[key], value[key]));
    case "array":
      return Array.isArray(value) && value.every((item) => matchesOutput(schema.items, item));
    case "string":
      return typeof value === "string" && (!schema.enum || schema.enum.includes(value));
    case "integer":
      return Number.isSafeInteger(value) && value >= schema.minimum;
    case "boolean":
      return typeof value === "boolean";
    default:
      return false;
  }
}
