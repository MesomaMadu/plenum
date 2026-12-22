import type { Passport } from "./authority";
import { display, address, chains, type Network } from "./networks.ts";
export const roles = ["Buyer agent", "Owner", "Owner and second reviewer"];
export const projectName = (v: string) =>
  !!v &&
  v.length <= 60 &&
  v === v.trim() &&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v);
export type Intent = {
  sender: string;
  start: number;
  time: number;
  expires: number;
  tx?: string;
  hash?: string;
  confirmed?: number;
  block?: number;
  commitment?: string;
  automatic?: boolean;
  submitted?: string;
  watching?: string;
  jira?:{key:string;version:number;revision:number;decision:"Pending"|"Approved"|"Rejected"};
  receipts?: PaymentReceipt[];
  reconciliation?: {
    status:
      | "Underpaid"
      | "Overpaid"
      | "Wrong recipient"
      | "Possible duplicate"
      | "Paid";
    total: string;
    balance: string;
    reserved: number;
    updated: number;
    review?: { time: number; note: string };
  };
};
// Chain units remain decimal strings through JSON and PostgreSQL.
export type PaymentReceipt = {
  tx: string;
  hash: string;
  block: number;
  recipient: string;
  amount: string;
  time: number;
  duplicate?: boolean;
  reviewed?: boolean;
};
export const agents = ["buyer", "trust_check", "policy_guard"] as const;
export type Role = (typeof agents)[number];
export type Policy = {
  network: Network;
  auto: number;
  manager: number;
  limit: number;
  enabled: boolean;
  trusted: string[];
  reviewer?: string;
  version: number;
  time: number;
};
export type Draft = {
  item: string;
  vendor: string;
  project: string;
  cents: number;
};
export type Status =
  "Pending" | "Approved" | "Blocked" | "Rejected" | "Auto-approved";
