import { newIssuer, readIssuer } from "./authority";
const utf = new TextEncoder();
function master() {
  const secret = process.env.PLENUM_ISSUER_KEY?.trim() || "";
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("Missing workspace key.");
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.from(secret.match(/../g)!, (h) => parseInt(h, 16)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
function context(owner: string, publicKey: string) {
  return utf.encode(JSON.stringify(["plenum/issuer/1", owner, publicKey]));
}
export async function sealIssuer(owner: string) {
  const { publicKey, signing } = JSON.parse(await newIssuer());
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const secret = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: context(owner, publicKey) },
    await master(),
    utf.encode(JSON.stringify(signing)),
  );
  return JSON.stringify({
    publicKey,
    secret: Buffer.from(secret).toString("base64"),
    iv: Buffer.from(iv).toString("base64"),
  });
}
export async function openIssuer(owner: string, record: string) {
  const { publicKey, secret, iv } = JSON.parse(record);
  const clear = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: Buffer.from(iv, "base64"),
      additionalData: context(owner, publicKey),
    },
    await master(),
    Buffer.from(secret, "base64"),
  );
  return readIssuer(
    JSON.stringify({
      publicKey,
      signing: JSON.parse(new TextDecoder().decode(clear)),
    }),
  );
}
