import { readOrders } from "./gateway.mjs";
try {
  process.stdout.write(
    JSON.stringify(readOrders(process.argv[2], Number(process.argv[3]))),
  );
} catch {
  process.exitCode = 1;
}
