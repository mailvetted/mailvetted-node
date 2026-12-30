# Mailvetted for Node.js

[![npm](https://img.shields.io/npm/v/mailvetted)](https://www.npmjs.com/package/mailvetted)
[![Tests](https://github.com/mailvetted/mailvetted-node/actions/workflows/test.yml/badge.svg)](https://github.com/mailvetted/mailvetted-node/actions/workflows/test.yml)

Official Node.js client for the [Mailvetted](https://mailvetted.com) email verification API.
Check whether an address really exists before you send to it: SMTP mailbox check, catch-all, disposable and role
detection, typo suggestions, bulk lists and an email finder.

- No dependencies, Node 18+
- TypeScript types included
- Waits and retries on rate limits for you
- `verifyMany()` handles any list size
- Webhook signature check included

## Install

```bash
npm install mailvetted
```

## Quick start

Create an API key in your [account](https://mailvetted.com/account#api). A test key (`ev_test_...`) is free and
returns sample results, so you can build your integration without using credits.

```js
import Mailvetted from "mailvetted";

const mv = new Mailvetted("ev_live_..."); // or set MAILVETTED_API_KEY

const result = await mv.verify("jane@example.com");
console.log(result.state);  // deliverable / undeliverable / risky / unknown
console.log(result.reason); // e.g. mailbox_ok, mailbox_not_found, catch_all, disposable
console.log(result.score);  // 0-100
```

Main fields of a result:

| Field | Meaning |
| --- | --- |
| `state` | `deliverable`, `undeliverable`, `risky` or `unknown` |
| `category` | finer grained: `valid`, `invalid`, `catch_all`, `risky`, `do_not_mail`, `unknown` ... |
| `reason` | why, e.g. `mailbox_not_found`, `disposable`, `role_based` ([all fields](https://mailvetted.com/docs/api#fields)) |
| `score` | 0-100 confidence that mail will be delivered |
| `accept_all` | the domain accepts every address (catch-all) |
| `disposable`, `role`, `free` | throwaway domain, role address like `info@`, free provider like Gmail |
| `did_you_mean` | typo fix, e.g. `jane@gmail.com` for `jane@gmial.com` |

`unknown` results don't use credits.

## Validate a signup form

```js
app.post("/signup", async (req, res) => {
  const r = await mv.verify(req.body.email);
  if (r.state === "undeliverable" || r.disposable) {
    return res.status(400).json({ error: r.did_you_mean ? `Did you mean ${r.did_you_mean}?` : "Please use a real email address." });
  }
  // ...create the account
});
```

## Bulk lists

```js
const results = await mv.verifyMany(addresses); // any size; batches of 500, waits until done
const bad = results.filter((r) => r.state === "undeliverable").map((r) => r.email);
```

Or control the batches yourself:

```js
const batch = await mv.createBatch(["a@example.com", "b@example.com"], { callbackUrl: "https://you.example/hook" });
const done = await mv.waitForBatch(batch.id);
for (const r of done.emails) console.log(r.email, r.state);
```

Catch-all addresses get a second, slower check. `waitForBatch` waits for it too; pass `{ waitForCatchAll: false }`
to return as soon as the first pass is done.

### Webhooks

When you pass `callbackUrl`, the finished batch is POSTed to you. Check the signature with your webhook secret
(Account > API > Webhook signing secret). Use the raw body:

```js
import express from "express";
import { verifyWebhook } from "mailvetted";

app.post("/hook", express.raw({ type: "application/json" }), (req, res) => {
  if (!verifyWebhook(process.env.WEBHOOK_SECRET, req.body, req.get("X-Signature"))) return res.sendStatus(400);
  const batch = JSON.parse(req.body);
  // ...
  res.sendStatus(200);
});
```

## Find an email address

```js
const hit = await mv.find({ fullName: "Jane Doe", domain: "example.com" });
console.log(hit.email, hit.confidence);
```

Credits are only used when an address is found. For many people use `createFindBatch()` and `waitForFindBatch()`.

## Errors

```js
import { InvalidRequestError, InsufficientCreditsError, RateLimitError, MailvettedError } from "mailvetted";

try {
  await mv.verify(address);
} catch (e) {
  if (e instanceof InvalidRequestError) { /* 422, not an email address */ }
  else if (e instanceof InsufficientCreditsError) { /* 402 */ }
  else if (e instanceof RateLimitError) { /* 429 after retries; e.retryAfter seconds */ }
  else if (e instanceof MailvettedError) { /* e.status, e.code, e.message */ }
}
```

`mv.rateLimit` holds the limit and remaining requests from the last response.

## Test key results

With a test key the part before `@` picks the sample result: `deliverable@`, `undeliverable@`, `risky@`,
`catchall@`, `disposable@`, `role@`, `unknown@` (anything else is deliverable).

## CommonJS

The package is an ES module. In CommonJS use `const { Mailvetted } = await import("mailvetted")`, or plain
`require("mailvetted")` on Node 20.19+ / 22.12+.

## Links

[API docs](https://mailvetted.com/docs/api) · [Pricing](https://mailvetted.com/pricing) ·
[Bounce code dictionary](https://mailvetted.com/bounce-codes) · [Open data](https://mailvetted.com/open-data)

## License

MIT