export type Proof = { key: string; signature: string };
export type Entry = Draft & {
  id: number;
  time: number;
  version: number;
  tier: number;
  reason: string;
  split?: boolean;
  status: Status;
  proofs?: Proof[];
  passports?: Passport[];
  prior?: number;
  nonce?: string;
  payment?: Intent;
  anchor?: Intent;
  firstApproval?: { by: string; time: number; note: string };
  secondApproval?: { by: string; time: number; note: string };
  decision?: { time: number; note: string };
};
export type Grant = {
  id: string;
  name: string;
  project: string;
  cap: number;
  created: number;
  expires: number;
  revoked?: number;
  hash: string;
};
export type Workspace = {
  policies: Policy[];
  frozen?: string[];
  entries: Entry[];
  grants?: Grant[];
  stopped?: boolean;
  epoch?: number;
  events?: { time: number; label: string }[];
};
export function recent(
  entries: Entry[],
  vendor: string,
  now: number,
  skipId?: number,
) {
  // Count reservations and completed transfers across projects.
  return entries.reduce(
    (sum, e) =>
      e.id !== skipId &&
      e.vendor === vendor &&
      (e.status === "Approved" ||
        e.status === "Pending" ||
        e.status === "Auto-approved") &&
      Math.max(
        e.time,
        e.decision?.time ?? 0,
        e.payment?.confirmed ?? 0,
        e.payment?.time ?? 0,
        e.payment?.reconciliation?.updated ?? 0,
      ) >
        now - 86400000
        ? Math.min(
            Number.MAX_SAFE_INTEGER,
            sum + Math.max(e.cents, e.payment?.reconciliation?.reserved ?? 0),
          )
        : sum,
    0,
  );
}
export function routeFor(
  entries: Entry[],
  d: Draft,
  p: Policy,
  now: number,
  skipId?: number,
) {
  return evaluate(d, p, recent(entries, d.vendor, now, skipId));
}
export const cents = (v: string) =>
  /^\d{1,8}(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : 0;
export function evaluate(d: Draft, p: Policy, prior = 0) {
  const money = (value: number) => display(p.network, value);
  const total = d.cents + prior;
  const tier = total <= p.auto ? 0 : total <= p.manager ? 1 : 2;
  let status: Status = "Blocked",
    reason = "";
  if (!p.enabled) reason = "The buyer agent is paused.";
  else if (!p.trusted.includes(d.vendor))
    reason = d.vendor + " is outside the trusted supplier list.";
  else if (total > p.limit)
    reason = "Above the " + money(p.limit) + " spending cap.";
  else if (tier === 0) {
    status = "Auto-approved";
    reason = "Within the " + money(p.auto) + " autonomous limit.";
  } else {
    status = "Pending";
    reason =
      "Above the " +
      money(tier === 1 ? p.auto : p.manager) +
      " limit. " +
      roles[tier] +
      " approval required.";
  }
  const split = !!(
    prior &&
    p.enabled &&
    p.trusted.includes(d.vendor) &&
    d.cents <= p.limit &&
    ((d.cents <= p.auto && total > p.auto) ||
      (d.cents <= p.manager && total > p.manager) ||
      total > p.limit)
  );
  if (split)
    reason =
      "Possible split purchase. " +
      money(total) +
      " with " +
      d.vendor +
      " in 24h, including " +
      money(prior) +
      " in earlier requests. " +
      (status === "Blocked"
        ? "Over the cap."
        : roles[tier] + " review required.");
  return { tier, status, reason, split };
}
export const initial = (now: number, network: Network = "base"): Workspace => ({
  entries: [],
  events: [],
  grants: [],
  policies: [
    {
      network,
      auto: 0,
      manager: chains[network].max,
      limit: chains[network].max * 2,
      version: 1,
      enabled: true,
      time: now,
      trusted: [],
    },
  ],
});
export function payload(
  d: Draft,
  p: Policy,
  nonce: string,
  proofs: Proof[],
  prior = 0,
) {
  const result = evaluate(d, p, prior);
  return JSON.stringify([
    "plenum/3/" + p.network,
    agents[proofs.length],
    nonce,
    p.version,
    d.item,
    d.project,
    d.vendor,
    d.cents,
    p.trusted.includes(d.vendor),
    result.status,
    result.tier,
    proofs.map((x) => [x.key, x.signature]),
    ...(prior ? [prior] : []),
  ]);
}
export async function verify(
  d: Draft,
  p: Policy,
  nonce: string,
  proofs: Proof[],
  prior = 0,
) {
  if (
    proofs.length !== agents.length ||
    new Set(proofs.map((x) => x.key)).size !== agents.length
  )
    return false;
  const bytes = (s: string) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
  for (const [i, proof] of proofs.entries()) {
    if (
      btoa(atob(proof.key)) !== proof.key ||
      btoa(atob(proof.signature)) !== proof.signature ||
      bytes(proof.key).length !== 65 ||
      bytes(proof.signature).length !== 64
    )
      return false;
    const key = await crypto.subtle.importKey(
      "raw",
      bytes(proof.key),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    if (
      !(await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        bytes(proof.signature),
        new TextEncoder().encode(
          payload(d, p, nonce, proofs.slice(0, i), prior),
        ),
      ))
    )
      return false;
  }
  return true;
}
export type Command =
  | {
      kind: "create";
      draft: Draft;
      nonce: string;
      proofs: Proof[];
      version: number;
    }
  | { kind: "decide"; id: number; approve: boolean; note: string }
  | { kind: "policy"; policy: Policy }
  | { kind: "emergency"; stop: boolean }
  | { kind: "revoke"; id: string };
function safe(n: number) {
  return Number.isSafeInteger(n) && n >= 0 && n <= 9999999999;
}
export async function update(state: Workspace, c: Command, now: number, actor?: string) {
  const p = state.policies[0];
  if (c.kind === "emergency") {
    if (typeof c.stop !== "boolean" || c.stop === !!state.stopped)
      throw Error("Invalid transition");
    state.stopped = c.stop;
    if (c.stop) {
      state.epoch = (state.epoch ?? 0) + 1;
      for (const g of state.grants ?? [])
        if (!g.revoked && g.expires > now) g.revoked = now;
      for (const e of state.entries)
        if (e.status === "Pending") {
          e.status = "Blocked";
          e.decision = { time: now, note: "Cancelled by emergency stop." };
        }
    }
    (state.events ??= []).unshift({
      time: now,
      label: c.stop
        ? "Emergency stop · All permissions revoked"
        : "Agents restarted · Old permissions remain revoked",
    });
  } else if (c.kind === "revoke") {
    const g = state.grants?.find((g) => g.id === c.id);
    if (!g || g.revoked || g.expires <= now) throw Error("Inactive grant");
    g.revoked = now;
  } else if (c.kind === "create") {
    if (state.stopped || !p.enabled) throw Error("Agents are stopped");
    const { item, cents, project, vendor } = c.draft;
    if (
      !safe(cents) ||
      !cents ||
      !address(p.network, vendor) ||
      address(p.network, vendor) !== vendor ||
      !projectName(project) ||
      typeof item !== "string" ||
      !item.trim() ||
      item.length > 90
    )
      throw Error("Invalid request");
    if (
      c.version !== p.version ||
      typeof c.nonce !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        c.nonce,
      ) ||
      state.entries.some((e) => e.nonce === c.nonce)
    )
      throw Error("Stale or duplicate request");
    const prior = recent(state.entries, vendor, now);
    if (!(await verify(c.draft, p, c.nonce, c.proofs, prior)))
      throw Error("Invalid signature");
    state.entries.unshift({
      item,
      cents,
      project,
      vendor,
      prior,
      ...evaluate(c.draft, p, prior),
      version: p.version,
      time: now,
      id: (state.entries[0]?.id ?? 0) + 1,
      nonce: c.nonce,
      proofs: c.proofs.map(({ key, signature }) => ({ key, signature })),
    });
  } else if (c.kind === "policy") {
    const { auto, manager, limit, enabled, trusted } = c.policy;
    if (
      ![auto, manager, limit].every(safe) ||
      auto >= manager ||
      manager >= limit ||
      typeof enabled !== "boolean" ||
      !Array.isArray(trusted) ||
      trusted.length > 20 ||
      c.policy.network !== p.network ||
      c.policy.version !== p.version ||
      !trusted.every((v) => !!v && v === address(p.network, v))
    )
      throw Error("Invalid policy");
    const requested = [...new Set(trusted)];
    // There is no stable supplier ID in older policies. Treat every new
    // destination after initial enrollment as a potential replacement.
    const enrolled = state.policies.some(x => x.trusted.length > 0);
    const added = enrolled ? requested.filter(v => !p.trusted.includes(v)) : [];
    const removed = p.trusted.filter(v => !requested.includes(v));
    state.frozen = added;
    for (const v of removed)
      (state.events ??= []).unshift({ time: now, label: "Recipient removed · " + v });
    for (const v of added)
      (state.events ??= []).unshift({ time: now, label: "Frozen pending verification · " + v });
    if (p.reviewer !== c.policy.reviewer)
      (state.events ??= []).unshift({time: now, label: "Reviewer updated · " + (c.policy.reviewer || "None")});
    state.policies.unshift({
      network: p.network,
      auto,
      manager,
      limit,
      enabled,
      trusted: requested.filter(v => !added.includes(v)),
      reviewer: c.policy.reviewer,
      version: p.version + 1,
      time: now,
    });
  } else if (c.kind === "decide") {
    const e = state.entries.find((r) => r.id === c.id);
    if (
      !e ||
      e.status !== "Pending" ||
      typeof c.approve !== "boolean" ||
      typeof c.note !== "string" ||
      c.note.length > 300
    )
      throw Error("Invalid review");
    const current = routeFor(state.entries, e, p, now, e.id);
    if (
      c.approve &&
      (state.stopped || current.status === "Blocked" || current.tier > e.tier)
    )
      throw Error("Re-submit under the new policy");
    // A reviewer cannot approve a record whose original authorization changed.
    if (c.approve) {
      const original = state.policies.find(
        (policy) => policy.version === e.version,
      );
      if (
        !original ||
        evaluate(e, original, e.prior).status !== "Pending" ||
        evaluate(e, original, e.prior).tier !== e.tier
      )
        throw Error("Inconsistent review");
      if (e.tier === 2 && !c.note.trim()) throw Error("Approval note required");
      {
        if (
          !e.nonce ||
          !e.proofs ||
          !(await verify(e, original, e.nonce, e.proofs, e.prior))
        )
          throw Error("Unverified record");
      }
    }
    if (c.approve && e.tier === 2) {
      if (!actor || !p.reviewer || actor === p.reviewer || e.firstApproval || e.version !== p.version)
        throw Error("Independent approval required");
      e.firstApproval = { by: actor, note: c.note, time: now };
      (state.events ??= []).unshift({time: now, label: "#" + e.id + " · Owner approved · Awaiting second reviewer"});
      return state;
    }
    e.status = c.approve ? "Approved" : "Rejected";
    e.decision = { time: now, note: c.note };
  } else throw Error("Invalid operation");
  return state;
}
