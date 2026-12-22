import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  evaluate,
  update,
  initial,
  verify,
  payload,
  agents,
  cents,
} from "../lib/policy.ts";
import { AgentNetwork, validateNetwork } from "../public/runtime/kernel.js";

const now = Date.now();
const state = initial(now);
const p = state.policies[0];
Object.assign(p, {
  auto: 100000,
  manager: 1000000,
  limit: 5000000,
  trusted: ["0x" + "a".repeat(40)],
});
const draft = {
  item: "Copper",
  vendor: "0x" + "a".repeat(40),
  project: "Summit Tower",
  cents: 894000,
};
async function issue(d = draft, prior = 0) {
  const proofs = [],
    nonce = crypto.randomUUID();
  for (let i = 0; i < agents.length; i++) {
    const kp = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    const bytes = new TextEncoder().encode(payload(d, p, nonce, proofs, prior));
    const signature = Buffer.from(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        kp.privateKey,
        bytes,
      ),
    ).toString("base64");
    const key = Buffer.from(
      await crypto.subtle.exportKey("raw", kp.publicKey),
    ).toString("base64");
    proofs.push({ key, signature });
  }
  return { kind: "create", draft: d, proofs, nonce, version: p.version };
}
test("the portable graph validates and exposes no write actions", () => {
  const file = (name) => JSON.parse(readFileSync("public/" + name, "utf8"));
  const m = file("agent-manifest.json"),
    n = m.networks[0],
    g = new AgentNetwork(file(n.hocon), n.name);
  assert.deepEqual(validateNetwork(g).errors, []);
  assert.equal(g.findFrontMan(), n.front_man);
  assert.deepEqual(m.actions.agentTools, ["preview_policy", "check_supplier"]);
});
test("exact dollar and cent boundaries", () => {
  for (const [amt, tier, status] of [
    ["1000", 0, "Auto-approved"],
    ["1000.01", 1, "Pending"],
    ["10000", 1, "Pending"],
    ["10000.01", 2, "Pending"],
    ["50000", 2, "Pending"],
    ["50000.01", 2, "Blocked"],
  ]) {
    const r = evaluate({ ...draft, cents: cents(amt) }, p);
    assert.equal(r.tier, tier);
    assert.equal(r.status, status);
  }
  assert.equal(cents("1.009"), 0);
});
test("disabled buyer and untrusted supplier always block", () => {
  assert.equal(
    evaluate({ ...draft, cents: 1, vendor: "Atlas Supply" }, p).status,
    "Blocked",
  );
  assert.equal(
    evaluate({ ...draft, cents: 1 }, { ...p, enabled: false }).status,
    "Blocked",
  );
});
test("tampered amount, switched supplier, replayed key and reversed handoffs fail verification", async () => {
  const { proofs, nonce } = await issue();
  assert.ok(await verify(draft, p, nonce, proofs));
  assert.equal(
    await verify({ ...draft, cents: draft.cents + 1 }, p, nonce, proofs),
    false,
  );
  assert.equal(
    await verify({ ...draft, vendor: "Wesco" }, p, nonce, proofs),
    false,
  );
  assert.equal(
    await verify(draft, p, nonce, [proofs[0], proofs[0], proofs[2]]),
    false,
  );
  assert.equal(await verify(draft, p, nonce, [...proofs].reverse()), false);
});
test("one request per nonce, one review per pending request", async () => {
  const s = structuredClone(state),
    c = await issue();
  await update(s, c, now);
  await assert.rejects(update(s, c, now));
  const decision = {
    kind: "decide",
    id: s.entries[0].id,
    note: "Verified",
    approve: true,
  };
  await update(s, decision, now);
  assert.equal(s.entries[0].status, "Approved");
  await assert.rejects(update(s, decision, now));
});
test("changed policy cannot be bypassed by prior handoff or stale reviewer", async () => {
  const s = structuredClone(state),
    c = await issue();
  await update(s, c, now);
  const other = await issue();
  await update(s, { kind: "policy", policy: { ...p, manager: 300000 } }, now);
  await assert.rejects(update(s, other, now));
  const decision = {
    kind: "decide",
    id: s.entries[0].id,
    note: "",
    approve: true,
  };
  await assert.rejects(update(s, decision, now));
  await update(s, { ...decision, approve: false }, now);
  assert.equal(s.entries[0].status, "Rejected");
});
test("malformed policy and unsigned request refused", async () => {
  const s = structuredClone(state);
  await assert.rejects(
    update(s, { kind: "policy", policy: { ...p, manager: p.auto } }, now),
  );
  await assert.rejects(
    update(
      s,
      {
        kind: "create",
        draft,
        proofs: [],
        nonce: crypto.randomUUID(),
        version: 1,
      },
      now,
    ),
  );
});

