"use client";
import { ReviewQueue } from "./review-queue";
import { WalletPanel, type WalletSet } from "./wallet-panel";
import NextImage from "next/image";
import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronRight,
  Plus,
  X,
  ShieldCheck,
  Fingerprint,
  Radio,
  Bot,
  OctagonPause,
  ArrowUpRight,
  Check,
  RotateCw,
  SendHorizontal,
} from "lucide-react";
import {
  consult,
  workspaceFetch,
  runAgents,
  type Session,
  type Provider,
} from "@/lib/client";
import {
  type Policy,
  type Workspace,
  type Entry,
  type Draft,
  recent,
  evaluate,
  verify,
} from "@/lib/policy";
import {
  networks,
  chains,
  units,
  display,
  displayRaw,
  address,
  short,
  validTx,
  explorer,
  type Network,
} from "@/lib/networks";
import { validPassports } from "@/lib/authority";
import type { AgentWallet } from "@/lib/wallet";
import { ProfileEditor, Avatar, useProfile } from "./profile";
import { useUpdates, type Feed } from "./use-updates";
type Snapshot = {
  reviewId: string;
  jiraEnabled?: boolean;
  feed?: Feed;
  data: Workspace;
  revision: number;
  issuer: string;
  token?: string;
  now: number;
};
type Mode = "payment" | "anchor";
type Task = () => Promise<void>;
const date = (t: number) =>
  new Date(t).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const tabs = ["Requests", "Policy", "Agents", "Activity"];
const status = (e: Entry) =>
  e.payment?.watching
    ? "Confirming"
    : e.payment?.confirmed
      ? "Paid"
      : e.payment?.submitted
        ? "Confirming"
        : (e.payment?.reconciliation?.status ?? e.status);
