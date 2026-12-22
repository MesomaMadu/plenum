"use client";
import { useState, useEffect } from "react";
import type { Entry } from "@/lib/policy";
import type { Wallet } from "@/lib/wallet";
import {
  chains,
  displayRaw,
  explorer,
  short,
  usdc,
  type Network,
} from "@/lib/networks";
export type WalletSet = {
  accounts: Partial<Record<Network, Wallet>>;
  manage: () => Promise<void>;
  disabled: boolean;
  label: string;
  message: string;
};
export async function getBalance(
  n: Network,
  sender: string,
  signal: AbortSignal,
) {
  const [method, params] =
    n === "base"
      ? [
          "eth_call",
          [
            {
              to: usdc,
              data: "0x70a08231" + sender.slice(2).padStart(64, "0"),
            },
            "latest",
          ],
        ]
      : n === "ethereum"
        ? ["eth_getBalance", [sender, "latest"]]
        : ["getBalance", [sender, { commitment: "finalized" }]];
  const res = await fetch(chains[n].rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal,
    redirect: "error",
    cache: "no-store",
  });
  if (!res.ok) throw Error();
  const data = await res.json();
  if (data.error || data.id !== 1) throw Error();
  const raw = n === "solana" ? data.result?.value : data.result;
  if (
    n === "solana"
      ? !Number.isSafeInteger(raw) || raw < 0
      : typeof raw !== "string" || !/^0x[0-9a-f]+$/i.test(raw)
  )
    throw Error();
  return displayRaw(n, String(BigInt(raw)));
}
export function WalletPanel({
  wallets,
  n,
  entries,
}: {
  wallets: WalletSet;
  n: Network;
  entries: Entry[];
}) {
  const sender = wallets.accounts[n]?.sender;
  const [balance, set] = useState("Loading…"),
    [seq, bump] = useState(0);
  const history = entries
    .flatMap((e) => {
      const p = e.payment;
      if (!p || !sender || p.sender !== sender) return [];
      const receipts =
        p.receipts ??
        (p.tx
          ? [{ tx: p.tx, time: p.confirmed ?? 0, recipient: e.vendor }]
          : []);
      return receipts.map((r) => ({ ...r, item: e.item, id: e.id }));
    })
    .sort((a, b) => b.time - a.time);
  const latest = history[0]?.tx;
  useEffect(() => {
    if (!sender) return;
    const abort = new AbortController();
    async function load() {
      try {
        const v = await getBalance(
          n,
          sender!,
          AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]),
        );
        if (!abort.signal.aborted) set(v);
      } catch {
        if (!abort.signal.aborted) set("Balance unavailable");
      }
    }
    void load();
    return () => abort.abort();
  }, [sender, n, latest, seq]);
  return (
    <details className="wallet-details">
      <summary>
        {n === "base" ? "Smart wallet" : "Embedded wallet"} ·{" "}
        {sender ? short(sender) + " · " + balance : "Awaiting setup"}
      </summary>
      {sender ? (
        <>
          <p>
            {chains[n].label} · {sender}
          </p>
          {n === "base" && <p>Use Base Sepolia test USDC only. Without gas sponsorship, this smart wallet also needs Base Sepolia test ETH.</p>}
          <button className="link" onClick={() => bump((x) => x + 1)}>
            Refresh balance
          </button>
          <h3>Verified Plenum transfers</h3>
          {history.length === 0 && (
            <p>No verified payments from this address.</p>
          )}
          {history.map((r) => (
            <p key={r.tx}>
              <a href={explorer(n, r.tx)} target="_blank" rel="noreferrer">
                #{r.id} · {r.item} · {short(r.tx)}
              </a>{" "}
              → {short(r.recipient)}{" "}
              {"amount" in r && typeof r.amount === "string"
                ? displayRaw(n, r.amount)
                : ""}
            </p>
          ))}
        </>
      ) : (
        <p>
          Waiting for Privy. If the wallet stays unavailable, check your account
          and network settings. External payments remain available.
        </p>
      )}
      <button
        className="link"
        disabled={wallets.disabled}
        onClick={wallets.manage}
      >
        {wallets.label}
      </button>
      <p role="status">{wallets.message}</p>
    </details>
  );
}
