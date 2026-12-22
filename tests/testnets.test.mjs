import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { base58 } from "@scure/base";
import { createRequire } from "node:module";
import { recoverTransactionAddress, parseTransaction, getAddress } from "viem";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const result = await build({
  stdin: {
    contents: `
export * from "./lib/settlement";
export * from "./lib/networks";
export * from "./lib/wallet";
export * from "./lib/issuer-store";
export * from "./lib/policy";
export * from "./lib/authority";
`,
    resolveDir: process.cwd(),
  },
  format: "cjs",
  platform: "node",
  bundle: true,
  packages: "external",
  write: false,
});
const appModule = { exports: {} };
new Function("module", "exports", "require", result.outputFiles[0].text)(
  appModule,
  appModule.exports,
  createRequire(import.meta.url),
);
const {
  verifyReceipt,
  chains,
  networks,
  units,
  display,
  rawAmount,
  transferData,
  usdc,
  evmTransfer,
  solMessage,
  agentWallet,
  initial,
  verify,
  agents,
  payload,
  openIssuer,
  sealIssuer,
  head,
  settle,
  recent,
  attest,
  update,
  readIssuer,
  newIssuer,
} = appModule.exports;
const tx = "0x" + "f".repeat(64),
  from = "0x" + "1".repeat(40),
  to = "0x" + "2".repeat(40);
const solFrom = base58.encode(new Uint8Array(32).fill(1)),
  solTo = base58.encode(new Uint8Array(32).fill(2));
const solSig = base58.encode(new Uint8Array(64).fill(5));
const now = Date.now(),
  block = "0x" + "c".repeat(64);
