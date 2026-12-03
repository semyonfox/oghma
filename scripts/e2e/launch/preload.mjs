import { createRequire } from "node:module";
import { resolve } from "node:path";

const origin = new URL(process.env.E2E_LAUNCH_FIXTURE_ORIGIN);
if (origin.href !== `${origin.origin}/` || origin.protocol !== "http:" || origin.hostname !== "127.0.0.1") {
  throw new Error("Launch fixtures must listen on 127.0.0.1");
}

// resolve the same copy of Undici as the standalone server or the worker
const { Agent } = createRequire(resolve(process.argv[1]))("undici");
const direct = new Agent();
const dispatch = Agent.prototype.dispatch;
Agent.prototype.dispatch = function (options, handler) {
  if (String(options.origin) === "https://canvas.example.com") {
    return dispatch.call(direct, { ...options, origin: origin.origin }, handler);
  }
  return dispatch.call(this, options, handler);
};

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  if (input === "https://api.resend.com/emails") {
    return realFetch(new URL("/emails", origin), { ...init, headers: { "content-type": "application/json" } });
  }
  return realFetch(input, init);
};
