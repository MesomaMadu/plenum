import { units, display, address, type Network } from "./networks";
import {
  type Draft,
  type Policy,
  type Proof,
  type Entry,
  recent,
  evaluate,
  agents,
  payload,
  verify,
} from "./policy";
export type Provider = { router: string; key: string; model: string };
declare global {
  interface Window {
    plenumRun: (
      q: string,
      read: (name: string, request: string) => unknown,
      config?: Provider,
    ) => Promise<string>;
  }
}
export async function consult(
  p: Policy,
  q: string,
  config?: Provider,
  draft?: Draft,
  entries: Entry[] = [],
) {
  const read = (name: string, question: string) => {
    const vendor =
      draft?.vendor ||
      question
        .split(/\s+/)
        .map((v) => address(p.network, v))
        .find(Boolean);
    const money = (v: number) => display(p.network, v);
    const allowed = !!vendor && p.trusted.includes(vendor);
    const supplier = vendor
      ? vendor + (allowed ? " is trusted." : " is not trusted.")
      : "Only listed suppliers are eligible.";
    if (name === "check_supplier") return { supplier, trusted: p.trusted };
    const amount =
      draft?.cents ||
      units(
        p.network,
        (
          question
            .replace(vendor || "", "")
            .match(
              /(?:^|\s|\$)([0-9][0-9,]*(?:\.\d{1,6})?)(?:\s|$|[?])/i,
            )?.[1] || ""
        ).replaceAll(",", ""),
      );
    const limits =
      "Over 24 hours per supplier, the buyer can spend up to " +
      money(p.auto) +
      " autonomously. The owner reviews up to " +
      money(p.manager) +
      ", with a written reason required up to " +
      money(p.limit) +
      ". Anything higher is blocked.";
    const decision = evaluate(
      draft || {
        item: "Preview",
        project: "",
        vendor: vendor || "",
        cents: amount,
      },
      p,
      vendor ? recent(entries, vendor, Date.now()) : 0,
    );
    let answer = "";
    if (!p.enabled)
      answer = "The buyer agent is paused. All requests are blocked.";
    else if (!amount)
      answer =
        (vendor ? supplier + " " : "") +
        limits +
        " Trusted suppliers: " +
        (p.trusted.join(", ") || "none") +
        ".";
    else if (!vendor)
      answer = "Choose a trusted supplier first. Others are blocked. " + limits;
    else
      answer =
        supplier +
        " " +
        money(amount) +
        " would be " +
        (decision.status === "Pending"
          ? "held for review"
          : decision.status.toLowerCase()) +
        ". " +
        decision.reason;
    return { answer, network: p.network, readOnly: true };
  };
  if (!config)
    return (
      read("preview_policy", q).answer ||
      "Check a spending limit or recipient address."
    );
  if (!config.key.trim() || !window.plenumRun)
    throw Error("The assistant is still loading.");
  return window.plenumRun(q, read, config);
}
function exchange(w: Worker, msg: unknown): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Agent timed out")), 8000);
    w.onmessage = (e) => {
      clearTimeout(timer);
      if (e.data.error) reject(Error(e.data.error));
      else resolve(e.data);
    };
    w.onerror = () => {
      clearTimeout(timer);
      reject(Error("Agent could not start."));
    };
    w.postMessage(msg);
  });
}
export type Session = {
  token: () => Promise<string>;
  logout: () => Promise<void>;
  accounts: () => Promise<import("./profile").Account[]>;
};
export async function workspaceFetch(
  session?: Session,
  options: RequestInit = {},
  path:
    | "/api/review"
    | "/api/jira"
    | "/api/profile"
    | "/api/workspace"
    | "/api/network" = "/api/workspace",
  network?: Network,
) {
  const headers = new Headers(options.headers);
  if (network) headers.set("x-plenum-network", network);
  if (session)
    headers.set("Authorization", "Bearer " + (await session.token()));
  // After refresh, allow 60 seconds for JWKS plus storage and receipt checks.
  const signal =
    options.signal ??
    AbortSignal.timeout(options.method === "POST" ? 115_000 : 100_000);
  return fetch(path, {
    ...options,
    signal,
    headers,
    cache: "no-store",
    redirect: "error",
  });
}
export async function runAgents(
  d: Draft,
  p: Policy,
  revision: number,
  prior: number,
  session: Session,
) {
  const workers = agents.map(() => new Worker("/signer.js"));
  try {
    const roster = await Promise.all(
      workers.map((w, i) => exchange(w, { role: agents[i] })),
    );
    let nonce: string;
    {
      const prepared = await workspaceFetch(
        session,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Plenum": "workspace",
          },
          body: JSON.stringify({
            revision,
            command: { kind: "prepare", roster, draft: d, version: p.version },
          }),
        },
        "/api/workspace",
        p.network,
      );
      const result = (await prepared.json()) as {
        nonce?: string;
        prior?: number;
        error?: string;
      };
      if (!prepared.ok || !result.nonce)
        throw Error(result.error || "Request preparation failed.");
      if (result.prior !== prior)
        throw Error(
          "Supplier activity changed. Reload and review the new total.",
        );
      nonce = result.nonce;
    }
    const proofs: Proof[] = [];
    for (const [i, w] of workers.entries()) {
      const signature = await exchange(w, {
        roster,
        proofs,
        policy: p,
        text: payload(d, p, nonce, proofs, prior),
      });
      proofs.push({ key: roster[i], signature });
    }
    if (!(await verify(d, p, nonce, proofs, prior)))
      throw Error("Agent signatures could not be verified.");
    return { nonce, proofs };
  } finally {
    workers.forEach((w) => w.terminate());
  }
}