const e = {
  id: 1,
  vendor: to,
  cents: 125,
  version: 1,
  status: "Auto-approved",
};
const it = {
  sender: from,
  start: 8,
  time: now,
  expires: now + 900000,
  automatic: true,
};
const topic = (a) => "0x" + a.slice(2).padStart(64, "0");
function provider(t, answers) {
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const { method, id, params } = JSON.parse(opts.body);
    if (!(method in answers)) throw Error("Unexpected request " + method);
    return Response.json({
      jsonrpc: "2.0",
      id,
      result:
        typeof answers[method] === "function"
          ? answers[method](params)
          : answers[method],
    });
  });
}
function fixture(n) {
  return {
    eth_chainId: chains[n].id,
    eth_blockNumber: "0xc",
    eth_getBlockByNumber: {
      timestamp: "0x" + Math.floor(now / 1000).toString(16),
      hash: block,
    },
    eth_getTransactionByHash: {
      from,
      to: n === "base" ? usdc : to,
      value: n === "base" ? "0x0" : "0x" + rawAmount(n, e.cents).toString(16),
      input: n === "base" ? transferData(to, e.cents) : "0x",
      hash: tx,
      blockHash: block,
    },
    eth_getTransactionReceipt: {
      status: "0x1",
      blockNumber: "0xa",
      blockHash: block,
      transactionHash: tx,
      logs: [
        {
          address: usdc,
          topics: [
            "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
            topic(from),
            topic(to),
          ],
          data: "0x1312d0",
        },
      ],
    },
  };
}
test("new accounts start empty and every network rejects mainnet identities", async (t) => {
  const answers = {
    eth_chainId: "0x1",
    eth_blockNumber: "0x100",
    getGenesisHash: "mainnet",
    getSlot: 100,
  };
  provider(t, answers);
  for (const n of networks) {
    const w = initial(now, n);
    assert.equal(w.entries.length, 0);
    assert.deepEqual(w.policies[0].trusted, []);
    assert.equal(w.policies[0].auto, 0);
    await assert.rejects(head(n), /confirm the test network/);
  }
});
test("asset precision is exact and transaction calls match chain units", () => {
  assert.equal(units("base", "1.23"), 123);
  assert.equal(units("base", "1.231"), 0);
  assert.equal(units("ethereum", "0.000001"), 1);
  assert.equal(rawAmount("ethereum", 1), 1000000000000n);
  assert.equal(rawAmount("solana", 1), 1000n);
  assert.equal(display("solana", 1), "0.000001 SOL");
  assert.equal(
    evmTransfer("base", e, it).data,
    "0xa9059cbb" + to.slice(2).padStart(64, "0") + "1312d0".padStart(64, "0"),
  );
  assert.equal(evmTransfer("ethereum", e, it).value, 125000000000000n);
  for (const value of ["-1", "1e3", "NaN", "0.0000001", "100000000000"])
    assert.equal(units("solana", value), 0);
});
for (const n of ["base", "ethereum"]) {
  test(
    n +
      " validates exact sender, asset, amount, finality, event and inclusion window",
    async (t) => {
      const f = fixture(n);
      provider(t, f);
      assert.equal(await verifyReceipt(n, e, it, tx), 10);
      for (const different of [
        { ...e, vendor: from },
        { ...e, cents: e.cents + 1 },
      ])
        await assert.rejects(verifyReceipt(n, different, it, tx));
      for (const intent of [
        { ...it, sender: to },
        { ...it, start: 10 },
        { ...it, expires: now - 90000 },
      ])
        await assert.rejects(verifyReceipt(n, e, intent, tx));
      if (n === "base") {
        f.eth_getTransactionReceipt.logs[0].removed = true;
        await assert.rejects(verifyReceipt(n, e, it, tx));
      }
      f.eth_getTransactionReceipt.status = "0x0";
      await assert.rejects(verifyReceipt(n, e, it, tx), /failed/);
      f.eth_getTransactionReceipt = null;
      await assert.rejects(verifyReceipt(n, e, it, tx), /Waiting/);
    },
  );
  test(
    n + " accepts only the expected zero-value approval fingerprint",
    async (t) => {
      const f = fixture(n),
        commitment = "0x" + "b".repeat(64);
      provider(t, f);
      Object.assign(f.eth_getTransactionByHash, {
        to: from,
        value: "0x0",
        input: commitment,
      });
      assert.equal(await verifyReceipt(n, e, { ...it, commitment }, tx), 10);
      await assert.rejects(verifyReceipt(n, e, { ...it, commitment: tx }, tx));
      f.eth_getTransactionByHash.value = "0x1";
      await assert.rejects(verifyReceipt(n, e, { ...it, commitment }, tx));
    },
  );
}
test("Solana uses a direct finalized transfer or a single memo", async (t) => {
  const transfer = {
    programId: "11111111111111111111111111111111",
    parsed: {
      type: "transfer",
      info: { source: solFrom, destination: solTo, lamports: 125000 },
    },
  };
  const memo = {
    programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    parsed: tx,
  };
  const message = {
    accountKeys: [{ pubkey: solFrom, signer: true }],
    instructions: [transfer],
  };
  const receipt = {
    meta: { err: null },
    slot: 10,
    blockTime: Math.floor(now / 1000),
    transaction: { signatures: [solSig], message },
  };
  provider(t, {
    getGenesisHash: chains.solana.id,
    getSlot: 15,
    getTransaction: ([, opts]) =>
      opts.commitment === "finalized" ? receipt : null,
  });
  const d = { ...e, vendor: solTo },
    intent = { ...it, sender: solFrom };
  assert.equal(await verifyReceipt("solana", d, intent, solSig), 10);
  await assert.rejects(verifyReceipt("solana", e, intent, solSig));
  message.instructions = [transfer, memo];
  await assert.rejects(verifyReceipt("solana", d, intent, solSig));
  message.instructions = [memo];
  assert.equal(
    await verifyReceipt("solana", d, { ...intent, commitment: tx }, solSig),
    10,
  );
  receipt.meta.err = "failed";
  await assert.rejects(
    verifyReceipt("solana", d, { ...intent, commitment: tx }, solSig),
  );
});
test("canonical Solana wire message uses one signer and the precise transfer amount", () => {
  const bytes = solMessage(solFrom, { ...e, vendor: solTo }, it, solTo);
  assert.deepEqual([...bytes.slice(0, 4)], [1, 0, 1, 3]);
  assert.equal(bytes.length, 150);
  assert.equal(
    new DataView(bytes.buffer).getBigUint64(bytes.length - 8, true),
    125000n,
  );
  assert.equal(
    new TextDecoder().decode(
      solMessage(solFrom, e, { ...it, commitment: tx }, solTo).slice(-66),
    ),
    tx,
  );
});
test("issuer encryption binds the workspace and rejects ciphertext changes", async () => {
  process.env.PLENUM_ISSUER_KEY = "b".repeat(64);
  const sealed = await sealIssuer("alpha");
  assert.ok(!sealed.includes("signing"));
  assert.ok((await openIssuer("alpha", sealed)).privateKey);
  await assert.rejects(openIssuer("beta", sealed));
  const s = JSON.parse(sealed);
  s.secret = s.secret.slice(3);
  await assert.rejects(openIssuer("alpha", JSON.stringify(s)));
});
test("browser signing workers produce a verifiable chain and passports and cannot reuse a challenge across networks", async (t) => {
  const s = initial(now);
  const p = s.policies[0];
  Object.assign(p, { trusted: [to], auto: 200 });
  const d = { vendor: to, cents: 125, item: "Tea", project: "Community" };
  const nonce = crypto.randomUUID(),
    proofs = [];
  const contexts = await Promise.all(
    agents.map(async (role) => {
      let result;
      const self = {
        postMessage(v) {
          result = v;
        },
      };
      vm.runInNewContext(readFileSync("public/signer.js", "utf8"), {
        crypto,
        btoa,
        atob,
        TextEncoder,
        self,
      });
      await self.onmessage({ data: { role } });
      return {
        key: result,
        send: async (data) => {
          await self.onmessage({ data });
          return result;
        },
      };
    }),
  );
  const roster = contexts.map((c) => c.key);
  for (const c of contexts) {
    const signature = await c.send({
      roster,
      proofs,
      policy: p,
      text: payload(d, p, nonce, proofs),
    });
    proofs.push({ signature, key: c.key });
  }
  assert.ok(await verify(d, p, nonce, proofs));
  assert.equal(
    await verify(d, { ...p, network: "ethereum" }, nonce, proofs),
    false,
  );
  await update(s, { kind: "create", draft: d, version: 1, proofs, nonce }, now);
  const issuer = await readIssuer(await newIssuer());
  await attest(s.entries[0], issuer, 0);
  const request = {
    kind: "reserve",
    id: 1,
    sender: from,
    mode: "payment",
    automatic: true,
  };
  provider(t, fixture("base"));
  await settle(s, request, issuer.publicKey, now);
  await assert.rejects(
    settle(s, request, issuer.publicKey, now),
    /open transaction/,
  );
  assert.equal(s.entries[0].payment.confirmed, undefined);
  await settle(
    s,
    { kind: "submitted", id: 1, mode: "payment", tx },
    issuer.publicKey,
    now,
  );
  assert.equal(s.entries[0].payment.confirmed, undefined);
  await assert.rejects(
    settle(
      s,
      { kind: "cancel", mode: "payment", id: 1 },
      issuer.publicKey,
      now,
    ),
  );
});
test("separate Ethereum agent signs a real test-chain transaction locally, with replay, expiry and budget controls", async (t) => {
  let raw;
  const f = {
    eth_chainId: chains.ethereum.id,
    eth_estimateGas: "0x5208",
    eth_getTransactionCount: "0x0",
    eth_gasPrice: "0x1",
    eth_sendRawTransaction: ([data]) => {
      raw = data;
      return tx;
    },
  };
  provider(t, f);
  const rules = {
    ...initial(now, "ethereum").policies[0],
    trusted: [to],
    auto: 400,
  };
  const a = await agentWallet("ethereum", 250, rules, 0);
  const intent = { ...it, sender: a.sender };
  await assert.rejects(a.send({ ...e, vendor: from }, intent));
  await assert.rejects(a.send({ ...e, cents: 260 }, intent));
  await assert.rejects(a.send(e, { ...intent, expires: 1 }));
  assert.equal(await a.send(e, intent), tx);
  assert.equal(
    await recoverTransactionAddress({ serializedTransaction: raw }),
    getAddress(a.sender),
  );
  assert.equal(parseTransaction(raw).chainId, 11155111);
  assert.equal(parseTransaction(raw).value, 125000000000000n);
  await assert.rejects(a.send(e, intent));
  assert.equal(a.remaining(), 125);
  a.stop();
  await assert.rejects(a.send({ ...e, id: 2 }, intent));
});
test("Solana agent signs locally for devnet and stops at its budget", async (t) => {
  let wire;
  provider(t, {
    getGenesisHash: chains.solana.id,
    getLatestBlockhash: { value: { blockhash: solFrom } },
    sendTransaction: ([bytes]) => {
      wire = Buffer.from(bytes, "base64");
      return base58.encode(wire.subarray(1, 65));
    },
  });
  const rules = {
    ...initial(now, "solana").policies[0],
    trusted: [solTo],
    auto: 200,
  };
  const agent = await agentWallet("solana", 125, rules, 0);
  await agent.send({ ...e, vendor: solTo }, { ...it, sender: agent.sender });
  const key = await crypto.subtle.importKey(
    "raw",
    base58.decode(agent.sender),
    "Ed25519",
    false,
    ["verify"],
  );
  assert.ok(
    await crypto.subtle.verify(
      "Ed25519",
      key,
      wire.subarray(1, 65),
      wire.subarray(65),
    ),
  );
  assert.equal(agent.remaining(), 0);
  await assert.rejects(
    agent.send({ ...e, vendor: solTo, id: 2 }, { ...it, sender: agent.sender }),
  );
});
test("unapproved, stopped and unsigned records never authorize funds", async () => {
  const s = initial(now);
  const request = {
    kind: "reserve",
    id: e.id,
    mode: "payment",
    sender: from,
    automatic: false,
  };
  for (const status of [
    "Pending",
    "Blocked",
    "Rejected",
    "Auto-approved",
    "Approved",
  ]) {
    s.entries = [{ ...e, status }];
    await assert.rejects(settle(s, request, "issuer", now));
    assert.equal(s.entries[0].payment, undefined);
  }
  s.stopped = true;
  await assert.rejects(settle(s, request, "issuer", now));
});
test("a pending receipt cannot mark a request paid, and confirming a matched transfer is idempotent", async (t) => {
  const f = fixture("ethereum");
  provider(t, f);
  const state = initial(now, "ethereum");
  state.entries = [{ ...e, payment: { ...it, submitted: tx } }];
  const command = { kind: "confirm", mode: "payment", id: 1, tx };
  const r = f.eth_getTransactionReceipt;
  f.eth_getTransactionReceipt = null;
  await assert.rejects(settle(state, command, "issuer", now), /Waiting/);
  assert.equal(state.entries[0].payment.hash, undefined);
  f.eth_getTransactionReceipt = r;
  await settle(state, command, "issuer", now);
  assert.equal(state.entries[0].payment.tx, tx);
  assert.match(state.entries[0].payment.hash, /^0x[a-f0-9]{64}$/);
  await assert.rejects(
    settle(state, command, "issuer", now),
    /Already confirmed/,
  );
});

