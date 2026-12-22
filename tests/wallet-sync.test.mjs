import { build } from "esbuild";
import { createRequire } from "node:module";
import { createHmac } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";

const built = await build({
  stdin: {
    contents:
      'export * from "./lib/jira";export {getBalance} from "./app/wallet-panel";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  packages: "external",
  jsx: "automatic",
  format: "cjs",
  write: false,
});
const mod = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(
  mod,
  mod.exports,
  createRequire(import.meta.url),
);
const { getBalance, destination, exchange } = mod.exports;
test("balance reads testnet units without rounding and rejects RPC errors", async (t) => {
  const sender = "0x" + "1".repeat(40);
  const results = ["0x5f5e100", "0x1", { value: 10 }, null];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.redirect, "error");
    const body = JSON.parse(opts.body);
    if (body.method === "eth_call")
      assert.equal(body.params[0].data.slice(-40), sender.slice(2));
    return Response.json({ id: 1, result: results.shift() });
  });
  assert.equal(await getBalance("base", sender), "100 USDC");
  assert.equal(
    await getBalance("ethereum", sender),
    "0.000000000000000001 ETH",
  );
  assert.equal(await getBalance("solana", "demo"), "0.00000001 SOL");
  await assert.rejects(getBalance("base", sender));
});
test("Jira is opt-in for a specific identity, excludes secrets and rejects stale decisions", async (t) => {
  const owner = "privy:test:did:privy:alice";
  const config = {
    url: "https://demo.hello.atlassian-dev.net/x",
    secret: "b".repeat(40),
  };
  process.env.PLENUM_JIRA_PRIVY_DID = "did:privy:alice";
  process.env.PLENUM_JIRA_URL = config.url;
  process.env.PLENUM_SYNC_SECRET = config.secret;
  assert.equal(destination(owner + "2", "test"), undefined);
  assert.deepEqual(destination(owner, "test"), config);
  process.env.PLENUM_JIRA_URL = "https://example.com";
  assert.equal(destination(owner, "test"), undefined);
  const e = {
    id: 1,
    item: "private note",
    time: 33,
    cents: 100,
    vendor: "vendor",
    payment: {
      sender: "from",
      receipts: [{ tx: "transfer", amount: "1", time: 50 }],
      reconciliation: { status: "Underpaid", review: { note: "private note" } },
    },
  };
  let version = 1;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, config.url);
    assert.ok(
      !opts.body.includes("private note") && !opts.body.includes(owner),
    );
    assert.equal(
      opts.headers["x-plenum-signature"],
      createHmac("sha256", config.secret).update(opts.body).digest("hex"),
    );
    return Response.json({
      key: "PAY-12",
      version,
      decision: "Rejected",
      revision: 2,
    });
  });
  assert.equal((await exchange(config, owner, "base", e)).decision, "Rejected");
  version = 2;
  await assert.rejects(exchange(config, owner, "base", e));
});

test("Privy provisions both chains and routes only the linked smart account into a Base payment", async () => {
  const account = "0x" + "1".repeat(40),
    smart = "0x" + "2".repeat(40);
  const key = Symbol.for("plenum.test.privy");
  const ctx = (globalThis[key] = { account, smart, chain: 84532 });
  try {
    const result = await build({
      entryPoints: ["app/privy-wallets.tsx"],
      bundle: true,
      platform: "node",
      format: "cjs",
      packages: "external",
      write: false,
      jsx: "automatic",
      plugins: [
        {
          name: "simulated-wallets",
          setup(b) {
            b.onResolve(
              {
                filter:
                  /^(@privy-io\/react-auth.*|\.\/dashboard|@solana\/kit)$/,
              },
              ({ path }) => ({ path, namespace: "fixture" }),
            );
            b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
              contents: `
 const x=globalThis[Symbol.for("plenum.test.privy")];
 const wallet={type:"wallet",connectorType:"embedded",chainType:"ethereum",address:x.account};
 export const PrivyProvider=({config,children})=>{x.config=config;return children};
 export const SmartWalletsProvider=({children})=>children;
 export const usePrivy=()=>({ready:true,authenticated:true,user:{id:"test",linkedAccounts:[wallet],smartWallet:{address:x.smart}}});
 export const useSmartWallets=()=>({client:{account:{address:x.smart}},getClientForChain:async({id})=>{x.requested=id;return {account:{address:x.returned??x.smart},getChainId:async()=>x.chain,sendTransaction:async(a,b)=>{x.sent=[a,b];return "tx"}}}});
 export const useWallets=()=>({wallets:[wallet],ready:true});
 export const useCreateWallet=()=>({}),useSetWalletRecovery=()=>({}),useSignAndSendTransaction=()=>({});
 export const createSolanaRpc=()=>({}),createSolanaRpcSubscriptions=()=>({});
 export default function Dashboard({wallets}){x.wallets=wallets;return null}
 `,
            }));
          },
        },
      ],
    });
    const app = { exports: {} };
    new Function("module", "exports", "require", result.outputFiles[0].text)(
      app,
      app.exports,
      createRequire(import.meta.url),
    );
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    renderToStaticMarkup(
      createElement(app.exports.default, {
        workspace: true,
        config: { appId: "fixture" },
      }),
    );
    assert.equal(
      ctx.config.embeddedWallets.ethereum.createOnLogin,
      "all-users",
    );
    assert.equal(ctx.config.embeddedWallets.solana.createOnLogin, "all-users");
    const wallets = ctx.wallets.accounts;
    assert.equal(wallets.ethereum.sender, account);
    assert.equal(wallets.base.sender, smart);
    const send = () =>
      wallets.base.send({ vendor: account, cents: 100 }, { sender: smart });
    assert.equal(await send(), "tx");
    assert.equal(ctx.sent[0].calls.length, 1);
    assert.equal(ctx.sent[0].calls[0].data.slice(-6), "0f4240");
    assert.ok(ctx.sent[1].uiOptions.showWalletUIs);
    assert.equal(ctx.requested, 84532);
    ctx.sent = undefined;
    ctx.returned = account;
    await assert.rejects(send());
    assert.equal(ctx.sent, undefined);
    ctx.returned = smart;
    ctx.chain = 1;
    await assert.rejects(send());
  } finally {
    delete globalThis[key];
  }
});
