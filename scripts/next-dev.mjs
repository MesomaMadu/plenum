import { existsSync } from "node:fs";
// Map the preview runner's host and strict-port flags onto Next's CLI.
const args = process.argv
  .slice(2)
  .filter((v) => v !== "--strictPort")
  .map((v) => (v === "--host" ? "--hostname" : v));
const preview =
  existsSync(".sites-runtime/review-production") &&
  existsSync(".next/BUILD_ID");
if (preview) process.env.PLENUM_LOOPBACK_PREVIEW = "1";
process.argv = [
  process.execPath,
  "next",
  ...(preview ? ["start"] : ["dev", "--webpack"]),
  ...args,
];
await import("next/dist/bin/next");