function basePayment(t) {
  const f = fixture("base");
  provider(t, f);
  const s = initial(now, "base");
  const payment = { ...it };
  const order = { ...e, time: now, cents: 10000, payment };
  s.entries = [order];
  const check = (cents, digit = "f", recipient = to) => {
    const id = "0x" + digit.repeat(64);
    Object.assign(f.eth_getTransactionByHash, {
      hash: id,
      input: transferData(recipient, cents),
    });
    f.eth_getTransactionReceipt.transactionHash = id;
    const log = f.eth_getTransactionReceipt.logs[0];
    log.topics[2] = topic(recipient);
    log.data = "0x" + rawAmount("base", cents).toString(16);
    return settle(
      s,
      { kind: "confirm", mode: "payment", id: 1, tx: id },
      "issuer",
      now,
    );
  };
  return { s, order, payment, f, check };
}
test("reconciliation applies two partial payments once and keeps the original approval", async (t) => {
  const { s, order, payment, check } = basePayment(t);
  await check(8000);
  assert.equal(payment.reconciliation.status, "Underpaid");
  assert.equal(payment.reconciliation.balance, "20000000");
  assert.equal(payment.confirmed, undefined);
  await assert.rejects(check(8000), /already|duplicate/i);
  await assert.rejects(
    settle(
      s,
      { kind: "cancel", id: 1, mode: "payment" },
      "issuer",
      now + 999999,
    ),
    /transaction|receipt/i,
  );
  await check(2000, "a");
  assert.equal(payment.confirmed, now);
  assert.equal(payment.receipts.length, 2);
  assert.equal(order.cents, 10000);
  assert.equal(s.events.length, 2);
});
test("overpayments create a refund review and increase actual spending", async (t) => {
  const { s, payment, check } = basePayment(t);
  await check(12000);
  assert.equal(payment.reconciliation.status, "Overpaid");
  assert.equal(payment.reconciliation.balance, "-20000000");
  assert.equal(payment.confirmed, undefined);
  assert.equal(recent(s.entries, to, now), 12000);
});
test("a second transfer after full payment is flagged and both IDs retained", async (t) => {
  const { payment, check } = basePayment(t);
  await check(10000);
  await check(10000, "b");
  assert.equal(payment.reconciliation.status, "Possible duplicate");
  assert.equal(payment.receipts.length, 2);
  assert.equal(payment.reconciliation.total, "200000000");
});
test("wrong recipient alerts the owner without crediting the request", async (t) => {
  const { payment, check, s } = basePayment(t);
  await check(10000, "d", "0x" + "3".repeat(40));
  assert.equal(payment.reconciliation.status, "Wrong recipient");
  assert.equal(payment.reconciliation.total, "0");
  assert.equal(payment.confirmed, undefined);
  await check(10000);
  assert.equal(payment.reconciliation.status, "Wrong recipient");
  assert.equal(payment.reconciliation.total, "100000000");
  await settle(
    s,
    { kind: "reviewPayment", mode: "payment", id: 1, note: "Contacted sender" },
    "issuer",
    now,
  );
  assert.equal(payment.reconciliation.status, "Paid");
  assert.equal(payment.receipts[0].reviewed, true);
});
test("a forged USDC amount, wrong sender or expired inclusion never creates a credit", async (t) => {
  const { payment, f, check } = basePayment(t);
  f.eth_getTransactionReceipt.logs[0].removed = true;
  await assert.rejects(check(8000), /match/);
  f.eth_getTransactionReceipt.logs[0].removed = false;
  f.eth_getTransactionByHash.from = to;
  await assert.rejects(check(8000), /match/);
  f.eth_getTransactionByHash.from = from;
  f.eth_getBlockByNumber.timestamp = "0x1";
  await assert.rejects(check(8000), /window/);
  assert.equal(payment.receipts, undefined);
});
test("a partial receipt cannot be reused against another request", async (t) => {
  const { s, order, check } = basePayment(t);
  await check(3000);
  s.entries.push({ ...order, id: 2, payment: { ...it } });
  await assert.rejects(
    settle(s, { kind: "confirm", mode: "payment", id: 2, tx }, "issuer", now),
    /Duplicate receipt/,
  );
  assert.equal(s.entries[1].payment.confirmed, undefined);
});
test("one extra wei remains visible without rounding", async (t) => {
  const f = fixture("ethereum");
  provider(t, f);
  f.eth_getTransactionByHash.value =
    "0x" + (rawAmount("ethereum", e.cents) + 1n).toString(16);
  const s = initial(now, "ethereum");
  s.entries = [{ ...e, payment: { ...it } }];
  await settle(
    s,
    { kind: "confirm", mode: "payment", id: 1, tx },
    "issuer",
    now,
  );
  assert.equal(s.entries[0].payment.reconciliation.balance, "-1");
});
test("Solana finalized partial payments use lamports, invalid amounts fail closed", async (t) => {
  const info = { source: solFrom, destination: solTo, lamports: 1 };
  const instruction = {
    programId: "11111111111111111111111111111111",
    parsed: { type: "transfer", info },
  };
  provider(t, {
    getGenesisHash: chains.solana.id,
    getSlot: 12,
    getTransaction: {
      meta: { err: null },
      slot: 10,
      blockTime: Math.floor(now / 1000),
      transaction: {
        signatures: [solSig],
        message: {
          accountKeys: [{ pubkey: solFrom, signer: true }],
          instructions: [instruction],
        },
      },
    },
  });
  const s = initial(now, "solana");
  s.entries = [{ ...e, vendor: solTo, payment: { ...it, sender: solFrom } }];
  const command = { kind: "confirm", mode: "payment", id: 1, tx: solSig };
  info.lamports = Number.MAX_SAFE_INTEGER + 1;
  await assert.rejects(settle(s, command, "issuer", now), /match/);
  info.lamports = 124999;
  await settle(s, command, "issuer", now);
  assert.equal(s.entries[0].payment.reconciliation.balance, "1");
});

test("Base smart wallet credits exactly one successful EntryPoint operation from the approved sender", async (t) => {
  const { s, payment, f } = basePayment(t);
  const entry = "0x0000000071727de22e5e9d8baf0edac6f37da032";
  Object.assign(f.eth_getTransactionByHash, {
    from: to,
    to: entry,
    input: "0x1234",
  });
  const logs = f.eth_getTransactionReceipt.logs;
  const op = {
    address: entry,
    topics: [
      "0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f",
      tx,
      topic(from),
      topic(to),
    ],
    data: "0x" + "0".repeat(127) + "1" + "0".repeat(128),
  };
  const run = () =>
    settle(s, { kind: "confirm", id: 1, mode: "payment", tx }, "issuer", now);
  await assert.rejects(run());
  logs[0].data = "0x" + rawAmount("base", 10000).toString(16).padStart(64, "0");
  logs.push(op, op);
  await assert.rejects(run());
  logs.pop();
  op.topics[2] = topic(to);
  await assert.rejects(run());
  op.topics[2] = topic(from);
  logs.unshift(logs[0]);
  await assert.rejects(run());
  logs.shift();
  await run();
  assert.equal(payment.reconciliation.status, "Paid");
});
