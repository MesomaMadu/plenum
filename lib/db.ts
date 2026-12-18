// Explicit backend selection: never fall back across databases after a failed write.
export function mongoStorageEnabled() {
  const mode = process.env.PLENUM_STORAGE?.trim() || "supabase";
  if (mode !== "supabase" && mode !== "mongodb") throw Error("Invalid storage backend");
  return mode === "mongodb";
}
export async function hexDigest(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
export async function store(
  owner: string,
  path: string,
  method = "GET",
  body?: unknown,
  prefer = "return=representation",
) {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/$/, ""),
    key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim(),
    token = process.env.PLENUM_PROFILE_TOKEN?.trim();
  if (
    !url ||
    !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) ||
    !key?.startsWith("sb_publishable_") ||
    !token ||
    !/^[a-f0-9]{64}$/.test(token)
  )
    throw Error("Storage unavailable");
  return fetch(url + "/rest/v1/" + path, {
    method,
    headers: {
      apikey: key,
      "x-plenum-owner": owner,
      "x-plenum-access": token,
      "Content-Type": "application/json",
      Prefer: prefer,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
}
