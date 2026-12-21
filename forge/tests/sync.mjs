import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { authenticate, sync, handle } from "../test-build.cjs";
const secret = "a".repeat(40),
  now = Date.now(),
  vendor = "0x" + "2".repeat(40);
const receipt = (digit, amount) => ({
  recipient: vendor,
  tx: "0x" + digit.repeat(64),
  time: now,
  amount,
});
const data = {
  link: "a".repeat(64),
  id: 55,
  version: 1,
  at: now,
  network: "base",
  sender: "0x" + "1".repeat(40),
  vendor,
  cents: 10000,
  receipts: [receipt("f", "80000000")],
};
test("only signed, recent POSTs reach Jira", () => {
  const body = JSON.stringify(data),
    req = {
      method: "POST",
      body,
      headers: {
        "X-Plenum-Signature": [
          createHmac("sha256", secret).update(body).digest("hex"),
        ],
      },
    };
  assert.deepEqual(authenticate(req, secret, now), data);
  assert.throws(() => authenticate({ ...req, body: body + " " }, secret, now));
  assert.throws(() => authenticate(req, secret, now + 61000));
  assert.throws(() => authenticate(req, ""));
});
test("one ticket, independent totals, administrator decision and reopened evidence", async () => {
  const rows = new Map();
  let created = 0;
  const store = {
    get: async (k) => structuredClone(rows.get(k)),
    async commit(k, rev, v, claims = []) {
      for (const item of claims) {
        assert.ok(!rows.has(item));
        rows.set(item, { issue: k });
      }
      assert.equal(rows.get(k)?.revision ?? 0, rev);
      rows.set(k, structuredClone(v));
    },
  };
  const create = async () => {
    created++;
    return { id: "41", key: "PAY-1" };
  };
  const run = (d = data) => sync(d, store, create);
  assert.equal((await run()).decision, "Pending");
  assert.equal(
    rows.get("issue-41").order.payment.reconciliation.balance,
    "20000000",
  );
  const act = (action) =>
    handle(
      { accountId: "reviewer", extension: { issue: { id: "41" } } },
      { revision: 1, action, note: "Investigated" },
      async () => ({ read: true, edit: true, admin: true }),
      store,
    );
  await assert.rejects(act("verify"), /in Plenum/);
  await act("reject");
  assert.equal((await run()).decision, "Rejected");
  assert.equal(
    (
      await run({
        ...data,
        version: 2,
        receipts: [...data.receipts, receipt("e", "20000000")],
      })
    ).decision,
    "Pending",
  );
  assert.equal(
    rows.get("issue-41").order.payment.reconciliation.status,
    "Paid",
  );
  await assert.rejects(run());
  await assert.rejects(run({ ...data, link: "b".repeat(64) }));
  assert.equal(created, 1);
});
