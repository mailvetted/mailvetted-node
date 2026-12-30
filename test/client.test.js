import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Mailvetted, VERSION, InvalidRequestError, InsufficientCreditsError, AuthenticationError,
  RateLimitError, APIConnectionError, verifyWebhook } from "../src/index.js";

function fakeFetch(...replies) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    const r = replies.shift();
    if (r instanceof Error) throw r;
    const [status, body, headers = {}] = Array.isArray(r) ? r : [200, r];
    return new Response(JSON.stringify(body), { status, headers: { "x-ratelimit-limit": "60", "x-ratelimit-remaining": "59", ...headers } });
  };
  fn.calls = calls;
  return fn;
}
const fast = { maxRetries: 2 };
globalThis.setTimeout = ((orig) => (fn, ms, ...a) => orig(fn, 0, ...a))(globalThis.setTimeout);

test("verify sends auth and client headers", async () => {
  const f = fakeFetch({ email: "jane@example.com", state: "deliverable" });
  const mv = new Mailvetted("ev_test_x", { fetch: f, baseUrl: "https://mailvetted.com" });
  assert.equal((await mv.verify("jane@example.com", { activity: true })).state, "deliverable");
  assert.equal(f.calls[0].url, "https://mailvetted.com/api/v1/verify?email=jane%40example.com&activity=true");
  assert.equal(f.calls[0].init.headers.Authorization, "Bearer ev_test_x");
  assert.equal(f.calls[0].init.headers["X-Client"], `mailvetted-node/${VERSION}`);
  assert.deepEqual(mv.rateLimit, { limit: 60, remaining: 59 });
});

test("errors map to classes", async () => {
  for (const [status, Cls] of [[401, AuthenticationError], [402, InsufficientCreditsError], [422, InvalidRequestError]]) {
    const mv = new Mailvetted("k", { fetch: fakeFetch([status, { error: { code: "c", message: "m" } }]) });
    await assert.rejects(mv.verify("x"), (e) => e instanceof Cls && e.status === status && e.code === "c" && e.message === "m");
  }
});

test("rate limit retried, then raised with retryAfter", async () => {
  const lim = [429, { error: { code: "rate_limited", message: "slow" } }, { "retry-after": "2" }];
  let mv = new Mailvetted("k", { fetch: fakeFetch(lim, { state: "deliverable" }), ...fast });
  assert.equal((await mv.verify("a@b.co")).state, "deliverable");
  const f = fakeFetch(lim, lim, lim);
  mv = new Mailvetted("k", { fetch: f, ...fast });
  await assert.rejects(mv.verify("a@b.co"), (e) => e instanceof RateLimitError && e.retryAfter === 2);
  assert.equal(f.calls.length, 3);
});

test("POST is not repeated after a network error", async () => {
  const f = fakeFetch(new TypeError("fetch failed"));
  await assert.rejects(new Mailvetted("k", { fetch: f }).createBatch(["a@b.co"]), APIConnectionError);
  assert.equal(f.calls.length, 1);
});

test("verifyMany chunks, waits for catch-all and keeps input order", async () => {
  const emails = [...Array(600).keys()].map((i) => `u${i}@x.co`).concat(["U0@x.co"]);
  const replies = [];
  for (const [s, e, id] of [[0, 500, 1], [500, 600, 2]]) {
    replies.push({ id, status: "queued" }, { id, status: "completed", catch_all_final: false },
      { id, status: "completed", catch_all_final: true, emails: [...Array(e - s).keys()].map((i) => ({ email: `u${s + i}@x.co`, state: "deliverable" })) });
  }
  const out = await new Mailvetted("k", { fetch: fakeFetch(...replies) }).verifyMany(emails, { interval: 1 });
  assert.equal(out.length, 601);
  assert.equal(out[599].email, "u599@x.co");
  assert.equal(out[600].email, "u0@x.co");
});

test("batch size limit", () => {
  assert.throws(() => new Mailvetted("k", { fetch: fakeFetch() }).createBatch([...Array(501).keys()].map(String)), RangeError);
});

test("webhook signature", () => {
  const body = '{"id": 1}', ts = 1_800_000_000;
  const sig = createHmac("sha256", "secret").update(`${ts}.${body}`).digest("hex");
  const h = `t=${ts},v1=${sig}`;
  assert.ok(verifyWebhook("secret", body, h, { now: ts + 10 }));
  assert.ok(!verifyWebhook("secret", body + " ", h, { now: ts + 10 }));
  assert.ok(!verifyWebhook("other", body, h, { now: ts + 10 }));
  assert.ok(!verifyWebhook("secret", body, h, { now: ts + 1000 }));
  assert.ok(!verifyWebhook("secret", body, "garbage", { now: ts }));
});

test("live with a test key", { skip: !process.env.MAILVETTED_TEST_KEY }, async () => {
  const mv = new Mailvetted(process.env.MAILVETTED_TEST_KEY);
  assert.equal((await mv.verify("undeliverable@example.com")).state, "undeliverable");
  assert.equal((await mv.account()).test_key, true);
  await assert.rejects(mv.verify("not-an-email"), InvalidRequestError);
  const b = await mv.createBatch(["deliverable@example.com", "risky@example.com"]);
  assert.equal((await mv.waitForBatch(b.id)).status, "completed");
  assert.equal((await mv.find({ fullName: "Jane Doe", domain: "example.com" })).email, "jane.doe@example.com");
});