function downloadData(file: string, data: unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  a.download = file + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function Select({
  value,
  set,
  options,
  label,
}: {
  value: string;
  set: (s: string) => void;
  options: string[];
  label: string;
}) {
  return (
    <div className="select">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      <ChevronDown size={15} />
    </div>
  );
}
function useClock() {
  const [time, tick] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);
  return time;
}
function Passports({
  entry,
  issuer,
  epoch,
}: {
  entry: Entry;
  issuer: string;
  epoch: number;
}) {
  const [chosen, choose] = useState(0),
    [verified, setVerified] = useState<boolean | null>(null);
  const passport = entry.passports![chosen];
  const time = useClock();
  useEffect(() => {
    let live = true;
    const refresh = () =>
      validPassports(entry, issuer, epoch, time)
        .then((ok) => {
          if (live) setVerified(ok);
        })
        .catch(() => {
          if (live) setVerified(false);
        });
    refresh();

    return () => {
      live = false;
    };
  }, [entry, issuer, epoch, time]);
  const labels = ["Buyer agent", "Trust check", "Policy guard"];
  function download() {
    const a = document.createElement("a");
    a.download = "plenum-" + entry.id + "-" + passport.role + ".json";
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(passport, null, 2)], {
        type: "application/json",
      }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <details className="passport">
      <summary>
        Agent passports ·{" "}
        {verified === null
          ? "Checking"
          : verified
            ? "3 verified"
            : epoch !== passport.epoch
              ? "Revoked"
              : passport.expires <= time
                ? "Expired"
                : "Unverified"}
      </summary>
      <div className="detail">
        <Select
          label="Agent passport"
          value={labels[chosen]}
          options={labels}
          set={(v) => choose(labels.indexOf(v))}
        />
        <div className="id-card">
          <Fingerprint size={32} />
          <h3>{labels[chosen]}</h3>
          <small>Workspace-issued · Policy v{passport.policy}</small>
          <code>{passport.subject}</code>
        </div>
        <dl>
          <dt>Permission</dt>
          <dd>
            {
              ["Propose purchases", "Check suppliers", "Evaluate policy"][
                chosen
              ]
            }
          </dd>
          <dt>Valid until</dt>
          <dd>{date(passport.expires)}</dd>
          <dt>Key version</dt>
          <dd>{passport.epoch + 1}</dd>
        </dl>
        <p>
          A passport connects this signing key to a role for this request. It
          does not prove a supplier’s legal identity.
        </p>
        <button className="secondary" onClick={download}>
          <ArrowDownToLine size={16} />
          Export passport
        </button>
      </div>
    </details>
  );
}
function Dialog({
  dialogRef: el,
  title,
  children,
  close,
  busy,
}: {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  title: string;
  children: ReactNode;
  close: () => void;
  busy: boolean;
}) {
  useEffect(() => {
    const d = el.current!;
    d.showModal();
    return () => d.close();
  }, [el]);
  return (
    <dialog
      ref={el}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === el.current && !busy) close();
      }}
      className={title === "Search requests" ? "large" : ""}
    >
      <div className="inner">
        <div className="row dialoghead">
          <h2>{title}</h2>
          <button
            className="x"
            disabled={busy}
            aria-label="Close dialog"
            onClick={close}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function Waves() {
  return (
    <svg
      className="waves"
      viewBox="0 0 1440 230"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="r">
          <stop stopColor="#72ccff" stopOpacity="0" />
          <stop offset=".46" stopColor="#82d5ff" stopOpacity=".48" />
          <stop offset="1" stopColor="#abcaff" stopOpacity=".15" />
        </linearGradient>
      </defs>
      {Array.from({ length: 52 }, (_, i) => (
        <path
          key={i}
          d={`M 400 ${150 + i * 3.6} C 690 ${315 - i * 2} 845 ${-65 + i * 4.7} 1130 ${82 + i * 2.55} S 1440 ${158 - i * 4} 1520 ${-40 + i * 1.45}`}
          stroke="url(#r)"
          strokeWidth=".85"
          fill="none"
        />
      ))}
    </svg>
  );
}
function Ask({ p, entries }: { p: Policy; entries: Entry[] }) {
  const [question, set] = useState(""),
    [messages, log] = useState<string[]>([]),
    [waiting, wait] = useState(false);
  const [config, change] = useState<Provider>({
    key: "",
    model: "",
    router: "https://api.otari.ai/api/v1",
  });
  const [external, enable] = useState(false);
  async function send(q: string) {
    if (!q.trim() || waiting) return;
    if (external) {
      let url;
      try {
        url = new URL(config.router);
        if (
          url.protocol !== "https:" ||
          url.search ||
          url.hash ||
          url.username ||
          url.password ||
          !config.key.trim() ||
          !config.model.trim()
        )
          throw Error();
      } catch {
        log([...messages, q, "Provide an HTTPS provider URL, model and key."]);
        return;
      }
      if (
        !confirm(
          "Send this question, policy findings and supplier information to " +
            url.origin +
            " using " +
            config.model +
            "? This may incur provider fees.",
        )
      )
        return;
    }
    log([...messages, q]);
    wait(true);
    set("");
    try {
      const answer = await consult(
        p,
        q,
        external ? config : undefined,
        undefined,
        entries,
      );
      log([...messages, q, answer || "The provider returned no answer."]);
    } catch {
      log([
        ...messages,
        q,
        "Unable to complete this check. Verify the network and provider settings.",
      ]);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="ask">
      <p>
        Check a recipient address and amount against your current rules. Only
        you can approve a request.
      </p>
      <details>
        <summary>
          {external ? "AI provider settings" : "Local policy lookup"}
        </summary>
        <label className="check">
          <input
            type="checkbox"
            checked={external}
            onChange={(e) => enable(e.target.checked)}
          />
          Use my own AI provider
        </label>
        {external && (
          <>
            <p>
              Use a browser-compatible chat completions provider. Your key is
              cleared when you close this panel.
            </p>
            {(["router", "model", "key"] as const).map((k, i) => (
              <label key={k}>
                {["Provider base URL", "Model", "API key"][i]}
                <input
                  autoComplete="off"
                  type={i === 2 ? "password" : "text"}
                  value={config[k]}
                  onChange={(e) => change({ ...config, [k]: e.target.value })}
                />
              </label>
            ))}
          </>
        )}
      </details>
      {["What are the spending limits?", "Which addresses are trusted?"].map(
        (q) => (
          <button
            key={q}
            className="suggest"
            disabled={waiting || (external && !config.key)}
            onClick={() => send(q)}
          >
            {q}
          </button>
        ),
      )}
      <div aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={i % 2 ? "answer" : "question"}>
            {m}
          </div>
        ))}
        {waiting && <p>Checking the policy…</p>}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          send(question);
        }}
      >
        <input
          placeholder="Ask about a purchase"
          aria-label="Your question"
          maxLength={500}
          value={question}
          onChange={(e) => set(e.target.value)}
        />
        <button
          className="primary"
          disabled={waiting || !question.trim() || (external && !config.key)}
          aria-label="Send question"
        >
          <SendHorizontal size={18} />
        </button>
      </form>
    </div>
  );
}
function Rules({
  frozen, reviewId,
  p,
  save,
  busy,
}: {
  frozen: string[];
  reviewId: string;
  p: Policy;
  save: (p: Policy) => void;
  busy: boolean;
}) {
  const n = p.network;
  const [fields, edit] = useState(
    [p.auto, p.manager, p.limit].map((v) => String(v / chains[n].scale)),
  );
  const [list, setList] = useState([...p.trusted,...frozen].join("\n"));
  const [reviewer, setReviewer] = useState(p.reviewer || "");
  const [enabled, toggle] = useState(p.enabled);
  const [auto, manager, limit] = fields.map((v) => units(n, v));
  const addresses = list.trim()
    ? list
        .trim()
        .split(/\s+/)
        .map((v) => address(n, v))
    : [];
  const ok =
    (!reviewer || (/^[a-f0-9]{64}$/.test(reviewer) && reviewer !== reviewId)) &&
    addresses.length <= 20 &&
    !addresses.includes("") &&
    new Set(addresses).size === addresses.length &&
    (fields[0] === "0" || auto > 0) &&
    auto < manager &&
    manager < limit;
  return (
    <form
      className="col"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (ok)
          save({ ...p, auto, manager, limit, enabled, trusted: addresses, reviewer: reviewer || undefined });
      }}
    >
      <p>
        These {chains[n].symbol} limits apply to each recipient over 24 hours.
        Changes invalidate unpaid requests.
      </p>
      {[
        "Auto-approve up to",
        "Require two approvals above",
        "Block above",
      ].map((label, i) => (
        <label key={label}>
          {label}
          <input
            required
            inputMode="decimal"
            value={fields[i]}
            onChange={(e) =>
              edit(fields.map((v, j) => (i === j ? e.target.value : v)))
            }
          />
        </label>
      ))}
      <label>
        Second reviewer’s ID
        <input value={reviewer} onChange={e=>setReviewer(e.target.value.trim().toLowerCase())} placeholder="From their Policy tab on this network" />
      </label>
      <p>Above the second threshold, the owner and the assigned reviewer must both approve. Without a reviewer, those purchases stay blocked from payment.</p>
      {reviewer && (reviewer === reviewId || !/^[a-f0-9]{64}$/.test(reviewer)) && <p className="error">Enter another account’s 64-character review ID.</p>}
      <label>
        Trusted recipient addresses
        <textarea
          className="addr-input"
          rows={4}
          value={list}
          onChange={(e) => setList(e.target.value)}
          placeholder="One wallet address per line"
        />
      </label>
      <p>
        Check the full addresses with suppliers. After the first list, additions and replacements remain frozen until independently verified. Removing an address revokes trust immediately.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
        />{" "}
        Allow new requests
      </label>
      {!ok && (
        <p className="error">
          Use increasing limits, up to {n === "base" ? 2 : 6} decimals and at
          most 20 unique addresses.
        </p>
      )}
      <button disabled={!ok || busy} className="primary">
        Save policy
      </button>
    </form>
  );
}
function NewRequest({
  p,
  entries,
  busy,
  submit,
  agent,
}: {
  p: Policy;
  entries: Entry[];
  busy: boolean;
  submit: (d: Draft) => void;
  agent: boolean;
}) {
  const [item, setItem] = useState(""),
    [project, setProject] = useState(""),
    [amount, setAmount] = useState(""),
    [to, setTo] = useState("");
  const n = p.network,
    draft = {
      item: item.trim(),
      project: project.trim(),
      vendor: address(n, to.trim()),
      cents: units(n, amount),
    };
  const now = useClock();
  const outcome =
    draft.vendor && draft.cents
      ? evaluate(draft, p, recent(entries, draft.vendor, now))
      : null;
  return (
    <form
      className="col"
      onSubmit={(e) => {
        e.preventDefault();
        if (outcome) submit(draft);
      }}
    >
      <label>
        What are you paying for?
        <input
          required
          maxLength={90}
          value={item}
          onChange={(e) => setItem(e.target.value)}
        />
      </label>
      <label>
        Project
        <input
          required
          value={project}
          maxLength={60}
          onChange={(e) => setProject(e.target.value)}
        />
      </label>
      <label>
        Recipient on {chains[n].label}
        <input
          list="recipients"
          autoComplete="off"
          value={to}
          required
          maxLength={60}
          onChange={(e) => setTo(e.target.value)}
          placeholder="Wallet address"
        />
        <datalist id="recipients">
          {p.trusted.map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
      </label>
      {p.trusted.length > 0 && (
        <div className="p-chips">
          {p.trusted.map((a) => (
            <button key={a} type="button" title={a} onClick={() => setTo(a)}>
              {short(a)}
            </button>
          ))}
        </div>
      )}
      <label>
        Amount in test {chains[n].symbol}
        <input
          required
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <p>
        {outcome?.reason ||
          "Enter a valid address and amount to check the policy."}
      </p>
      {agent && (
        <p className="caution">
          Auto-approved requests within your session budget will be paid
          immediately from the agent wallet.
        </p>
      )}
      <button
        className="primary"
        disabled={busy || !outcome || !draft.item || !draft.project}
      >
        {busy ? "Working…" : "Sign and submit request"}
      </button>
    </form>
  );
}
function useLive(session: Session, n: Network) {
  const [offlineChain, setOfflineChain] = useState(false);
  const [snapshot, set] = useState<Snapshot>(),
    [error, fail] = useState(""),
    [syncError, offline] = useState(""),
    [height, block] = useState<number>(),
    [busy, work] = useState(false);
  const current = useRef<Snapshot | undefined>(undefined),
    loading = useRef(false),
    writing = useRef(false);
  const replace = useCallback(
    (s: Snapshot) => {
      if (!s.data || s.data.policies[0].network !== n)
        throw Error("Invalid workspace response.");
      if (current.current && s.revision <= current.current.revision) return;
      current.current = s;
      set(s);
    },
    [n],
  );
  const refresh = useCallback(async () => {
    if (loading.current || document.hidden) return;
    loading.current = true;
    try {
      const revision = current.current?.revision;
      const r = await workspaceFetch(
        session,
        {
          headers:
            revision == null ? {} : { "x-plenum-revision": String(revision) },
        },
        "/api/workspace",
        n,
      );
      if (r.status === 401) {
        location.replace("/sign-in?reason=session");
        return;
      }
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      if (!data.unchanged) replace(data);
      offline("");
    } catch (e) {
      offline(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Connection lost. Reconnecting…",
      );
    } finally {
      loading.current = false;
    }
  }, [session, n, replace]);
  useEffect(() => {
    let stopped = false,
      checking = false;
    const check = async () => {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const r = await workspaceFetch(session, {}, "/api/network", n);
        const data = await r.json();
        if (!stopped) {
          block(r.ok ? data.height : undefined);
          setOfflineChain(!r.ok);
        }
      } catch {
        if (!stopped) {
          block(undefined);
          setOfflineChain(true);
        }
      } finally {
        checking = false;
      }
    };
    const onFocus = () => {
      void refresh();
      void check();
    };
    onFocus();
    const timer = setInterval(refresh, 5000),
      chain = setInterval(check, 15000);
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("plenum-state")
        : null;
    if (channel) channel.onmessage = () => void refresh();
    window.addEventListener("online", onFocus);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      stopped = true;
      clearInterval(timer);
      clearInterval(chain);
      channel?.close();
      window.removeEventListener("online", onFocus);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh, n, session]);
  const updates = useUpdates(snapshot?.feed, refresh);
  const send = useCallback(
    async (command: unknown, revision: number) => {
      const r = await workspaceFetch(
        session,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Plenum": "workspace",
          },
          body: JSON.stringify({ revision, command }),
        },
        "/api/workspace",
        n,
      );
      const s = await r.json();
      if (r.status === 401) location.replace("/sign-in?reason=session");
      if (!r.ok || s.pending) {
        if (r.status === 409) void refresh();
        throw Error(s.error || "Unable to update workspace.");
      }
      replace(s);
      void updates.current
        ?.send({ type: "broadcast", event: "refresh", payload: {} })
        .catch(() => {});
      if (typeof BroadcastChannel !== "undefined") {
        const c = new BroadcastChannel("plenum-state");
        c.postMessage("refresh");
        c.close();
      }
      return s as Snapshot;
    },
    [n, session, replace, refresh, updates],
  );
  async function run(task: Task) {
    if (writing.current) return;
    writing.current = true;
    work(true);
    fail("");
    try {
      await task();
    } catch (e) {
      fail(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "Network error. Check activity before retrying.",
      );
      void refresh();
    } finally {
      writing.current = false;
      work(false);
    }
  }
  return {
    snapshot,
    busy,
    work,
    run,
    refresh,
    send,
    error,
    fail,
    height,
    offlineChain,
    syncError,
  };
}
export default function Dashboard({
  session,
  wallets,
}: {
  session: Session;
  wallets?: WalletSet;
}) {
  const [n, network] = useState<Network>("base");
  return (
    <Console
      wallets={wallets}
      key={n}
      n={n}
      session={session}
      network={network}
    />
  );
}
function Console({
  wallets,
  n,
  session,
  network,
}: {
  n: Network;
  session: Session;
  wallets?: WalletSet;
  network: (n: Network) => void;
}) {
  const {
    snapshot: s,
    busy,
    work,
    run,
    refresh,
    send,
    error,
    fail,
    height,
    offlineChain,
    syncError,
  } = useLive(session, n);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [panel, open] = useState(""),
    [tab, go] = useState("Requests"),
    [query, search] = useState(""),
    [filter, filterBy] = useState("All"),
    [selected, select] = useState(0),
    [note, editNote] = useState(""),
    [oneTime, reveal] = useState("");
  const [sender, setSender] = useState(""),
    [receipt, setReceipt] = useState(""),
    [external, manual] = useState(false);
  const [agent, activate] = useState<AgentWallet>();
  const [receiptFor, setReceiptFor] = useState<Mode>("payment");
  const [confirmError, setConfirmError] = useState("");
  const time = useClock(),
    profile = useProfile(!!s, session),
    chain = chains[n],
    state = s?.data,
    p = state?.policies[0];
  const active = !!(
    agent &&
    time < agent.expires &&
    !state?.stopped &&
    agent.policy === p?.version &&
    agent.remaining() > 0
  );
  useEffect(() => {
    if (!agent) return;
    const stop = () => agent.stop();
    const timeout = setTimeout(stop, Math.max(0, agent.expires - Date.now()));
    window.addEventListener("pagehide", stop);
    return () => {
      stop();
      clearTimeout(timeout);
      window.removeEventListener("pagehide", stop);
    };
  }, [agent]);
  useEffect(() => {
    if (agent && (agent.policy !== p?.version || state?.stopped)) agent.stop();
  }, [p?.version, agent, state?.stopped]);
  const [jiraError, jiraWarning] = useState(false);
  const cursor = useRef(0);
  useEffect(() => {
    if (!s?.jiraEnabled || busy) return;
    const queue = s.data.entries.filter(
      ({ payment: p }) =>
        p?.reconciliation &&
        (p.jira
          ? p.jira.version !== p.receipts?.length ||
            p.jira.decision === "Pending"
          : p.reconciliation.status !== "Paid"),
    );
    if (!queue.length) return;
    let stopped = false;
    let timer = setTimeout(sync, 2000);
    async function sync() {
      if (!document.hidden) {
        const id = queue[cursor.current++ % queue.length].id;
        try {
          const res = await workspaceFetch(
            session,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Plenum": "workspace",
              },
              body: JSON.stringify({ id }),
            },
            "/api/jira",
            n,
          );
          if (!res.ok) throw Error();
          if (!stopped) {
            jiraWarning(false);
            if ((await res.json()).changed) void refresh();
          }
        } catch {
          if (!stopped) jiraWarning(true);
        }
      }
      if (!stopped) timer = setTimeout(sync, 30000);
    }
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [s, busy, n, session, refresh]);
  // Check submitted transactions after refresh, including those from another tab.
  useEffect(() => {
    if (!s || busy) return;
    const queue = s.data.entries.flatMap((e) =>
      (["payment", "anchor"] as const).flatMap((mode) => {
        const t = e[mode];
        const pendingTx = t?.watching || (!t?.confirmed && t?.submitted);
        return pendingTx ? [{ id: e.id, mode, tx: pendingTx }] : [];
      }),
    );
    if (!queue.length) return;
    let index = 0,
      running = false,
      stale = false;
    const check = async () => {
      if (stale || document.hidden || running) return;
      running = true;
      const c = queue[index++ % queue.length];
      try {
        await send({ kind: "confirm", ...c }, s.revision);
        if (!stale) setConfirmError("");
      } catch (err) {
        if (!stale)
          setConfirmError(
            "#" +
              c.id +
              " · " +
              (err instanceof Error ? err.message : "Retrying receipt check."),
          );
      } finally {
        running = false;
      }
    };
    const first = setTimeout(check, 1800),
      timer = setInterval(check, 12000);
    return () => {
      stale = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [busy, s, send]);
  const name = profile.saved?.username || "My profile";
  function show(title: string) {
    fail("");
    editNote("");
    setSender("");
    setReceipt("");
    setReceiptFor("payment");
    manual(false);
    reveal("");
    open(title);
  }
  const close = () => show("");
  const details = (id: number) => {
    select(id);
    show("Request #" + id);
  };
  if (!s || !state || !p)
    return (
      <main className="wait-pane">
        <NextImage
          unoptimized
          src="/favicon.svg"
          width={48}
          height={48}
          alt="Plenum"
        />
        <h2>{syncError || "Opening your private workspace…"}</h2>
        {syncError && (
          <>
            <button className="primary" onClick={() => void refresh()}>
              Retry
            </button>
            <a href="/sign-in">Back to sign-in</a>
          </>
        )}
      </main>
    );
  const paused = !!state.stopped || !p.enabled;
  const entries = state.entries;
  const entry = entries.find((e) => e.id === selected);
  const visible = entries.filter(
    (e) =>
      (filter === "All" ||
        filter === status(e) ||
        (filter === "Payment review" && needsReview(e))) &&
      [e.item, e.vendor, e.project, String(e.id)]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const paid = entries.reduce(
    (total, e) => total + (e.payment?.confirmed ? e.cents : 0),
    0,
  );
  const pending = entries.filter((e) => e.status === "Pending").length;
  function needsReview(e: Entry) {
    const r = e.payment?.reconciliation;
    return r && r.status !== "Paid" && !r.review;
  }
  const exceptions = entries.filter(needsReview);
  const confirming = entries.some((e) =>
    [e.payment, e.anchor].some(
      (it) => it?.watching || (it?.submitted && !it.confirmed),
    ),
  )
    ? confirmError
    : "";
  const payable = entries.filter(
    (e) =>
      !e.payment &&
      e.passports?.[0]?.epoch === (state.epoch ?? 0) &&
      e.version === p.version &&
      ["Approved", "Auto-approved"].includes(e.status) &&
      time < e.time + 86400000,
  ).length;
  const money = (v: number) => display(n, v);
  const mutate = (command: unknown, done = close) =>
    void run(async () => {
      await send(command, s.revision);
      done();
    });
  async function start(
    e: Entry,
    mode: Mode,
    revision: number,
    auto?: AgentWallet,
    manualAddress?: string,
    managed = false,
  ) {
    if (
      managed &&
      (!wallets?.accounts[n] || auto || manualAddress || mode !== "payment")
    )
      throw Error("Wallet unavailable");
    const wallet = managed
      ? wallets!.accounts[n]!
      : manualAddress
        ? null
        : auto || (await (await import("@/lib/wallet")).connect(n));
    const from = wallet?.sender || address(n, manualAddress || "");
    if (!from) throw Error("Enter a valid sender.");
    const locked = await send(
      { kind: "reserve", id: e.id, mode, sender: from, automatic: !!auto },
      revision,
    );
    if (!wallet) return;
    const saved = locked.data.entries.find((x) => x.id === e.id)!;
    const it = saved[mode]!;
    if (
      saved.vendor !== e.vendor ||
      saved.cents !== e.cents ||
      it.sender !== from
    )
      throw Error("Details changed. Recheck activity.");
    let tx: string;
    // A native modal makes Privy's portal outside the dialog inert.
    const request = managed ? dialogRef.current : null;
    if (managed && !request?.open) throw Error("Reopen the request to check payment status.");
    request?.close();
    try {
      tx = await wallet.send(saved, it);
      if (managed && !validTx(n, tx)) throw Error("Missing transaction ID");
    } catch {
      throw Error(
        "Wallet did not return a transaction ID. Check wallet activity before retrying. If pending, wait. Only cancel an unsent request if you confirmed nothing was sent.",
      );
    } finally {
      if (request?.isConnected && request === dialogRef.current && !request.open)
        request.showModal();
    }
    if (n !== "solana") tx = tx.toLowerCase();
    setReceiptFor(mode);
    setReceipt(tx);
    try {
      await send({ kind: "submitted", id: e.id, tx, mode }, locked.revision);
      setReceipt("");
    } catch {
      throw Error(
        "Wallet returned a transaction ID. Save it now and verify below. Do not send again.",
      );
    }
  }
  const submit = (d: Draft) =>
    void run(async () => {
      const prior = recent(entries, d.vendor, Date.now());
      const signed = await runAgents(d, p, s.revision, prior, session);
      const created = await send(
        { kind: "create", version: p.version, draft: d, ...signed },
        s.revision,
      );
      const e = created.data.entries[0];
      details(e.id);
      if (
        agent &&
        active &&
        agent.expires > Date.now() &&
        agent.remaining() >= e.cents &&
        e.status === "Auto-approved" &&
        e.id > agent.after &&
        agent.sender !== e.vendor
      )
        await start(e, "payment", created.revision, agent);
    });
  function action(e: Entry, mode: Mode) {
    const it = e[mode],
      pay = mode === "payment";
    if (it) {
      const tx = it.tx || it.submitted;
      const input = receiptFor === mode ? receipt : "";
      const r = it.reconciliation;
      if (pay && it.watching)
        return (
          <section className="col transaction">
            <h3>Checking pending receipt</h3>
            <a href={explorer(n, it.watching)} target="_blank" rel="noreferrer">
              {short(it.watching)} ↗
            </a>
            <p>
              Previous credit ·{" "}
              {r
                ? displayRaw(n, r.total)
                : it.confirmed
                  ? money(e.cents)
                  : money(0)}
              . Keep this workspace visible. Do not resend.
            </p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    "Stop checking this ID? This cannot undo a transfer. Check the explorer before taking any other action.",
                  )
                )
                  mutate({ kind: "stopWatch", id: e.id, mode }, () =>
                    setConfirmError(""),
                  );
              }}
            >
              Stop checking this ID
            </button>
          </section>
        );
      if (pay && (r || it.confirmed)) {
        const balance = BigInt(r?.balance ?? "0");
        const delta = displayRaw(n, String(balance < 0n ? -balance : balance));
        const draft =
          r?.status === "Wrong recipient"
            ? "Investigate the destination with the sender. No credit was given for the misdirected transfer."
            : balance < 0n
              ? "Please check the receipts for request #" +
                e.id +
                " on " +
                chain.label +
                ". We verified " +
                displayRaw(n, r!.total) +
                " against " +
                money(e.cents) +
                ". Please arrange a refund of " +
                delta +
                " with the original sender after verifying the return address."
              : "Please reconcile request #" +
                e.id +
                ". We verified " +
                displayRaw(n, r?.total ?? "0") +
                " against " +
                money(e.cents) +
                ". The remaining balance is " +
                delta +
                ". Check outstanding transactions before authorizing any further payment.";
        return (
          <section className="col transaction" aria-live="polite">
            <h3>Reconciliation agent · {r?.status ?? "Paid"}</h3>
            {s?.jiraEnabled && (it.jira || r?.status !== "Paid") && (
              <p role="status">
                Jira ·{" "}
                {it.jira && it.jira.version === it.receipts?.length
                  ? it.jira.key + " · " + it.jira.decision
                  : "Awaiting sync"}
                {jiraError ? " · Retrying connection" : ""}
              </p>
            )}
            <p>
              Approved {money(e.cents)} · Verified{" "}
              {r ? displayRaw(n, r.total) : money(e.cents)}
            </p>
            <strong>
              {balance === 0n
                ? "Approved amount matched"
                : balance > 0n
                  ? "Outstanding " + delta
                  : "Excess " + delta}
            </strong>
            <p>
              From {it.sender} · {chain.label}
            </p>
            {it.receipts?.map((a) => (
              <div className="line-live" key={a.tx}>
                <a target="_blank" rel="noreferrer" href={explorer(n, a.tx)}>
                  {short(a.tx)} ↗
                </a>
                {" · "}
                {displayRaw(n, a.amount)}
                {a.duplicate && " · Possible duplicate"}
                {a.recipient !== e.vendor && (
                  <p>Excluded · Sent to {a.recipient}</p>
                )}
              </div>
            ))}
            {!r && tx && (
              <a target="_blank" rel="noreferrer" href={explorer(n, tx)}>
                View original receipt ↗
              </a>
            )}
            {r && r.status !== "Paid" && (
              <>
                <h4>
                  {r.status === "Wrong recipient"
                    ? "Owner alert"
                    : balance < 0n
                      ? "Refund request draft"
                      : "Balance request draft"}
                </h4>
                <p>{draft}</p>
                {r.status !== "Wrong recipient" && (
                  <button
                    className="secondary"
                    onClick={() =>
                      downloadData("review-" + e.id, {
                        message: draft,
                        network: n,
                        transactions: it.receipts
                          ?.filter((a) => a.recipient === e.vendor)
                          .map((a) => a.tx),
                      })
                    }
                  >
                    Download draft
                  </button>
                )}
                <p>
                  Nothing has been sent or refunded. Review with the other party
                  separately.
                </p>
                {r.review ? (
                  <p>Reviewed · {r.review.note}</p>
                ) : (
                  <>
                    <label>
                      Owner review note
                      <textarea
                        maxLength={300}
                        value={note}
                        onChange={(v) => editNote(v.target.value)}
                      />
                    </label>
                    <button
                      className="secondary"
                      disabled={busy || !note.trim()}
                      onClick={() =>
                        mutate(
                          {
                            kind: "reviewPayment",
                            id: e.id,
                            mode: "payment",
                            note: note.trim(),
                          },
                          () => editNote(""),
                        )
                      }
                    >
                      Record review
                    </button>
                  </>
                )}
              </>
            )}
            <p>
              Only submit transfers for this request made within the original
              window ending {date(it.expires)}. Do not resend.
            </p>
            <label>
              Additional transaction ID
              <input
                value={input}
                onChange={(v) => {
                  setReceiptFor(mode);
                  setReceipt(v.target.value.trim());
                }}
              />
            </label>
            <button
              className="secondary"
              disabled={busy || !validTx(n, input)}
              onClick={() =>
                mutate({ kind: "confirm", mode, id: e.id, tx: input }, () => {
                  setReceipt("");
                  editNote("");
                })
              }
            >
              Check additional receipt
            </button>
          </section>
        );
      }
      return (
        <div className="col transaction" key={mode}>
          <h3>
            {pay ? "Test payment" : "Approval fingerprint"} ·{" "}
            {it.confirmed
              ? "Confirmed"
              : tx
                ? "Submitted"
                : "Awaiting transaction"}
          </h3>
          <p>From {it.sender}</p>
          {tx && (
            <a target="_blank" rel="noreferrer" href={explorer(n, tx)}>
              View on explorer <ArrowUpRight size={14} />
            </a>
          )}
          {it.confirmed ? (
            <p>
              {date(it.confirmed)} · {n === "solana" ? "Slot" : "Block"}{" "}
              {it.block}
            </p>
          ) : (
            <>
              {!tx && it.automatic && (
                <p>
                  Check the agent wallet in the explorer. Verify the original
                  transaction if it went through. The reservation can be
                  cancelled after expiry.
                </p>
              )}
              {!tx && !it.automatic && (
                <p>
                  {pay
                    ? "Send exactly " +
                      money(e.cents) +
                      " to " +
                      e.vendor +
                      " on " +
                      chain.label +
                      " by " +
                      date(it.expires) +
                      ". Use a direct transfer. "
                    : "Use your wallet’s transaction ID. "}
                  If you already sent it, do not send it again.
                </p>
              )}
              <label>
                Transaction ID
                <input
                  value={input}
                  placeholder={tx || "Paste transaction ID"}
                  onChange={(v) => {
                    setReceiptFor(mode);
                    setReceipt(v.target.value.trim());
                  }}
                />
              </label>
              <button
                className="secondary"
                disabled={busy || !validTx(n, input || tx || "")}
                onClick={() =>
                  mutate(
                    { kind: "confirm", id: e.id, mode, tx: input || tx },
                    () => {
                      setReceipt("");
                      setConfirmError("");
                    },
                  )
                }
              >
                Verify receipt
              </button>
              {!tx && (!it.automatic || it.expires <= time) && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Only cancel if no transaction was sent. This cannot undo a transfer.",
                      )
                    )
                      mutate({ kind: "cancel", id: e.id, mode }, () =>
                        setReceipt(""),
                      );
                  }}
                >
                  Cancel unsent request
                </button>
              )}
            </>
          )}
        </div>
      );
    }
    if (
      paused ||
      e.version !== p!.version ||
      time >= e.time + 86400000 ||
      e.passports?.[0]?.epoch !== (state?.epoch ?? 0)
    )
      return (
        <p key={mode}>
          New {pay ? "payments" : "approval records"} are disabled or this
          approval expired.
        </p>
      );
    return (
      <div className="col" key={mode}>
        <button
          className={pay ? "primary" : "secondary"}
          disabled={busy}
          onClick={() => void run(() => start(e, mode, s!.revision))}
        >
          {pay
            ? "Pay " + money(e.cents) + " with external wallet"
            : "Record approval on " + chain.label}
        </button>
        {pay ? (
          <>
            {wallets?.accounts[n] && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    start(e, mode, s!.revision, undefined, undefined, true),
                  )
                }
              >
                Pay {money(e.cents)} with {n === "base" ? "smart" : "embedded"}{" "}
                wallet
              </button>
            )}
            <button className="link" onClick={() => manual(!external)}>
              Use another device or external wallet
            </button>
            {external && (
              <>
                <label>
                  Sending wallet address
                  <input
                    value={sender}
                    onChange={(v) => setSender(v.target.value.trim())}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={!address(n, sender) || busy}
                  onClick={() =>
                    void run(() =>
                      start(e, mode, s!.revision, undefined, sender),
                    )
                  }
                >
                  Get transfer instructions
                </button>
              </>
            )}
          </>
        ) : (
          <p>
            Optional. Writes only a fingerprint to a public testnet. Your
            address and network fee are visible.
          </p>
        )}
      </div>
    );
  }
  return (
    <main className="desk">
      <header>
        <Waves />
        <div className="top">
          <a className="logo row" href="/">
            <NextImage
              unoptimized
              src="/favicon.svg"
              alt=""
              width={34}
              height={34}
            />
            Plenum
          </a>
          <nav>
            {tabs.map((t) => (
              <button
                key={t}
                className={tab === t ? "chosen" : ""}
                onClick={() => go(t)}
              >
                {t}
              </button>
            ))}
          </nav>
          <div className="tools">
            <button className="glass" onClick={() => show("Ask Plenum")}>
              <Bot size={18} />
              Ask Plenum
            </button>
            <button
              className="avatar"
              aria-label="My profile"
              onClick={() => show("My profile")}
            >
              <Avatar profile={profile.saved} accounts={profile.accounts} />
            </button>
          </div>
        </div>
        <div className="intro">
          <div>
            <p className="eyebrow">
              {name === "My profile" ? "Private workspace" : "@" + name}
            </p>
            <h1>{tab === "Requests" ? "Spending requests" : tab}</h1>
          </div>
          <div className="actions">
            <button className="glass" onClick={() => show("Agent controls")}>
              <OctagonPause size={16} />
              {state.stopped ? "Resume" : "Stop agents"}
            </button>
            <button
              className="desk-cta"
              disabled={paused || busy}
              onClick={() => show("New request")}
            >
              <Plus size={17} />
              New request
            </button>
          </div>
        </div>
      </header>
      <div className="row network-bar">
        <label className="net-label">
          <Radio size={18} />
          <select
            aria-label="Test network"
            value={n}
            disabled={busy}
            onChange={(ev) => {
              if (
                !active ||
                confirm(
                  "Switch networks and discard the temporary wallet? Any leftover test tokens will be inaccessible.",
                )
              )
                network(ev.target.value as Network);
            }}
          >
            {networks.map((k) => (
              <option key={k} value={k}>
                {chains[k].label} · {chains[k].symbol}
              </option>
            ))}
          </select>
        </label>
        <span>
          {height
            ? (n === "solana" ? "Slot " : "Block ") + height.toLocaleString()
            : offlineChain
              ? "Network unavailable"
              : "Checking network"}
        </span>
        <button
          className="link"
          onClick={() => void refresh()}
          aria-label="Refresh workspace"
        >
          <RotateCw size={16} />
        </button>
      </div>
      {wallets && (
        <WalletPanel
          key={wallets.accounts[n]?.sender ?? n}
          wallets={wallets}
          entries={entries}
          n={n}
        />
      )}
      {(syncError || (!panel && error) || confirming) && (
        <div className="sync-msg" role="status">
          {syncError || error || confirming}
        </div>
      )}
      {active && (
        <div className="sync-msg">
          Agent payments enabled · {money(agent!.remaining())} left ·{" "}
          {date(agent!.expires)}{" "}
          <button
            className="link"
            onClick={() => {
              agent?.stop();
              activate(undefined);
            }}
          >
            End session
          </button>
        </div>
      )}
      {paused && (
        <div className="sync-msg">
          Agents paused.{" "}
          {state.stopped
            ? "All previous permissions have been revoked."
            : "Update the policy to allow new requests."}
        </div>
      )}
      {tab === "Requests" && (
        <>
          <div className="stats">
            {[
              ["Needs review", pending],
              ["Ready to pay", paused ? 0 : payable],
              ["Confirmed payments", money(paid)],
            ].map(([k, v]) => (
              <div key={k}>
                <p>{k}</p>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          {exceptions.length > 0 && (
            <div className="card-live row setup">
              <ShieldCheck />
              <div>
                <h2>Payment review · {exceptions.length}</h2>
                <p>
                  Check outstanding balances, excess transfers and recipient
                  alerts.
                </p>
              </div>
              <button
                className="secondary"
                onClick={() => {
                  search("");
                  filterBy("Payment review");
                }}
              >
                Review payments
              </button>
            </div>
          )}
          {!p.trusted.length && (
            <div className="card-live row setup">
              <ShieldCheck />
              <div>
                <h2>Choose who agents can pay</h2>
                <p>
                  Add a trusted address and set your daily limits for{" "}
                  {chain.label}.
                </p>
              </div>
              <button className="secondary" onClick={() => show("Edit policy")}>
                Set up policy
              </button>
            </div>
          )}
          <section className="card-live">
            <div className="row filters-live">
              <h2>All requests</h2>
              <input
                type="search"
                placeholder="Search requests"
                aria-label="Search requests"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <Select
                label="Filter by status"
                value={filter}
                set={filterBy}
                options={[
                  "All",
                  "Pending",
                  "Auto-approved",
                  "Approved",
                  "Rejected",
                  "Blocked",
                  "Confirming",
                  "Payment review",
                  "Underpaid",
                  "Overpaid",
                  "Wrong recipient",
                  "Possible duplicate",
                  "Paid",
                ]}
              />
            </div>
            {visible.map((e) => (
              <button
                className="order-line"
                key={e.id}
                onClick={() => details(e.id)}
              >
                <div>
                  <strong>{e.item}</strong>
                  <p>
                    #{e.id} · {e.project}
                  </p>
                </div>
                <p>{short(e.vendor)}</p>
                <span>{money(e.cents)}</span>
                <span className="status-pill">{status(e)}</span>
                <ChevronRight size={18} />
              </button>
            ))}
            {!visible.length && (
              <div className="empty">
                <p>
                  {entries.length
                    ? "No matching requests."
                    : "Your first signed request will appear here."}
                </p>
              </div>
            )}
          </section>
        </>
      )}
      {tab === "Policy" && (
        <div className="desk-grid">
          <section className="card-live col">
            <div className="row">
              <h2>Spending rules</h2>
              <button className="secondary" onClick={() => show("Edit policy")}>
                Edit policy
              </button>
            </div>
            <p>Per recipient over a rolling 24 hours · v{p.version}</p>
            {["Auto-approve up to", "Two approvals above", "Block above"].map(
              (k, i) => (
                <div className="line-live row" key={k}>
                  {k}
                  <strong>{money([p.auto, p.manager, p.limit][i])}</strong>
                </div>
              ),
            )}
            <p>
              {p.reviewer ? "Second reviewer assigned" : "No second reviewer assigned"} · High-value purchases require both accounts. Approval never sends funds.
            </p>
            {p.reviewer && <code>{p.reviewer}</code>}
            <p>Set your reviewer before creating a high-value request.
            </p>
          </section>
          <section className="card-live col">
            <h2>Trusted recipients</h2>
            {state.frozen?.map(v=><div key={v} className="line-live caution">
              <strong>Frozen · Awaiting independent verification</strong>
              <p><code>{v}</code></p>
            </div>)}
            {!p.trusted.length && <p>There are no trusted addresses yet.</p>}
            {p.trusted.map((v) => (
              <div className="line-live" key={v}>
                <code>{v}</code>
                <p>
                  {money(recent(entries, v, time))} reserved or paid in 24 hours
                </p>
              </div>
            ))}
          </section>
          <ReviewQueue session={session} n={n} id={s.reviewId} />
        </div>
      )}
      {tab === "Agents" && (
        <div className="desk-grid">
          <section className="card-live col">
            <h2>Signed handoffs</h2>
            {[
              "Buyer signs the request",
              "Trust check validates the recipient",
              "Policy guard signs the decision",
            ].map((k, i) => (
              <div className="line-live" key={k}>
                {i + 1}. {k}
              </div>
            ))}
            <p>
              Each request uses three single-use browser signing keys. Review or
              export their passports from the request.
            </p>
            <h2>Payment reconciliation agent</h2>
            <p>
              Checks submitted transaction IDs against approved requests. It
              totals verified transfers, flags discrepancies and drafts
              follow-ups. Only you can act on a draft. Pending checks run while
              this workspace is visible.
            </p>
            <button
              className="secondary"
              onClick={() => {
                search("");
                filterBy("Payment review");
                go("Requests");
              }}
            >
              Review payments ({exceptions.length})
            </button>
            <h2>Agent wallet</h2>
            <p>
              By default, every payment requires wallet confirmation. You can
              fund a separate, short-lived test wallet for auto-approved
              requests.
            </p>
            {active ? (
              <>
                <code>{agent!.sender}</code>
                <p>
                  Send only {chain.symbol}
                  {n === "base" ? " and Base Sepolia ETH for fees" : ""} on{" "}
                  {chain.label}. The key disappears when this session ends.
                </p>
                <button
                  className="secondary"
                  onClick={() => {
                    agent?.stop();
                    activate(undefined);
                  }}
                >
                  End session
                </button>
              </>
            ) : (
              <button
                className="secondary"
                disabled={paused || !p.auto || !p.trusted.length}
                onClick={() => show("Start agent session")}
              >
                Create temporary wallet
              </button>
            )}
            {(!p.auto || !p.trusted.length) && (
              <p>
                First set a nonzero auto-approval limit and a trusted recipient
                in Policy.
              </p>
            )}
          </section>
          <section className="card-live col">
            <div className="row">
              <h2>App permissions</h2>
              <button
                className="secondary"
                disabled={paused}
                onClick={() => show("New read-only key")}
              >
                New key
              </button>
            </div>
            <p>
              Allow another app to check your current rules or verify signed
              passports for one project. Keys expire in 24 hours.
            </p>
            <a className="link" href="/plenum-client.mjs" download>
              Download API client
            </a>
            {state.grants?.map((g) => (
              <div className="line-live row" key={g.id}>
                <div>
                  <h3>{g.name}</h3>
                  <p>
                    {g.project} · {money(g.cap)}
                  </p>
                  <p>
                    {g.revoked
                      ? "Revoked"
                      : time >= g.expires
                        ? "Expired"
                        : "Expires " + date(g.expires)}
                  </p>
                </div>
                {!g.revoked && time < g.expires && (
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => mutate({ kind: "revoke", id: g.id })}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </section>
        </div>
      )}
      {tab === "Activity" && (
        <section className="card-live col">
          <div className="row">
            <h2>Activity log</h2>
            <button
              className="secondary"
              onClick={() =>
                downloadData("plenum-" + n, {
                  network: n,
                  issuer: s.issuer,
                  ...state,
                })
              }
            >
              <ArrowDownToLine size={17} />
              Export JSON
            </button>
          </div>
          {[
            ...entries.flatMap((e) => [
              {
                time: e.time,
                label:
                  "#" +
                  e.id +
                  " · " +
                  e.item +
                  " · " +
                  money(e.cents) +
                  " · " +
                  status(e),
                id: e.id,
              },
              ...(e.decision
                ? [
                    {
                      time: e.decision.time,
                      label:
                        "#" + e.id + " · " + e.status + " " + e.decision.note,
                      id: e.id,
                    },
                  ]
                : []),
            ]),
            ...state.policies.map((x) => ({
              time: x.time,
              label: "Policy v" + x.version + " · Limit " + money(x.limit),
            })),
            ...(state.events || []),
            ...(state.grants || []).flatMap((g) => [
              { time: g.created, label: "Read-only key issued · " + g.name },
              ...(g.revoked
                ? [{ time: g.revoked, label: "Key revoked · " + g.name }]
                : []),
            ]),
          ]
            .sort((a, b) => b.time - a.time)
            .map((x, i) => (
              <div className="line-live row" key={i}>
                {"id" in x ? (
                  <button
                    className="link"
                    onClick={() => details(Number(x.id))}
                  >
                    {x.label}
                  </button>
                ) : (
                  <span>{x.label}</span>
                )}
                <p>{date(x.time)}</p>
              </div>
            ))}
        </section>
      )}
      <footer>Plenum · {chain.label} · Test tokens only</footer>
      {panel && (
        <Dialog dialogRef={dialogRef} title={panel} close={close} busy={busy}>
          {panel === "My profile" && (
            <ProfileEditor
              profile={profile}
              session={session}
              busy={busy}
              work={work}
              done={close}
            >
              {active ? (
                <p>Signing out ends your temporary wallet session.</p>
              ) : null}
            </ProfileEditor>
          )}
          {panel === "Ask Plenum" && <Ask p={p} entries={entries} />}
          {panel === "Edit policy" && (
            <Rules
              key={p.version}
              frozen={state.frozen ?? []}
              reviewId={s.reviewId}
              p={p}
              busy={busy}
              save={(policy) => mutate({ kind: "policy", policy })}
            />
          )}
          {panel === "New request" && (
            <NewRequest
              p={p}
              entries={entries}
              busy={busy || paused}
              submit={submit}
              agent={active}
            />
          )}
          {panel === "Agent controls" && (
            <div className="col">
              <p>
                {state.stopped
                  ? "New requests will use the current rules. Old permissions stay revoked."
                  : "Stopping agents on " +
                    chain.label +
                    " cancels pending reviews and revokes passports and keys. Transactions already sent cannot be reversed."}
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={() => {
                  agent?.stop();
                  activate(undefined);
                  mutate({ kind: "emergency", stop: !state.stopped });
                }}
              >
                {state.stopped
                  ? "Restart agents"
                  : "Stop agents and revoke access"}
              </button>
            </div>
          )}
          {panel === "New read-only key" &&
            (oneTime ? (
              <div className="col">
                <p>
                  Copy this key now. Store it on your backend. It will not be
                  shown again.
                </p>
                <code>{oneTime}</code>
                <button className="primary" onClick={close}>
                  Done
                </button>
              </div>
            ) : (
              <form
                className="col"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const form = new FormData(ev.currentTarget);
                  void run(async () => {
                    const res = await send(
                      {
                        kind: "grant",
                        name: form.get("name"),
                        project: String(form.get("project")).trim(),
                        cap: units(n, String(form.get("cap"))),
                      },
                      s.revision,
                    );
                    reveal(res.token || "");
                  });
                }}
              >
                <label>
                  App name
                  <input name="name" maxLength={48} required />
                </label>
                <label>
                  Project
                  <input name="project" required maxLength={60} />
                </label>
                <label>
                  Maximum amount in test {chain.symbol}
                  <input name="cap" required inputMode="decimal" />
                </label>
                <button className="primary" disabled={busy}>
                  Issue read-only key
                </button>
              </form>
            ))}
          {panel === "Start agent session" && (
            <form
              className="col"
              onSubmit={(ev) => {
                ev.preventDefault();
                const cap = units(
                  n,
                  String(new FormData(ev.currentTarget).get("cap")),
                );
                void run(async () => {
                  const wallet = await (
                    await import("@/lib/wallet")
                  ).agentWallet(n, cap, p, entries[0]?.id || 0);
                  activate(wallet);
                  close();
                });
              }}
            >
              <p>
                For 15 minutes, new auto-approved requests sent from this tab
                can spend test {chain.symbol} without another prompt. Payments
                stop at the cap. Network fees are extra.
              </p>
              <label>
                Session cap up to {money(chain.max)}
                <input required name="cap" inputMode="decimal" />
              </label>
              <label className="check">
                <input type="checkbox" required />I understand that changing
                policy, switching networks, reloading or closing this tab
                destroys access to leftover tokens. I will use test tokens only.
              </label>
              <button className="primary" disabled={busy}>
                Enable and show funding address
              </button>
            </form>
          )}
          {panel.startsWith("Request #") && entry && (
            <div className="col">
              <div className="row">
                <h2>{money(entry.cents)}</h2>
                <span className="status-pill">{status(entry)}</span>
              </div>
              <div>
                <h3>{entry.item}</h3>
                <p>
                  {entry.project} · {date(entry.time)}
                </p>
              </div>
              <div>
                <p>Recipient on {chain.label}</p>
                <code>{entry.vendor}</code>
              </div>
              <p>{entry.reason}</p>
              {entry.firstApproval && <p>Owner approved · {entry.firstApproval.note} · {date(entry.firstApproval.time)}</p>}
              {entry.secondApproval && <p>Second approval · {entry.secondApproval.note} · {date(entry.secondApproval.time)}</p>}
              {entry.decision && !entry.secondApproval && (
                <p>
                  Decision · {entry.decision.note || entry.status} ·{" "}
                  {date(entry.decision.time)}
                </p>
              )}
              {entry.passports && (
                <Passports
                  issuer={s.issuer}
                  entry={entry}
                  epoch={state.epoch || 0}
                />
              )}
              {entry.status === "Pending" && (
                <>
                  <label>
                    {entry.tier === 2 && <p>{entry.firstApproval ? "Awaiting your second reviewer. Share your review ID from Policy." : p.reviewer ? "Your approval sends this to the second reviewer." : "Assign a reviewer under Policy and submit a new request."}</p>}
                    Review note
                    {entry.tier === 2 ? " (required to approve)" : ""}
                    <textarea
                      maxLength={300}
                      value={note}
                      onChange={(e) => editNote(e.target.value)}
                    />
                  </label>
                  {(entry.version !== p.version ||
                    time >= entry.time + 86400000) && (
                    <p>Approval expired. Submit a new request.</p>
                  )}
                  <div className="two">
                    {[false, true].map((approve) => (
                      <button
                        key={String(approve)}
                        className={approve ? "primary" : "secondary"}
                        disabled={
                          busy ||
                          (approve &&
                            (paused ||
                              entry.version !== p.version ||
                              time >= entry.time + 86400000 ||
                              (entry.tier === 2 && (!note.trim() || !p.reviewer || !!entry.firstApproval))))
                        }
                        onClick={() =>
                          mutate(
                            {
                              kind: "decide",
                              id: entry.id,
                              approve,
                              note: note.trim(),
                            },
                            () => editNote(""),
                          )
                        }
                      >
                        {approve ? entry.tier === 2 ? entry.firstApproval ? "Awaiting review" : "Approve first" : "Approve" : "Reject"}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {["Approved", "Auto-approved"].includes(entry.status) && (
                <>
                  {action(entry, "payment")}
                  {action(entry, "anchor")}
                </>
              )}
              {confirming.startsWith("#" + entry.id + " ") && (
                <p>{confirmError}</p>
              )}
              <button
                className="link"
                onClick={async () => {
                  const original = state.policies.find(
                    (v) => v.version === entry.version,
                  );
                  const valid =
                    original &&
                    entry.nonce &&
                    entry.proofs &&
                    (await verify(
                      entry,
                      original,
                      entry.nonce,
                      entry.proofs,
                      entry.prior,
                    )) &&
                    (await validPassports(
                      entry,
                      s.issuer,
                      state.epoch ?? 0,
                      Date.now(),
                    ));
                  fail(
                    valid
                      ? "All three signatures and passports are valid."
                      : "Signature or passport invalid, expired or revoked.",
                  );
                }}
              >
                <Check size={16} />
                Verify handoffs
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="sync-msg">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </main>
  );
}
