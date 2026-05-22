// Control: same schema, NO zone.js. Demonstrates that the async superRefine
// works correctly when globalThis.Promise is not patched.
//
// Run: pnpm i && pnpm control
// Expected: parseAsync correctly reports the issue (success: false).

import { z } from "zod";

console.log("=== Environment (no zone.js) ===");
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
  console.log("❌ Unexpected: issue was dropped even without zone.js.");
  process.exit(1);
} else {
  console.log("✅ Expected: issue is reported without zone.js.");
  process.exit(0);
}
