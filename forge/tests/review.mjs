import test from "node:test";
import assert from "node:assert/strict";
import { handle } from "../test-build.cjs";
function fixture() {
  const records = new Map(),
    rights = { read: true, edit: true, admin: true };
  const context = { accountId: "owner", extension: { issue: { id: "42" } } };
  const store = {
    get: async (key) => structuredClone(records.get(key)),
    async commit(key, rev, data, claim) {
      if (
        (records.get(key)?.revision ?? 0) !== rev ||
        (claim && records.has(claim))
      )
        throw Error("conflict");
      records.set(key, structuredClone(data));
      if (claim) records.set(claim, true);
    },
  };
  const run = (action, revision, body = {}) =>
    handle(
      context,
      { action, revision, sample: true, ...body },
      async () => rights,
      store,
    );
  return { records, context, rights, run };
}
test("requires issue access, checks editor and admin roles, ignores forged actor and issue", async () => {
  const { run, rights, context } = fixture();
  rights.read = false;
  await assert.rejects(run("load"), /access/);
  rights.read = true;
  rights.edit = false;
  await assert.rejects(run("verify", 0, { example: "80" }), /Edit/);
  rights.edit = true;
  const { record } = await run("verify", 0, {
    example: "80",
    actor: "bad",
    issue: "23",
  });
  assert.equal(record.history[0].actor, "owner");
  rights.admin = false;
  await assert.rejects(
    run("approve", 1, { note: "test", admin: true }),
    /administrator/,
  );
  context.extension.issue.id = "23";
  assert.equal((await run("load")).record, null);
});
test("practice and live are isolated, stale decisions fail, extra receipts reopen", async () => {
  const { run } = fixture();
  let result = await run("verify", 0, { example: "80" });
  assert.equal(result.record.order.payment.reconciliation.status, "Underpaid");
  assert.equal((await run("load", 0, { sample: false })).record, null);
  await assert.rejects(run("approve", 1, { note: " " }), /reason/);
  assert.equal(
    (await run("reject", 1, { note: "short" })).record.decision,
    "Rejected",
  );
  await assert.rejects(run("approve", 1, { note: "ok" }), /changed/);
  result = await run("verify", 2, { example: "20" });
  assert.equal(result.record.order.payment.reconciliation.status, "Paid");
  assert.equal(result.record.decision, undefined);
  assert.equal(
    (await run("approve", 3, { note: "matched" })).record.decision,
    "Approved",
  );
  assert.equal(
    (await run("verify", 4, { example: "100" })).record.order.payment
      .reconciliation.status,
    "Possible duplicate",
  );
});
test("concurrent decisions cannot both commit", async () => {
  const { run } = fixture();
  await run("verify", 0, { example: "120" });
  const results = await Promise.allSettled(
    ["approve", "reject"].map((a) => run(a, 1, { note: "disputed" })),
  );
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
});
test("testnet path validates RPC evidence, ignores client totals and prevents cross-issue replay", async (t) => {
  const { context, run } = fixture();
  const sender = "0x" + "1".repeat(40),
    recipient = "0x" + "2".repeat(40),
    tx = "0x" + "d".repeat(64),
    blockHash = "0x" + "e".repeat(64);
  const req = {
    sample: false,
    reference: "Invoice 4",
    network: "ethereum",
    amount: "1",
    sender,
    recipient,
    tx,
    credited: 1,
    decision: "Approved",
  };
  const rpc = {
    eth_chainId: "0xaa36a7",
    eth_blockNumber: "0xc",
    eth_getTransactionByHash: {
      hash: tx,
      from: sender,
      to: recipient,
      input: "0x",
      value: "0x" + 800000000000000000n.toString(16),
      blockHash,
    },
    eth_getTransactionReceipt: null,
    eth_getBlockByNumber: {
      hash: blockHash,
      timestamp: Math.floor(Date.now() / 1000),
    },
  };
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://ethereum-sepolia-rpc.publicnode.com");
    return Response.json({ id: 1, result: rpc[JSON.parse(opts.body).method] });
  });
  await assert.rejects(run("verify", 0, req), /Waiting/);
  rpc.eth_getTransactionReceipt = {
    transactionHash: tx,
    status: "0x1",
    blockNumber: "0xa",
    blockHash,
  };
  const { record } = await run("verify", 0, req);
  assert.equal(
    record.order.payment.reconciliation.balance,
    "200000000000000000",
  );
  assert.equal(record.decision, undefined);
  await assert.rejects(run("verify", 1, req), /Duplicate/);
  context.extension.issue.id = "44";
  await assert.rejects(run("verify", 0, req), /already credited/);
});