import {
  envelope,
  sameOriginWrite,
  boundedBody,
  issueChallenge,
  matchesChallenge,
} from "../lib/guard.ts";

test("only the expected command fields and types can be submitted", async () => {
  const c = await issue();
  const valid = (command) =>
    envelope.safeParse({ revision: 1, command }).success;
  assert.ok(valid(c));
  assert.ok(valid({ kind: "policy", policy: p }));
  assert.ok(!valid({ ...c, status: "Approved" }));
  assert.ok(!valid({ ...c, nonce: "reused" }));
  assert.ok(!valid({ ...c, draft: { ...draft, item: "Wire\u202e" } }));
  assert.ok(!valid({ ...c, draft: { ...draft, cents: "450" } }));
  const decision = {
    kind: "decide",
    approve: true,
    id: 3109,
    note: "Reviewed",
  };
  assert.ok(valid(decision));
  assert.ok(!valid({ ...decision, role: "VP Operations" }));
  assert.ok(!valid({ ...decision, note: "a".repeat(301) }));
});

test("a one-time challenge is bound to the purchase, signer order, policy, revision and expiration", async () => {
  const signed = envelope.parse({
    revision: 3,
    command: await issue(),
  }).command;
  const roster = signed.proofs.map((x) => x.key);
  const prep = {
    kind: "prepare",
    version: signed.version,
    draft: signed.draft,
    roster,
  };
  const { record, nonce } = issueChallenge(prep, 3, now);
  const input = { ...signed, nonce };
  assert.ok(matchesChallenge(record, input, 3, now + 89999));
  assert.ok(!matchesChallenge(record, input, 3, now + 90000));
  assert.ok(!matchesChallenge(record, input, 4, now));
  assert.ok(!matchesChallenge(null, input, 3, now));
  assert.ok(
    !matchesChallenge(issueChallenge(prep, 3, now).record, input, 3, now),
  );
  for (const patch of [
    { draft: { ...input.draft, cents: draft.cents + 1 } },
    { proofs: [...signed.proofs].reverse() },
    { version: signed.version + 1 },
    { nonce: crypto.randomUUID() },
  ])
    assert.ok(!matchesChallenge(record, { ...input, ...patch }, 3, now));
  assert.throws(() =>
    issueChallenge(
      { ...prep, roster: [roster[0], roster[1], roster[0]] },
      3,
      now,
    ),
  );
});

test("approval rechecks the signed record and any new restriction on the supplier", async () => {
  const s = structuredClone(state);
  await update(s, await issue(), now);
  const decision = {
    kind: "decide",
    id: s.entries[0].id,
    approve: true,
    note: "",
  };
  const changed = structuredClone(s);
  changed.entries[0].cents++;
  await assert.rejects(update(changed, decision, now), /Unverified/);
  delete changed.entries[0].proofs;
  await assert.rejects(update(changed, decision, now), /Unverified/);
  await update(
    s,
    {
      kind: "policy",
      policy: {
        ...p,
        trusted: p.trusted.filter((name) => name !== draft.vendor),
      },
    },
    now,
  );
  await assert.rejects(update(s, decision, now), /Re-submit/);
});

