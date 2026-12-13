import {
  fingerprint,
  passportPayload,
  scopes,
  verifyPassport,
} from "../public/passport.js";
import type { Entry, Role, Workspace, Draft, Grant } from "./policy";
export type Passport = {
  issuer: string;
  subject: string;
  role: Role;
  scope: string;
  key: string;
  proof: string;
  request: number;
  nonce: string;
  project: string;
  policy: number;
  epoch: number;
  issued: number;
  expires: number;
  signature: string;
};
const algorithm = { name: "ECDSA", namedCurve: "P-256" };
const b64 = (a: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(a)));
export type Authority = { publicKey: string; privateKey: CryptoKey };
export async function newIssuer() {
  const pair = (await crypto.subtle.generateKey(algorithm, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  return JSON.stringify({
    publicKey: b64(await crypto.subtle.exportKey("raw", pair.publicKey)),
    signing: await crypto.subtle.exportKey("jwk", pair.privateKey),
  });
}
export async function readIssuer(record: string): Promise<Authority> {
  const { publicKey, signing } = JSON.parse(record);
  return {
    publicKey,
    privateKey: await crypto.subtle.importKey(
      "jwk",
      signing,
      algorithm,
      false,
      ["sign"],
    ),
  };
}
export async function attest(e: Entry, authority: Authority, epoch: number) {
  if (!e.proofs || !e.nonce) throw Error("Unsigned handoff");
  const issuer = authority.publicKey,
    id = await fingerprint(issuer);
  const roles: Role[] = ["buyer", "trust_check", "policy_guard"];
  e.passports = await Promise.all(
    e.proofs.map(async ({ key, signature }, i) => {
      const role = roles[i];
      const claims = {
        issuer,
        subject: "plenum:" + id + ":" + role,
        role,
        scope: scopes[role],
        key,
        proof: signature,
        request: e.id,
        nonce: e.nonce!,
        project: e.project,
        policy: e.version,
        epoch,
        issued: e.time,
        expires: e.time + 86400000,
      };
      return {
        ...claims,
        signature: b64(
          await crypto.subtle.sign(
            { name: "ECDSA", hash: "SHA-256" },
            authority.privateKey,
            passportPayload(claims),
          ),
        ),
      };
    }),
  );
}
export async function validPassports(
  entry: Entry,
  issuer: string,
  epoch: number,
  now: number,
) {
  if (entry.passports?.length !== 3 || entry.proofs?.length !== 3) return false;
  for (const [i, p] of entry.passports.entries()) {
    if (
      p.role !== ["buyer", "trust_check", "policy_guard"][i] ||
      p.key !== entry.proofs[i].key ||
      p.proof !== entry.proofs[i].signature ||
      p.nonce !== entry.nonce ||
      p.request !== entry.id ||
      p.project !== entry.project ||
      p.policy !== entry.version ||
      p.issued !== entry.time ||
      !(await verifyPassport(p, issuer, epoch, now))
    )
      return false;
  }
  return true;
}
export async function digest(value: string) {
  return b64(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
}
export type GrantRequest = {
  kind: "grant";
  name: string;
  project: string;
  cap: number;
};
export async function issueGrant(
  state: Workspace,
  id: string,
  c: GrantRequest,
  now: number,
) {
  if (
    !id ||
    state.stopped ||
    !state.policies[0].enabled ||
    !Number.isSafeInteger(c.cap) ||
    c.cap < 1 ||
    c.cap > state.policies[0].limit ||
    !c.name.trim() ||
    c.name.length > 48
  )
    throw Error("Invalid app scope");
  const grants = (state.grants ??= []);
  if (grants.filter((g) => !g.revoked && g.expires > now).length >= 10)
    throw Error("Too many active grants");
  const token =
    "plm1." +
    id +
    "." +
    crypto.randomUUID().replaceAll("-", "") +
    crypto.randomUUID().replaceAll("-", "");
  const grant: Grant = {
    id: crypto.randomUUID(),
    name: c.name.trim(),
    project: c.project,
    cap: c.cap,
    created: now,
    expires: now + 86400000,
    hash: await digest(token),
  };
  grants.unshift(grant);
  return token;
}
export async function findGrant(state: Workspace, token: string, now: number) {
  if (state.stopped || !state.policies[0].enabled) return;
  const hash = await digest(token);
  return state.grants?.find(
    (g) => g.hash === hash && !g.revoked && g.created <= now && g.expires > now,
  );
}
export function scoped(g: Grant, d: Draft) {
  return g.project === d.project && d.cents > 0 && d.cents <= g.cap;
}
