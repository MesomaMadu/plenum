import { createHmac, randomUUID } from "node:crypto";
import type { MongoStorage } from "./mongo-store";

type StorageMethods = Pick<MongoStorage, "readWorkspace" | "readProfile" |
  "writeProfile" | "readByGrant" | "openWorkspace" | "saveWorkspace">;

// Only the production Plenum backend may receive the signed payload.
// Keep authorization, Privy tokens and the issuer encryption key on Vercel.
export function renderStorage(): StorageMethods {
  const secret = process.env.PLENUM_STORAGE_SECRET;
  if (!secret || secret.length < 48) throw Error("Missing storage configuration");
  const key = secret;
  async function call<T>(op: keyof StorageMethods, ...args: unknown[]): Promise<T> {
    const body = JSON.stringify({ op, args });
    const stamp = String(Date.now());
    const nonce = randomUUID();
    const signature = createHmac("sha256", key)
      .update(stamp + "." + nonce + ".").update(body).digest("hex");
    const result = await fetch("https://plenum-storage.onrender.com/storage", {
      method: "POST", cache: "no-store", redirect: "error",
      headers: {
        "Content-Type": "application/json", "x-time": stamp,
        "x-nonce": nonce, "x-signature": signature,
      },
      signal: AbortSignal.timeout(85000), body,
    });
    if (result.status === 409 && op === "writeProfile")
      throw Object.assign(Error("Username unavailable"), { code: 11000 });
    if (!result.ok) throw Error("Storage request failed");
    const payload = await result.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
        (!Object.hasOwn(payload, "value") && op !== "readWorkspace"))
      throw Error("Unexpected storage response");
    return payload.value as T;
  }
  return {
    readWorkspace: (owner, revision) => call("readWorkspace", owner, revision),
    readProfile: (owner) => call("readProfile", owner),
    writeProfile: (owner, profile) => call("writeProfile", owner, profile),
    readByGrant: (id) => call("readByGrant", id),
    openWorkspace: (owner, state, issuer, create) => call("openWorkspace", owner, state, issuer, create),
    saveWorkspace: ({owner, revision, lock_id}, changes) =>
      call("saveWorkspace", {owner, revision, lock_id}, changes),
  };
}