test("write requests must use the workspace header, JSON and same origin, with an 8 KiB byte limit", async () => {
  const url = "https://plenum.example";
  const req = (headers = {}, body = "{}") =>
    new Request(url, {
      method: "POST",
      body,
      headers: {
        "x-plenum": "workspace",
        "Content-Type": "application/json; charset=utf-8",
        Origin: url,
        "sec-fetch-site": "same-origin",
        ...headers,
      },
    });
  assert.ok(sameOriginWrite(req()));
  for (const headers of [
    { Origin: "https://other.example" },
    { "sec-fetch-site": "cross-site" },
    { "x-plenum": "" },
    { "Content-Type": "text/plain" },
  ])
    assert.ok(!sameOriginWrite(req(headers)));
  assert.equal(await boundedBody(req()), "{}");
  assert.equal((await boundedBody(req({}, "a".repeat(8192)))).length, 8192);
  assert.equal(await boundedBody(req({}, "é".repeat(4097))), null);
});

import { routeFor, recent } from "../lib/policy.ts";
import {
  newIssuer,
  readIssuer,
  attest,
  validPassports,
  issueGrant,
  findGrant,
  scoped,
} from "../lib/authority.ts";
import { verifyPassport } from "../public/passport.js";
import { privyOwner } from "../lib/privy.ts";
import { SignJWT, generateKeyPair } from "jose";

