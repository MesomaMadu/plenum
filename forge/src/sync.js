import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { reconcile } from "./settlement.js";
import { networks, address, validTx } from "./networks.js";

export function authenticate(req, secret, now = Date.now()) {
  const body = req?.body;
  if (
    !secret ||
    secret.length < 32 ||
    req.method !== "POST" ||
    typeof body !== "string" ||
    body.length > 32000
  )
    throw Error();
  const signature = Object.entries(req.headers || {}).find(
    ([key]) => key.toLowerCase() === "x-plenum-signature",
  )?.[1]?.[0];
  if (
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(
      Buffer.from(signature, "hex"),
      createHmac("sha256", secret).update(body).digest(),
    )
  )
    throw Error();
  const data = JSON.parse(body);
  if (
    !Number.isSafeInteger(data.at) ||
    Math.abs(now - data.at) > 60000 ||
    !/^[a-f0-9]{64}$/.test(data.link) ||
    !Number.isSafeInteger(data.version) ||
    data.version < 1
  )
    throw Error();
  return data;
}

// The web app signs only persisted, chain-verified evidence. No client totals,
// descriptions, identity tokens or approval instructions cross this boundary.
export async function sync(data, store, create) {
  const {
    link,
    version,
    network: n,
    id,
    cents,
    vendor,
    sender,
    receipts,
  } = data;
  if (
    !networks.includes(n) ||
    !Number.isSafeInteger(id) ||
    !Number.isSafeInteger(cents) ||
    cents <= 0 ||
    !sender ||
    sender === vendor ||
    address(n, sender) !== sender ||
    !vendor ||
    address(n, vendor) !== vendor ||
    !Array.isArray(receipts) ||
    !receipts.length ||
    receipts.length !== version ||
    receipts.length > 24 ||
    new Set(receipts.map((r) => r.tx)).size !== receipts.length ||
    receipts.some(
      (r) =>
        !validTx(n, r.tx) ||
        !r.recipient ||
        address(n, r.recipient) !== r.recipient ||
        !/^\d{1,78}$/.test(r.amount) ||
        BigInt(r.amount) <= 0n ||
        !Number.isSafeInteger(r.time),
    )
  )
    throw Error();
  const payment = { sender };
  const order = { id, item: "Plenum request #" + id, cents, vendor, payment };
  const status = reconcile(n, order, payment, receipts, Date.now());
  const ref = "link-" + link;
  const claims = receipts
    .filter((r) => r.recipient === vendor)
    .map(
      (r) =>
        "tx-0x" +
        createHash("sha256")
          .update(n + ":" + r.tx)
          .digest("hex"),
    );
  let mapping = await store.get(ref);
  if (!mapping) {
    if (status === "Paid") throw Error();
    if ((await Promise.all(claims.map((k) => store.get(k)))).some(Boolean))
      throw Error();
    // Reserve before creating anything in Jira. A lost response must never cause duplicate tickets.
    await store.commit(ref, 0, { revision: 1, pending: true });
    const issue = await create(id);
    if (!/^\d+$/.test(issue.id) || !/^\w+-\d+$/.test(issue.key)) throw Error();
    mapping = { revision: 2, id: issue.id, key: issue.key };
    await store.commit(ref, 1, mapping);
  }
  if (mapping.pending) throw Error();
  const key = "issue-" + mapping.id;
  let current = await store.get(key);
  if (current && (current.link !== link || current.version > version))
    throw Error();
  if (!current || current.version < version) {
    const revision = current?.revision || 0;
    const history = [
      ...(current?.history || []),
      {
        actor: "Plenum",
        event: status,
        note: "Synced verified evidence",
        time: Date.now(),
      },
    ];
    const record = {
      network: n,
      order,
      revision: revision + 1,
      history,
      link,
      version,
    };
    const previous = current?.order.payment.receipts || [];
    if (previous.some((r, i) => receipts[i]?.tx !== r.tx)) throw Error();
    const existing = await Promise.all(claims.map((k) => store.get(k)));
    if (existing.some((v) => v && v.issue !== key)) throw Error();
    await store.commit(
      key,
      revision,
      record,
      claims.filter((_, i) => !existing[i]),
    );
    current = record;
  }
  return {
    key: mapping.key,
    version,
    decision: current.decision || "Pending",
    revision: current.revision,
  };
}
