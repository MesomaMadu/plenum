import { invoke, router, view } from "@forge/bridge";
import {
  networks,
  chains,
  displayRaw,
  display,
  explorer,
} from "../src/networks.js";
const main = document.querySelector("main"),
  notice = document.querySelector("#notice"),
  toggle = document.querySelector("#toggle");
const el = (tag, content, parent = main, cls = "") => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = content;
  parent.append(node);
  return node;
};
let state,
  busy = false;
async function call(
  action = "load",
  args = {},
  sample = state?.sample ?? false,
) {
  if (busy) return;
  busy = true;
  notice.textContent = action === "verify" ? "Checking receipt…" : "Loading…";
  document.body.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    const next = await invoke("review", {
      ...args,
      action,
      sample,
      revision: state?.record?.revision ?? 0,
    });
    if (next.error) {
      notice.textContent = next.error;
      return;
    }
    state = next;
    notice.textContent = "";
    render();
  } catch {
    notice.textContent =
      "Unable to load this review. Refresh to check the latest decision.";
  } finally {
    busy = false;
    document.body
      .querySelectorAll("button")
      .forEach((b) => (b.disabled = false));
  }
}
toggle.onclick = () => call("load", {}, !state?.sample);
document.querySelector("#refresh").onclick = () => call();
function input(form, label, name, tag = "input", wide = false) {
  const box = el("label", label, form, wide ? "wide" : "");
  const control = el(tag, "", box);
  control.name = name;
  control.required = true;
  return control;
}
function receiptForm(sample, record) {
  const form = el("form", "");
  if (sample) {
    const select = input(
      form,
      "Practice transfer · 100 USDC expected",
      "example",
      "select",
    );
    for (const v of ["80", "20", "100", "120", "wrong"])
      select.add(
        new Option(v === "wrong" ? "Wrong recipient" : v + " USDC", v),
      );
  } else {
    if (!record) {
      const detail = el("details", "", form, "wide");
      el("summary", "Import from Plenum Activity", detail);
      el(
        "p",
        "Only selected request fields and a transaction ID are submitted. Confirm them against the invoice.",
        detail,
      );
      const file = el("input", "", detail);
      file.type = "file";
      file.accept = ".json";
      const select = el("select", "", detail);
      select.hidden = true;
      select.ariaLabel = "Choose exported receipt";
      const reference = input(
        form,
        "Invoice or request reference",
        "reference",
      );
      reference.maxLength = 80;
      const network = input(form, "Test network", "network", "select");
      for (const n of networks) network.add(new Option(chains[n].label, n));
      const amount = input(form, "Expected amount", "amount");
      amount.inputMode = "decimal";
      const sender = input(form, "Sending wallet", "sender", "input", true);
      const recipient = input(
        form,
        "Expected recipient",
        "recipient",
        "input",
        true,
      );
      file.onchange = async () => {
        select.hidden = true;
        select.replaceChildren(new Option("Select a request and receipt", ""));
        try {
          const f = file.files[0];
          if (!f || f.size > 6000000) throw Error();
          const data = JSON.parse(await f.text());
          if (!networks.includes(data.network)) throw Error();
          const rows = [];
          for (const e of data.entries) {
            if (!e.payment || !Number.isSafeInteger(e.cents)) continue;
            const ids = new Set(
              [
                ...(e.payment.receipts || []).map((r) => r.tx),
                e.payment.tx,
                e.payment.submitted,
                e.payment.watching,
              ].filter(Boolean),
            );
            for (const id of ids) {
              select.add(
                new Option(
                  "#" + e.id + " · " + e.item + " · " + String(id).slice(-8),
                  String(rows.length),
                ),
              );
              rows.push([e, id]);
            }
          }
          if (!rows.length) throw Error();
          select.hidden = false;
          select.onchange = () => {
            if (!select.value) return;
            const [e, id] = rows[Number(select.value)];
            reference.value = ("#" + e.id + " " + e.item).slice(0, 80);
            network.value = data.network;
            amount.value = e.cents / chains[data.network].scale;
            sender.value = e.payment.sender;
            recipient.value = e.vendor;
            form.elements.tx.value = id;
          };
          notice.textContent = "";
        } catch {
          notice.textContent =
            "Choose a Plenum Activity JSON export with at least one payment ID.";
        }
      };
    }
    input(form, "Transaction ID", "tx", "input", true);
    el(
      "p",
      "Direct testnet transfers from the past 24 hours. Verify the invoice details first. New evidence reopens a decision.",
      form,
    );
  }
  el(
    "button",
    record ? "Check additional receipt" : "Check receipt",
    form,
    "primary",
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    call("verify", Object.fromEntries(new FormData(form)));
  };
}
function render() {
  const { sample, record: r, rights } = state;
  main.replaceChildren();
  toggle.textContent = sample ? "Back to testnet" : "Practice";
  if (sample)
    el(
      "strong",
      "Practice only · Simulated receipts and decisions",
      main,
      "warn",
    );
  if (!r) {
    el(
      "p",
      sample
        ? "Try 80 USDC and then 20 USDC."
        : "Compare an invoice with a blockchain transfer. The first check locks the invoice details to this issue.",
    );
    if (rights.edit) receiptForm(sample, r);
    else el("p", "An issue editor must submit the first receipt.");
    return;
  }
  const e = r.order,
    p = e.payment,
    rec = p.reconciliation,
    n = r.network,
    b = BigInt(rec.balance);
  const raw = (x) => displayRaw(n, String(x));
  el("h3", e.item + " · " + chains[n].label);
  el(
    "strong",
    rec.status + " · " + (r.decision || "Awaiting review"),
    main,
    rec.status === "Paid" ? "ok" : "warn",
  );
  const stats = el("div", "", main, "stats");
  for (const [k, v] of [
    ["Expected", display(n, e.cents)],
    ["Credited", raw(rec.total)],
    [b < 0n ? "Excess" : "Outstanding", raw(b < 0n ? -b : b)],
  ]) {
    const item = el("div", k, stats);
    el("strong", v, item);
  }
  el(
    "p",
    {
      "Wrong recipient": "Wrong destination excluded. Contact the sender.",
      "Possible duplicate":
        "Another transfer arrived after settlement. Review both IDs.",
      Underpaid: "Check pending transfers before requesting the balance.",
      Overpaid:
        "Review the excess with the recipient before arranging a refund.",
      Paid: "Verified total matches the expected amount.",
    }[rec.status],
  );
  const details = el("details", "");
  el("summary", "Receipt evidence (" + p.receipts.length + ")", details);
  el("p", "Sender · " + p.sender, details);
  el("p", "Expected recipient · " + e.vendor, details);
  for (const item of p.receipts) {
    el(
      "p",
      raw(item.amount) +
        " → " +
        item.recipient +
        (item.recipient !== e.vendor ? " · Excluded" : "") +
        (item.block ? " · Block/slot " + item.block : ""),
      details,
    );
    if (sample) el("small", item.tx, details);
    else
      el("button", item.tx, details, "tx").onclick = () =>
        router.open(explorer(n, item.tx));
  }
  if (!r.decision) {
    const section = el("section", "");
    el("h3", "Review the reconciliation", section);
    if (rights.admin) {
      const form = el("form", "", section);
      const note = input(form, "Decision reason", "note", "textarea", true);
      note.maxLength = 300;
      el("button", "Approve review", form, "primary").value = "approve";
      el("button", "Reject review", form, "reject").value = "reject";
      form.onsubmit = (event) => {
        event.preventDefault();
        call(event.submitter.value, { note: note.value });
      };
    } else
      el(
        "p",
        "A project administrator must approve or reject this review.",
        section,
      );
  }
  if (r.link) el("p","Evidence verified by Plenum. Add receipts there to reopen this review.");
  else if (rights.edit) receiptForm(sample, r);
  const log = el("section", "");
  el("h3", "Review history", log);
  const list = el("ol", "", log);
  for (const h of [...r.history].reverse()) {
    const row = el("li", h.event + " · " + h.note, list);
    el("br", "", row);
    el("small", new Date(h.time).toLocaleString() + " · " + h.actor, row);
  }
}
view.theme.enable().catch(() => {});
call();
