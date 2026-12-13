import assert from "node:assert/strict";
import test from "node:test";

import { build } from "esbuild";
import { agents, payload } from "../lib/policy.ts";

// Exercise actual route handlers with an isolated REST adapter and test identities.
async function routes(t) {
  const rows = new Map();
  const result = await build({
    stdin: {
      contents: `
 export {GET,POST} from "./app/api/workspace/route";
 export {POST as permissions} from "./app/api/permissions/route";`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    plugins: [
      {
        name: "test-bindings",
        setup(b) {
          b.onResolve({ filter: /^@\/lib\/privy$/ }, ({ path }) => ({
            path,
            namespace: "test",
          }));
          b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents: `export const publicConfig=()=>({appId:'test'});export const privyOwner=req=>req.headers.has("test-unavailable")?undefined:req.headers.get("test-subject");`,
          }));
        },
      },
    ],
  });
  const api = await import(
    "data:text/javascript;base64," +
      Buffer.from(result.outputFiles[0].contents).toString("base64")
  );
  Object.assign(process.env, {
    PLENUM_ISSUER_KEY: "e".repeat(64),
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    PLENUM_PROFILE_TOKEN: "a".repeat(64),
  });
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const query = new URL(url).searchParams;
    const owner = opts.headers["x-plenum-owner"];
    const row =
      rows.get(owner) ||
      [...rows.values()].find((r) => "app:" + r.integration === owner);
    if (opts.method === "POST") {
      const created = {
        ...JSON.parse(opts.body),
        integration: crypto.randomUUID(),
        lock_id: crypto.randomUUID(),
        challenge: null,
        revision: 0,
      };
      rows.set(owner, created);
      return Response.json([created]);
    }
    if (!row) return Response.json([]);
    if (opts.method === "PATCH") {
      if (
        query.get("lock_id") !== "eq." + row.lock_id ||
        query.get("revision") !== "eq." + row.revision
      )
        return Response.json([]);
      Object.assign(row, JSON.parse(opts.body));
    }
    return Response.json([row]);
  });
  return { rows, api };
}
const draft = {
  item: "Copper",
  vendor: "0x" + "a".repeat(40),
  project: "Harbor Point",
  cents: 894000,
};
test("signed-in workflow issues scoped keys, accepts a real signature chain and isolates and revokes permissions", async (t) => {
  const { api, rows } = await routes(t);
  const app = "https://example.org";
  const headers = {
    "x-plenum-network": "base",
    "Content-Type": "application/json",
    "X-Plenum": "workspace",
    Origin: app,
    "test-subject": "alpha",
  };
  const get = (h = headers) =>
    api.GET(new Request(app + "/api/workspace", { headers: h }));
  const write = (revision, command) =>
    api.POST(
      new Request(app + "/api/workspace", {
        method: "POST",
        headers,
        body: JSON.stringify({ command, revision }),
      }),
    );
  const preview = (token, body) =>
    api.permissions(
      new Request(app + "/api/permissions", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    );
  assert.equal((await get({})).status, 401);
  const unavailable = await get({ "test-unavailable": "yes" });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).code, "verification_unavailable");
  assert.equal(rows.size, 0);
  const first = await (await get()).json();
  assert.ok(first.issuer);
  const policy = first.data.policies[0];
  const keys = await Promise.all(
    agents.map(() =>
      crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
        "sign",
        "verify",
      ]),
    ),
  );
  const roster = await Promise.all(
    keys.map(async (pair) =>
      Buffer.from(
        await crypto.subtle.exportKey("raw", pair.publicKey),
      ).toString("base64"),
    ),
  );
  assert.equal(first.data.entries.length, 0);
  assert.deepEqual(policy.trusted, []);
  Object.assign(policy, {
    trusted: [draft.vendor],
    auto: 100000,
    manager: 1000000,
    limit: 5000000,
  });
  assert.equal((await write(0, { kind: "policy", policy })).status, 200);
  policy.version = 2;
  const { nonce } = await (
    await write(1, { kind: "prepare", draft, version: 2, roster })
  ).json();
  assert.ok(nonce);
  const proofs = [];
  for (const [i, key] of keys.entries()) {
    const input = new TextEncoder().encode(
      payload(draft, policy, nonce, proofs),
    );
    const signature = Buffer.from(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        key.privateKey,
        input,
      ),
    ).toString("base64");
    proofs.push({ key: roster[i], signature });
  }
  const request = { kind: "create", version: 2, draft, nonce, proofs };
  const created = await (await write(1, request)).json();
  const entry = created.data.entries[0];
  assert.equal(entry.status, "Pending");
  assert.equal(entry.passports.length, 3);
  assert.equal((await write(2, request)).status, 409);
  const grant = await (
    await write(2, {
      kind: "grant",
      project: draft.project,
      name: "ERP",
      cap: 900000,
    })
  ).json();
  assert.ok(grant.token);
  assert.equal(grant.data.grants[0].hash, undefined);
  const snapshot = await (await get()).json();
  assert.ok(!JSON.stringify(snapshot).includes(grant.token));
  assert.ok(!JSON.stringify(snapshot).includes("signing"));
  const other = await (
    await get({ ...headers, "test-subject": "beta" })
  ).json();
  assert.notEqual(other.issuer, first.issuer);
  assert.equal(other.revision, 0);
  const valid = { action: "preview", draft: { ...draft, cents: 120000 } };
  const check = { action: "verify", passport: entry.passports[0] };
  assert.equal(
    (await (await preview(grant.token, valid)).json()).reviewer,
    "Owner with a reason",
  );
  assert.equal((await (await preview(grant.token, check)).json()).valid, true);
  assert.equal(
    (
      await preview(grant.token, {
        ...valid,
        draft: { ...draft, project: "Summit Tower" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await preview(grant.token, {
        ...valid,
        draft: { ...draft, cents: 900001 },
      })
    ).status,
    403,
  );
  assert.equal(
    (await preview(grant.token, { action: "approve", draft })).status,
    400,
  );
  assert.equal((await preview(grant.token + "bad", valid)).status, 403);
  assert.equal(
    (await write(3, { kind: "decide", id: entry.id, note: "", approve: true }))
      .status,
    200,
  );
  assert.equal((await write(4, { kind: "emergency", stop: true })).status, 200);
  assert.equal((await preview(grant.token, valid)).status, 403);
  assert.equal(
    (await write(5, { kind: "emergency", stop: false })).status,
    200,
  );
  assert.equal((await preview(grant.token, valid)).status, 403);
});
