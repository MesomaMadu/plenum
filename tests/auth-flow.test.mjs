import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { generateKeyPair, SignJWT, exportJWK, errors } from "jose";
import { privyOwner } from "../lib/privy.ts";
import { finishLogin, requestEmailCode, signInError } from "../lib/sign-in.ts";

async function fixture() {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const id = "local-verification-test";
  const token = await new SignJWT({
    sid: "example-session",
    sub: "did:privy:example",
    iss: "privy.io",
    aud: id,
  })
    .setProtectedHeader({ alg: "ES256", typ: "JWT", kid: "local-test-key" })
    .setIssuedAt()
    .setExpirationTime("2m")
    .sign(privateKey);
  return {
    id,
    req: new Request("https://local.example/api/workspace", {
      headers: { authorization: "Bearer " + token },
    }),
    key: {
      ...(await exportJWK(publicKey)),
      kid: "local-test-key",
      alg: "ES256",
      use: "sig",
    },
  };
}

test("Privy key verification allows 60 seconds and caches a slow response", async (t) => {
  const { id, req, key } = await fixture();
  const timeout = t.mock.method(AbortSignal, "timeout");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(
      String(url),
      "https://api.privy.io/v1/apps/" + id + "/jwks.json",
    );
    calls++;
    await wait(5300, undefined, { signal: opts.signal });
    return Response.json({ keys: [key] });
  });
  assert.equal(await privyOwner(req, id), "privy:" + id + ":did:privy:example");
  assert.equal(await privyOwner(req, id), "privy:" + id + ":did:privy:example");
  assert.equal(calls, 1);
  assert.deepEqual(
    timeout.mock.calls.map((call) => call.arguments[0]),
    [60_000],
  );
});

test("unavailable public keys and unrecognized credentials both deny access with distinct outcomes", async () => {
  const { id, req } = await fixture();
  for (const error of [
    new errors.JWKSTimeout(),
    new TypeError("connection unavailable"),
  ])
    assert.equal(
      await privyOwner(req, id, async () => {
        throw error;
      }),
      undefined,
    );
  assert.equal(
    await privyOwner(req, id, async () => {
      throw new errors.JWKSNoMatchingKey();
    }),
    null,
  );
});

test("Google and email use the intended Privy flow and require a session before navigating", async () => {
  const calls = [];
  const sdk = {
    auth: {
      oauth: {
        loginWithCode: async (...args) => calls.push(["oauth", ...args]),
      },
      email: {
        loginWithCode: async (...args) => calls.push(["email", ...args]),
      },
    },
    getAccessToken: async () => "offline-session",
  };
  const email = {
    method: "email",
    email: "test@example.org",
    code: "test-code",
  };
  await finishLogin(sdk, {
    method: "google",
    code: "test-code",
    state: "test-state",
  });
  await finishLogin(sdk, email);
  assert.deepEqual(calls, [
    ["oauth", "test-code", "test-state", "google"],
    ["email", email.email, email.code],
  ]);
  sdk.getAccessToken = async () => null;
  await assert.rejects(finishLogin(sdk, email), { code: "missing_session" });
});

test("sign-in failures are actionable and never echo raw provider errors", () => {
  const sample = { message: "untrusted provider data" };
  for (const [step, extra, pattern] of [
    ["callback", { code: "pkce_state_code_mismatch" }, /in this tab/],
    ["callback", { code: "storage_error" }, /site data/],
    ["google", { name: "TimeoutError" }, /too long/],
    ["google", { code: "invalid_origin" }, /site address/],
    ["send", { status: 429 }, /Wait/],
    ["verify", { status: 400 }, /expired/],
    ["callback", { status: 503 }, /connection/],
    ["callback", {}, /use email/],
  ]) {
    const message = signInError(step, { ...sample, ...extra });
    assert.match(message, pattern);
    assert.ok(!message.includes(sample.message));
  }
});

test("email sign-in advances only when Privy confirms the send", async () => {
  const address = "member@example.org";
  for (const success of [true, false]) {
    const sdk = {
      auth: {
        email: {
          async sendCode(email) {
            assert.equal(email, address);
            return { success };
          },
        },
      },
    };
    if (success) await requestEmailCode(sdk, address);
    else
      await assert.rejects(
        requestEmailCode(sdk, address),
        /Code request failed/,
      );
  }
});
