// Run on the app server. Only the fingerprint is printed for SQL enrollment.
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const file = ".env.local";
const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
let value = fromFile.PLENUM_PROFILE_TOKEN;
if (!value) {
  value = randomBytes(32).toString("hex");
  if (existsSync(file)) chmodSync(file, 0o600);
  appendFileSync(file, "\nPLENUM_PROFILE_TOKEN=" + value + "\n", {
    mode: 0o600,
  });
}
if (!/^[a-f0-9]{64}$/.test(value))
  throw Error("Expected a 32-byte hex profile token.");
const hash = createHash("sha256").update(value).digest("hex");
console.log(
  "insert into plenum_private.profile_clients (fingerprint) values ('" +
    hash +
    "') on conflict do nothing;",
);
