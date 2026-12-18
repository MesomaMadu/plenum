import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { avatarInitials, visibleAccounts } from "../lib/profile.ts";
import { createHash } from "node:crypto";
import sharp from "sharp";

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents:
      'export {GET,POST} from "./app/api/profile/route";export {profileInput} from "./lib/profile-store"',
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [
    {
      name: "test-identity",
      setup(b) {
        b.onResolve(
          { filter: /chatgpt-auth$|^@\/lib\/privy$/ },
          ({ path }) => ({ path, namespace: "test" }),
        );
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents: `
      export const publicConfig=()=>({appId:'test-app'});
      export const privyOwner=req=>req.headers.get("test-subject");
      export const getChatGPTUser=()=>null;
    `,
        }));
      },
    },
  ],
});
const { GET, POST, profileInput } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);
const origin = "https://plenum.example";
const data = {
  username: "val_test",
  biography: "Building Plenum.",
  photo: null,
};
const base = {
  "test-subject": "member-a",
  "content-type": "application/json",
  "x-plenum": "workspace",
  origin,
};
function call(headers, body) {
  const init =
    body === undefined
      ? { headers }
      : { method: "POST", headers, body: JSON.stringify(body) };
  return (body === undefined ? GET : POST)(
    new Request(origin + "/api/profile", init),
  );
}

test("profile routes require authentication, same-origin writes and an exact body", async () => {
  assert.equal((await call({})).status, 401);
  assert.equal((await call({}, data)).status, 401);
  assert.equal(
    (await call({ ...base, origin: "https://another.example" }, data)).status,
    403,
  );
  for (const diff of [
    { username: "ab" },
    { username: "bad name" },
    { owner: "someone-else" },
    { accounts: [] },
    { biography: "x".repeat(201) },
    { photo: "https://remote.invalid/image" },
    { photo: "data:image/jpeg;base64,/9j/AA==" },
  ]) {
    assert.equal((await call(base, { ...data, ...diff })).status, 400);
  }
  assert.equal(
    (await call(base, { ...data, photo: "x".repeat(110000) })).status,
    413,
  );
});

test("profile photo accepts square JPEG thumbnails and rejects oversized frames and other image types", async () => {
  const image = sharp({
    create: { width: 256, height: 256, channels: 3, background: "white" },
  });
  const jpeg = async (side) =>
    "data:image/jpeg;base64," +
    (await image.clone().resize(side, side).jpeg().toBuffer()).toString(
      "base64",
    );
  const accepts = (photo) => profileInput.safeParse({ ...data, photo }).success;
  assert.ok(accepts(await jpeg(256)));
  assert.ok(!accepts(await jpeg(512)));
  assert.ok(
    !accepts(
      "data:image/jpeg;base64," +
        (await image.png().toBuffer()).toString("base64"),
    ),
  );
  assert.ok(!accepts("data:image/svg+xml,<svg/>"));
});

test("linked accounts show only provider details and shorten wallet addresses", () => {
  assert.deepEqual(
    visibleAccounts([
      {
        type: "google_oauth",
        email: "example@example.com",
        subject: "private",
      },
      { type: "authorization_key", name: "hidden" },
      { type: "wallet", address: "0x123456789abcdef0000" },
    ]),
    [
      { provider: "Google", detail: "example@example.com" },
      { provider: "Wallet", detail: "0x1234…0000" },
    ],
  );
});

test("server assigns owner, normalizes usernames, returns conflicts and keeps credentials private", async (t) => {
  const env = {
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    PLENUM_PROFILE_TOKEN: "e".repeat(64),
  };
  const old = Object.fromEntries(
    Object.keys(env).map((k) => [k, process.env[k]]),
  );
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(old))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  const rows = new Map();
  const hash = (s) => createHash("sha256").update(s).digest("hex");
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const owner = opts.headers["x-plenum-owner"];
    assert.equal(new URL(url).origin, env.SUPABASE_URL);
    assert.equal(opts.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY);
    assert.equal(opts.headers["x-plenum-access"], env.PLENUM_PROFILE_TOKEN);
    assert.ok(!("Authorization" in opts.headers));
    if (opts.method === "POST") {
      const { owner: key, ...profile } = JSON.parse(opts.body);
      assert.equal(key, owner);
      if (
        [...rows.entries()].some(
          ([id, p]) => id !== key && p.username === profile.username,
        )
      )
        return Response.json(
          { code: "23505", details: "not public" },
          { status: 409 },
        );
      rows.set(owner, profile);
    } else assert.equal(new URL(url).searchParams.get("owner"), "eq." + owner);
    return Response.json(rows.has(owner) ? [rows.get(owner)] : []);
  });
  const other = { ...base, "test-subject": "member-b" };
  const res = await call(
    { ...base, "x-plenum-owner": hash("member-b") },
    { ...data, username: "VAL_Test" },
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await res.json(), { profile: data });
  assert.deepEqual(rows.get(hash("member-a")), data);
  assert.deepEqual(await (await call(base)).json(), { profile: data });
  assert.equal((await (await call(other)).json()).profile.username, "");
  const conflict = await call(other, data);
  assert.equal(conflict.status, 409);
  assert.doesNotMatch(await conflict.text(), /not public/);
  delete process.env.PLENUM_PROFILE_TOKEN;
  assert.equal((await call(base)).status, 503);
});

test("avatar derives initials from account email rather than a profile placeholder", () => {
  assert.equal(avatarInitials(undefined, [{ provider: "Google", detail: "maryexample14@example.com" }]), "MA");
  assert.equal(avatarInitials("", [{ provider: "Email", detail: "jo.smith@example.com" }]), "JS");
  assert.equal(avatarInitials("custom_handle", [{ provider: "Email", detail: "example@example.com" }]), "CU");
  assert.equal(avatarInitials("", [{ provider: "Wallet", detail: "0x1234…1234" }]), "?");
  assert.equal(avatarInitials("", undefined), "?");
});
