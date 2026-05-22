// Minimal reproduction: zod v4 silently drops issues added inside an async
// `superRefine` when `globalThis.Promise` has been patched (e.g. by Zone.js,
// Angular's NgZone, or @opentelemetry/context-zone).
//
// Run: pnpm i && pnpm repro
// Expected: parseAsync should throw / safeParse should report success: false.
// Actual:   parseAsync resolves successfully; the addIssue() is dropped.
//
// Root cause: zod's `runChecks` uses `_ instanceof Promise` to detect whether
// a check is async. V8 async functions return a Promise constructed from the
// original native %Promise%, but Zone.js replaces globalThis.Promise with
// ZoneAwarePromise. Inside zod's bundled scope, `Promise` is now
// ZoneAwarePromise — and the async function's return is NOT instanceof
// ZoneAwarePromise. So `_ instanceof Promise` returns false, zod treats the
// async refinement as sync, payload.issues is unchanged at the point of the
// async resolution check, and parseAsync resolves "successfully".

import "zone.js"; // patches globalThis.Promise = ZoneAwarePromise
import { z } from "zod";

// Sanity: confirm Zone.js patched the global Promise.
console.log("=== Environment ===");
console.log("globalThis.Promise.name:", globalThis.Promise.name);
console.log(
  "Native async-fn return is instanceof globalThis.Promise:",
  ((async () => {})() instanceof globalThis.Promise),
);
console.log();

const schema = z
  .object({
    email: z.string(),
  })
  .superRefine(async (data, ctx) => {
    console.log("[superRefine] entered for:", data.email);
    await new Promise((r) => setTimeout(r, 10));
    console.log("[superRefine] after await — adding issue");
    ctx.addIssue({
      code: "custom",
      message: "Always fails (should block parse)",
      path: ["email"],
    });
  });

console.log("=== safeParseAsync ===");
const result = await schema.safeParseAsync({ email: "test@example.com" });
console.log("result.success:", result.success);
console.log("result.error?.issues:", result.error?.issues);
console.log();

if (result.success) {
  console.log(
    "❌ BUG: parseAsync resolved successfully despite ctx.addIssue() being called.",
  );
  console.log(
    "   The async superRefine ran (see [superRefine] logs above) but zod did",
  );
  console.log(
    "   not await it before deciding the schema was valid.",
  );
  process.exit(1);
} else {
  console.log("✅ Expected behavior: parseAsync correctly reported issues.");
  process.exit(0);
}
