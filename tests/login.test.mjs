import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// Render the routes using the real server config and page components. No login
// is performed.
const source = `
  import {renderToStaticMarkup} from "react-dom/server";
  import Home from "./app/page";
  import SignInPage from "./app/sign-in/page";
  import {ProfileEditor} from "./app/profile";
  export {consult,workspaceFetch} from "./lib/client";
  export function memberProfile() {
    const profile = {
      saved:{username:"test_member", biography:"Testing the profile",photo:null},
      accounts:[{provider:"Google",detail:"member@example.com"}]
    };
    return renderToStaticMarkup(<ProfileEditor name="Privy member" profile={profile} busy={false} />);
  }
  export async function render() {
    return {
      home:renderToStaticMarkup(<Home/>),
      signin:renderToStaticMarkup(await SignInPage()),
    };
  }
`;
const { outputFiles } = await build({
  stdin: { contents: source, resolveDir: process.cwd(), loader: "tsx" },
  platform: "node",
  bundle: true,
  write: false,
  format: "cjs",
  jsx: "automatic",
  external: ["next/image", "react", "react-dom", "@privy-io/js-sdk-core"],
});
import { createRequire } from "node:module";
const mod = { exports: {} };
const load = createRequire(import.meta.url);
// Next exposes Image as a named CJS default. The standalone esbuild harness
// applies one more default interop layer than Next's webpack pipeline.
const loadForRender = (id) =>
  id === "next/image" ? load(id).default : load(id);
new Function("module", "exports", "require", outputFiles[0].text)(
  mod,
  mod.exports,
  loadForRender,
);

test("the App ID alone exposes Privy from home and Google sign-in without a guest route", async (t) => {
  const original = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  t.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    else process.env.NEXT_PUBLIC_PRIVY_APP_ID = original;
  });
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "offline-test-id";
  const { home, signin } = await mod.exports.render();
  assert.match(home, /href="\/sign-in">Sign in with Privy/);
  assert.doesNotMatch(home + signin, /\/demo|simulation|guest workspace/i);
  assert.match(signin, /<h1>Sign in with Privy<\/h1>/);
  assert.match(signin, /Continue with Google/);
  assert.match(signin, /Continue with email/);
  assert.doesNotMatch(
    signin,
    /disabled=""|Continue with ChatGPT|waiting for a Privy App ID/,
  );
  delete process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  const fallback = await mod.exports.render();
  assert.match(fallback.signin, /waiting for a Privy App ID/);
  assert.doesNotMatch(fallback.home, /Sign in with Privy/);
});

test("a private profile shows the saved fields and linked Google account above sign-out", () => {
  const html = mod.exports.memberProfile();
  assert.match(
    html,
    /Update photo.*Username.*test_member.*Biography.*Testing the profile.*Linked accounts.*Google.*member@example.com.*Sign out.*Save changes/s,
  );
  assert.doesNotMatch(html, /Guest session|Sign in with Privy|>Wallet</);
});

test("workspace writes leave time for verification after token retrieval", async (t) => {
  const timeout = t.mock.method(AbortSignal, "timeout");
  const send = t.mock.method(globalThis, "fetch", async () =>
    Response.json({}),
  );
  const session = {
    async token() {
      assert.equal(timeout.mock.callCount(), 0);
      return "offline-test";
    },
  };
  await mod.exports.workspaceFetch(session, { method: "POST" });
  assert.equal(timeout.mock.calls[0].arguments[0], 115_000);
  assert.equal(
    send.mock.calls[0].arguments[1].signal,
    timeout.mock.calls[0].result,
  );
  const signal = new AbortController().signal;
  await mod.exports.workspaceFetch(undefined, { method: "POST", signal });
  assert.equal(send.mock.calls[1].arguments[1].signal, signal);
});

test("policy lookup uses the selected workspace without a model key", async () => {
  const rules = {
    network: "solana",
    auto: 0,
    manager: 50000,
    limit: 100000,
    enabled: true,
    trusted: [],
  };
  const answer = await mod.exports.consult(
    rules,
    "What are the spending limits?",
  );
  assert.match(answer, /0.1 SOL/);
  assert.match(answer, /none/);
});

test("managed preview provides the direct Privy email form with no Google redirect", async (t) => {
  const original = { ...process.env };
  t.after(() => {
    for (const key of ["NEXT_PUBLIC_PRIVY_APP_ID", "PLENUM_LOOPBACK_PREVIEW"]) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "offline-test-id";
  process.env.PLENUM_LOOPBACK_PREVIEW = "1";
  const { home, signin } = await mod.exports.render();
  assert.match(signin, /type="email"/);
  assert.match(signin, /Send sign-in code/);
  assert.doesNotMatch(
    signin,
    /Continue with Google|Back to sign-in options|disabled=""/,
  );
  assert.doesNotMatch(home + signin, /sign in without a wallet/i);
});
