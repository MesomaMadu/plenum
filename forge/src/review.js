import { address, units, validTx, rawAmount, networks } from "./networks.js";
import {
  recordTransfer,
  reconcile,
  PaymentError,
  Unavailable,
} from "./settlement.js";
export class ReviewError extends Error {}
function requireThat(ok, message) {
  if (!ok) throw new ReviewError(message);
}
function field(s, max) {
  return typeof s === "string" && s.length <= max ? s.trim() : "";
}
export async function handle(context, request, permissions, store) {
  const issue = String(context?.extension?.issue?.id ?? "");
  const actor = context?.accountId;
  requireThat(
    actor && /^\d+$/.test(issue),
    "Open this panel from a Jira issue.",
  );
  const rights = await permissions(issue);
  requireThat(rights.read, "Issue access required.");
  const sample = request?.sample === true;
  const key = (sample ? "practice-" : "issue-") + issue;
  const current = await store.get(key);
  const view = (record) => ({ issue, rights, record: record || null, sample });
  if (request?.action === "load") return view(current);
  const revision = current?.revision ?? 0;
  requireThat(
    request?.revision === revision,
    "This review changed. Refresh first.",
  );
  const now = Date.now();
  let data = current ? structuredClone(current) : { revision: 0, history: [] },
    claim;
  const action = request.action;
  requireThat(
    data.history.length < 120,
    "Review history full. Open a new Jira issue.",
  );
  if (action === "approve" || action === "reject") {
    requireThat(rights.admin, "A Jira project administrator must decide.");
    requireThat(current && !current.decision, "No open review. Refresh first.");
    const note = field(request.note, 300);
    requireThat(note, "Enter a reason of up to 300 characters.");
    data.decision = action === "approve" ? "Approved" : "Rejected";
    data.history.push({ actor, time: now, event: data.decision, note });
  } else {
    requireThat(
      !current?.link,
      "Add evidence in Plenum for this linked review.",
    );
    requireThat(rights.edit, "Edit issue permission required.");
    requireThat(action === "verify", "Unknown action.");
    if (!current) {
      const n = sample ? "base" : request.network;
      requireThat(networks.includes(n), "Select a test network.");
      const sender = sample
        ? "Example sender"
        : address(n, field(request.sender, 60));
      const vendor = sample
        ? "Example supplier"
        : address(n, field(request.recipient, 60));
      const cents = sample ? 10000 : units(n, field(request.amount, 24));
      requireThat(
        sender && vendor && sender !== vendor && cents > 0,
        "Check the amount, sender and recipient.",
      );
      const reference = sample ? "Cloud credits" : field(request.reference, 80);
      requireThat(reference, "Enter a request reference.");
      data.network = n;
      data.order = {
        id: 1,
        item: reference,
        cents,
        vendor,
        payment: { sender, start: 0, time: now - 86400000, expires: now },
      };
    }
    const e = data.order,
      p = e.payment,
      n = data.network;
    requireThat((p.receipts?.length ?? 0) < 24, "Receipt limit reached.");
    if (sample) {
      const example = request.example;
      requireThat(
        ["80", "20", "120", "100", "wrong"].includes(example),
        "Choose a practice transfer.",
      );
      const receipts = p.receipts ?? [];
      const amount = rawAmount(
        n,
        example === "wrong" ? 10000 : Number(example) * 100,
      );
      receipts.push({
        tx: "Example " + (receipts.length + 1),
        recipient: example === "wrong" ? "Different supplier" : e.vendor,
        amount: String(amount),
        time: now,
        duplicate:
          BigInt(p.reconciliation?.total ?? 0) >= rawAmount(n, e.cents),
      });
      reconcile(n, e, p, receipts, now);
    } else {
      const tx = field(request.tx, 90);
      requireThat(validTx(n, tx), "Invalid transaction ID for this network.");
      // Jira is a retrospective review of recent evidence, not a payment authorization.
      p.time = now - 86400000;
      p.expires = now;
      try {
        await recordTransfer({ entries: [e] }, n, e, p, tx, now);
      } catch (err) {
        throw new ReviewError(
          err instanceof PaymentError || err instanceof Unavailable
            ? err.message
            : "Could not verify the transfer. Refresh and retry.",
        );
      }
      const receipt = p.receipts.at(-1);
      if (receipt.recipient === e.vendor) {
        claim = "tx-" + receipt.hash;
        requireThat(
          !(await store.get(claim)),
          "This receipt is already credited on this Jira installation.",
        );
      }
    }
    delete data.decision;
    data.history.push({
      actor,
      time: now,
      event: p.reconciliation.status,
      note: p.receipts.at(-1).tx,
    });
  }
  data.revision = revision + 1;
  try {
    await store.commit(key, revision, data, claim);
  } catch {
    throw new ReviewError(
      "Could not save. Refresh to check for a competing decision or duplicate receipt.",
    );
  }
  return view(data);
}
