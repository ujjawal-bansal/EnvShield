import { ensure, Fault } from "./common.mjs";
export async function* lines(input, limit = 32768) {
  let pending = Buffer.alloc(0);
  for await (const chunk of input) {
    const buf = Buffer.concat([pending, Buffer.from(chunk)]);
    let start = 0,
      end;
    while ((end = buf.indexOf(10, start)) >= 0) {
      ensure(end - start <= limit, "message_too_large");
      if (end > start) yield buf.toString("utf8", start, end);
      start = end + 1;
    }
    pending = buf.subarray(start);
    ensure(pending.length <= limit, "message_too_large");
  }
  if (pending.length) yield pending.toString("utf8");
}
export function fromJSON(s) {
  try {
    return JSON.parse(s);
  } catch {
    throw new Fault("invalid_json");
  }
}
