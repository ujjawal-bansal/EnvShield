import { createInterface } from "node:readline";
const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
for (const q of [
  { tool: "payment_status", args: { id: 1 } },
  { tool: "list_orders", args: { limit: 2 } },
]) {
  console.log(JSON.stringify(q));
  const { value } = await input.next();
  if (!value || JSON.parse(value).error) process.exit(1);
}
process.exit(0);
