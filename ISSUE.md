# Title

`superRefine(async ...)` silently drops `ctx.addIssue` when `globalThis.Promise` is patched (Zone.js / Angular NgZone / `@opentelemetry/context-zone`)

# Body

## Description

When `globalThis.Promise` has been replaced by a subclass (Zone.js's `ZoneAwarePromise`, Angular's NgZone, `@opentelemetry/context-zone`, etc.), zod v4 silently drops issues added inside an `async` `superRefine`. `parseAsync` resolves "successfully" before the async refinement even completes, and any `ctx.addIssue()` call inside the refinement has no effect on the parse result.

This breaks form validation in any app that uses zod async refinements alongside browser tracing/context libraries. We hit this in production via `@opentelemetry/context-zone` and the user-facing impact was significant — a duplicate-email check in an admin form silently let through submissions despite the async refinement detecting them, which caused 500 errors downstream.

## Minimum reproduction

Repro repo: https://github.com/Restingsound/zod-async-refine-zonejs-repro — also pasted below.

```js
// repro.mjs
import "zone.js"; // patches globalThis.Promise = ZoneAwarePromise
import { z } from "zod";

console.log("globalThis.Promise.name:", globalThis.Promise.name);
console.log(
  "async-fn return instanceof globalThis.Promise:",
  ((async () => {})() instanceof globalThis.Promise),
);

const schema = z
  .object({ email: z.string() })
  .superRefine(async (data, ctx) => {
    await new Promise((r) => setTimeout(r, 10));
    ctx.addIssue({
      code: "custom",
      message: "Always fails",
      path: ["email"],
    });
  });

const result = await schema.safeParseAsync({ email: "test@example.com" });
console.log("result.success:", result.success);
console.log("result.error?.issues:", result.error?.issues);
```

```json
// package.json
{
  "name": "repro",
  "private": true,
  "type": "module",
  "dependencies": {
    "zod": "4.4.3",
    "zone.js": "0.16.2"
  }
}
```

Run: `pnpm i && node repro.mjs`

### Expected output

```
result.success: false
result.error?.issues: [ { code: 'custom', message: 'Always fails', path: ['email'] } ]
```

### Actual output

```
globalThis.Promise.name: ZoneAwarePromise
async-fn return instanceof globalThis.Promise: false   ← root cause
result.success: true
result.error?.issues: undefined
```

A control script that omits `import "zone.js"` produces the expected output, confirming this is specifically the patched-Promise interaction.

## Root cause

In [`packages/zod/src/v4/core/schemas.ts`](https://github.com/colinhacks/zod) (`$ZodType.init` → `runChecks`), the async-vs-sync branch hinges on:

```js
const _ = ch._zod.check(payload);
if (_ instanceof Promise && ctx?.async === false) {
  throw new core.$ZodAsyncError();
}
if (asyncResult || _ instanceof Promise) {
  asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
    await _;
    // …collect issues added during await
  });
}
```

The fallthrough path (when `_ instanceof Promise` is `false`) returns the payload synchronously without awaiting the refinement's promise. `parseAsync` then sees `result.issues.length === 0` and resolves "successfully," while the user's `await` and subsequent `ctx.addIssue()` actually run a tick later on a Promise no one is waiting on.

The reason this happens under Zone.js is subtle but well-defined:

1. Zone.js sets `globalThis.Promise = ZoneAwarePromise` at load time.
2. ES2017+ `async function` syntax (V8 et al.) constructs its return value from the internal `%Promise%` intrinsic, **not** from `globalThis.Promise`. The returned object is a native `Promise` instance.
3. Inside zod's bundled scope, the bare identifier `Promise` resolves to `globalThis.Promise` (now `ZoneAwarePromise`).
4. `nativePromise instanceof ZoneAwarePromise` → `false`. zod's branch chooses the sync path.

OpenTelemetry's own [`@opentelemetry/sdk-trace-web` README](https://github.com/open-telemetry/opentelemetry-js/tree/main/packages/opentelemetry-sdk-trace-web) explicitly notes:

> `ZoneContextManager` does not work with JS code targeting `ES2017+`. In order to use the `ZoneContextManager`, please transpile back to `ES2015`.

So this isn't a Zone.js bug per se — it's a consequence of patching `globalThis.Promise` in a modern JS environment, which is also what NgZone and any other "context propagation via Promise patch" library will do.

## Suggested fix

Replace `instanceof Promise` with duck-typing on `.then`:

```js
const isThenable = (v) => v != null && typeof v.then === "function";

// …
if (isThenable(_) && ctx?.async === false) {
  throw new core.$ZodAsyncError();
}
if (asyncResult || isThenable(_)) {
  asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
    await _;
    // …
  });
}
```

This is the idiomatic Promise/A+ approach and is robust to any environment that wraps, subclasses, or replaces `Promise`. It also matches how `await` itself recognizes thenables internally (which is precisely why the async refinement's body runs correctly even though zod misclassifies the return type).

Same pattern would apply at every other `instanceof Promise` site inside zod v4 core (in `packages/core/src/schemas.ts` — `$ZodType.init`'s `runChecks` loop, the pipe/codec result handlers, and `parseAsync` itself).

## Affected environments

- `zone.js` (any version that patches `Promise`)
- Angular apps (NgZone uses Zone.js)
- `@opentelemetry/context-zone` (transitive Zone.js)
- Any custom code that does `globalThis.Promise = SubclassOfPromise` for context tracking

Confirmed broken with: `zod@4.4.3` (latest at time of filing), `zone.js@0.16.2` (latest), Node 22.

## Workarounds (for users hitting this)

Until a fix lands, options are:

1. Move async checks out of `superRefine` into your form's submit handler / `onBlur` callback. Use `setError` (RHF) or equivalent.
2. If using `@opentelemetry/context-zone`, switch to `StackContextManager` from `@opentelemetry/sdk-trace-web` (no Promise patching, but no context propagation across async boundaries either — see OTel docs).
3. Patch zod locally with the duck-typing fix above.
