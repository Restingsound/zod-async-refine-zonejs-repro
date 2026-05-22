# zod async `superRefine` + Zone.js bug repro

Minimal reproduction of a zod v4 bug where `ctx.addIssue()` inside an `async superRefine` is silently dropped when `globalThis.Promise` has been patched (Zone.js, Angular NgZone, `@opentelemetry/context-zone`, etc.).

## Run

```bash
pnpm install

pnpm control   # zod without zone.js — works correctly
pnpm repro     # zod with zone.js loaded — bug reproduces
```

## What you'll see

`pnpm control` →

```
globalThis.Promise.name: Promise
async-fn return instanceof globalThis.Promise: true
result.success: false
result.error?.issues: [ { code: 'custom', message: 'Always fails', path: ['email'] } ]
✅ Expected: issue is reported without zone.js.
```

`pnpm repro` →

```
globalThis.Promise.name: ZoneAwarePromise
async-fn return instanceof globalThis.Promise: false
result.success: true
result.error?.issues: undefined
❌ BUG: parseAsync resolved successfully despite ctx.addIssue() being called.
```

The full bug report ready for filing at https://github.com/colinhacks/zod/issues is in [`ISSUE.md`](./ISSUE.md).
