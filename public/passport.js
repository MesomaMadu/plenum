// Plenum passport verifier. Use a trusted issuer key obtained separately.
// Web Crypto, no SDK, backend, cookies or network required.
const raw = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const bytes = (value) => new TextEncoder().encode(JSON.stringify(value));
const alg = { name: "ECDSA", hash: "SHA-256" };
export const scopes = {
  buyer: "propose",
  trust_check: "check_supplier",
  policy_guard: "evaluate",
};
export function passportPayload(p) {
  return bytes([
    "plenum/passport/1",
    p.issuer,
    p.subject,
    p.role,
    p.scope,
    p.key,
    p.proof,
    p.request,
    p.nonce,
    p.project,
    p.policy,
    p.epoch,
    p.issued,
    p.expires,
  ]);
}
export async function fingerprint(key) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", raw(key)))]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}
// The live epoch comes from the issuing workspace. A signature alone cannot tell
// an offline reader about a later revocation.
export async function verifyPassport(p, trustedKey, epoch, now = Date.now()) {
  try {
    if (
      !trustedKey ||
      p.issuer !== trustedKey ||
      p.epoch !== epoch ||
      !Number.isSafeInteger(epoch) ||
      !Number.isSafeInteger(p.issued) ||
      p.issued > now ||
      p.expires !== p.issued + 86400000 ||
      p.expires <= now ||
      !Object.hasOwn(scopes, p.role) ||
      p.scope !== scopes[p.role] ||
      p.subject !==
        "plenum:" + (await fingerprint(trustedKey)) + ":" + p.role ||
      raw(p.key).length !== 65 ||
      raw(p.proof).length !== 64 ||
      b64(raw(p.signature)) !== p.signature
    )
      return false;
    const key = await crypto.subtle.importKey(
      "raw",
      raw(trustedKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      alg,
      key,
      raw(p.signature),
      passportPayload(p),
    );
  } catch {
    return false;
  }
}