test("24h supplier totals include pending orders across projects but exclude rejections and blocked requests", async () => {
  const s = structuredClone(state);
  assert.equal(recent(s.entries, draft.vendor, now), 0);
  const a = { ...draft, cents: 60000 },
    b = { ...draft, cents: 50000, project: "Harbor Point" };
  await update(s, await issue(a), now);
  assert.equal(s.entries[0].status, "Auto-approved");
  assert.equal(routeFor(s.entries, b, p, now + 1).tier, 1);
  assert.equal(
    routeFor(s.entries, { ...b, vendor: "0x" + "b".repeat(40) }, p, now + 1)
      .tier,
    0,
  );
  await assert.rejects(update(s, await issue(b), now + 1), /signature/);
  await update(s, await issue(b, a.cents), now + 1);
  const entry = s.entries[0];
  assert.equal(entry.split, true);
  assert.equal(entry.status, "Pending");
  assert.equal(recent(s.entries, a.vendor, now + 2), 110000);
  assert.equal(recent(s.entries, a.vendor, now + 86400000), 50000);
  assert.equal(
    routeFor(s.entries, { ...a, cents: p.limit - 109999 }, p, now + 2).status,
    "Blocked",
  );
  await update(
    s,
    { kind: "decide", id: entry.id, note: "Duplicate", approve: false },
    now + 3,
  );
  assert.equal(recent(s.entries, a.vendor, now + 4), 60000);
  await update(s, await issue({ ...b, cents: p.limit }, 60000), now + 5);
  assert.equal(s.entries[0].status, "Blocked");
  assert.equal(recent(s.entries, a.vendor, now + 6), 60000);
});
test("a split request needs a second reviewer without double-counting itself", async () => {
  const s = structuredClone(state);
  await update(s, await issue({ ...draft, cents: 400000 }), now);
  await update(s, await issue({ ...draft, cents: 700000 }, 400000), now + 1);
  const e = s.entries[0];
  assert.equal(e.tier, 2);
  s.policies[0].reviewer = "b".repeat(64);
  await update(
    s,
    { kind: "decide", id: e.id, approve: true, note: "Checked" },
    now + 2, "a".repeat(64),
  );
  assert.equal(e.status, "Pending");
  assert.equal(e.firstApproval.note, "Checked");
});
test("workspace passports bind each key and scope to a request and expire or revoke independently of the signature", async () => {
  const s = structuredClone(state);
  await update(s, await issue(), now);
  const authority = await readIssuer(await newIssuer());
  const e = s.entries[0];
  await attest(e, authority, 0);
  assert.ok(await validPassports(e, authority.publicKey, 0, now));
  assert.ok(!(await validPassports(e, authority.publicKey, 1, now)));
  assert.ok(!(await validPassports(e, authority.publicKey, 0, now + 86400000)));
  assert.ok(
    !(await validPassports(
      e,
      (await readIssuer(await newIssuer())).publicKey,
      0,
      now,
    )),
  );
  const pass = e.passports[0];
  for (const field of [
    { scope: "approve" },
    { request: 20 },
    { role: "trust_check" },
    { project: "Other" },
    { key: e.proofs[1].key },
    { signature: "bogus" },
  ]) {
    assert.ok(
      !(await verifyPassport(
        { ...pass, ...field },
        authority.publicKey,
        0,
        now,
      )),
    );
  }
  e.passports.reverse();
  assert.ok(!(await validPassports(e, authority.publicKey, 0, now)));
});
const grantSpec = {
  kind: "grant",
  name: "ERP",
  project: draft.project,
  cap: 900000,
};
test("app access is hashed, scoped, time-bound, revocable and never accepts higher amounts or other projects", async () => {
  const s = structuredClone(state);
  const token = await issueGrant(s, crypto.randomUUID(), grantSpec, now);
  const g = await findGrant(s, token, now);
  assert.ok(g && scoped(g, draft));
  assert.ok(!JSON.stringify(s).includes(token));
  assert.ok(!scoped(g, { ...draft, cents: g.cap + 1 }));
  assert.ok(!scoped(g, { ...draft, project: "Harbor Point" }));
  assert.ok(!(await findGrant(s, token, now + 86400000)));
  assert.ok(!(await findGrant(s, token + "x", now + 1)));
  await update(s, { kind: "revoke", id: g.id }, now + 1);
  assert.ok(!(await findGrant(s, token, now + 2)));
});
test("emergency stop cancels pending reviews and old grants remain invalid after restart", async () => {
  const s = structuredClone(state);
  await update(s, await issue(), now);
  const token = await issueGrant(s, crypto.randomUUID(), grantSpec, now);
  await update(s, { kind: "emergency", stop: true }, now + 1);
  assert.equal(s.epoch, 1);
  assert.ok(!s.entries.some((e) => e.status === "Pending"));
  await assert.rejects(update(s, await issue(), now + 2), /stopped/);
  await assert.rejects(issueGrant(s, crypto.randomUUID(), grantSpec, now + 2));
  await update(s, { kind: "emergency", stop: false }, now + 3);
  assert.ok(!(await findGrant(s, token, now + 4)));
  await assert.rejects(
    update(
      s,
      { kind: "decide", id: s.entries[0].id, approve: true, note: "" },
      now + 5,
    ),
  );
  await update(s, await issue(), now + 6);
  assert.equal(s.entries[0].status, "Pending");
});
test("Privy access tokens must be signed for this app and session by the expected issuer", async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const id = "test-app",
    ts = Math.floor(Date.now() / 1000);
  const request = async (overrides) => {
    const token = await new SignJWT({
      sid: "session",
      sub: "did:privy:test",
      iss: "privy.io",
      aud: id,
      exp: ts + 300,
      iat: ts,
      ...overrides,
    })
      .setProtectedHeader({ alg: "ES256", typ: "JWT" })
      .sign(privateKey);
    return new Request("https://example.org", {
      headers: { authorization: "Bearer " + token },
    });
  };
  assert.equal(
    await privyOwner(await request({}), id, async () => publicKey),
    "privy:test-app:did:privy:test",
  );
  for (const patch of [
    { aud: "another-app" },
    { iss: "untrusted" },
    { exp: ts - 1 },
    { sid: "" },
    { sub: "unrecognized" },
    { linked_accounts: [] },
  ]) {
    assert.equal(
      await privyOwner(await request(patch), id, async () => publicKey),
      null,
    );
  }
  const wrong = await generateKeyPair("ES256");
  assert.equal(
    await privyOwner(await request({}), id, async () => wrong.publicKey),
    null,
  );
  assert.equal(await privyOwner(new Request("https://example.org"), id), null);
});

test("removing the last recipient and adding it again never resets initial enrollment", async () => {
  const s = structuredClone(state);
  await update(s, {kind:"policy", policy:{...p, trusted:[]}}, now);
  await update(s, {kind:"policy", policy:{...s.policies[0], trusted:[draft.vendor]}}, now+1);
  assert.deepEqual(s.frozen, [draft.vendor]);
  assert.equal(evaluate({...draft, cents:1},s.policies[0]).status,"Blocked");
  await update(s,{kind:"policy",policy:{...s.policies[0],trusted:[draft.vendor]}},now+2);
  assert.deepEqual(s.policies[0].trusted,[]);
});
