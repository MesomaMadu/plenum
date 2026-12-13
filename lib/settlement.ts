import type { z } from "zod";
import type { settlementCommands } from "./guard";
import {
  chains,
  type Network,
  usdc,
  transferData,
  rawAmount,
  validTx,
  address,
} from "./networks";
import {
  type Workspace,
  type Entry,
  type Intent,
  routeFor,
  verify,
  evaluate,
} from "./policy";
import { validPassports } from "./authority";
import { hexDigest } from "./db";

type Command = z.infer<(typeof settlementCommands)[number]>;
export class Unavailable extends Error {}
export class PaymentError extends Error {}
export const waitMessage =
  "Waiting for testnet confirmation. Do not send another payment.";
export async function rpc<T>(
  n: Network,
  method: string,
  params: unknown[] = [],
): Promise<T> {
  const url =
    {
      base: process.env.BASE_SEPOLIA_RPC,
      ethereum: process.env.ETH_SEPOLIA_RPC,
      solana: process.env.SOLANA_DEVNET_RPC,
    }[n] || chains[n].rpc;
  try {
    if (!url.startsWith("https://")) throw Error();
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10500),
    });
    if (!res.ok) throw Error();
    const json = await res.json();
    if (json.error || json.id !== 1 || !("result" in json)) throw Error();
    return json.result as T;
  } catch {
    throw new Unavailable(
      "Testnet unavailable. Retry when the connection improves.",
    );
  }
}
export async function head(n: Network) {
  const sol = n === "solana";
  const [id, latest] = await Promise.all([
    rpc<string>(n, sol ? "getGenesisHash" : "eth_chainId"),
    rpc<string | number>(
      n,
      sol ? "getSlot" : "eth_blockNumber",
      sol ? [{ commitment: "confirmed" }] : [],
    ),
  ]);
  const height = Number(latest);
  if (id !== chains[n].id || !Number.isSafeInteger(height) || height <= 0)
    throw new Unavailable("Could not confirm the test network.");
  return height;
}
const event =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const topic = (a: string) => "0x" + a.slice(2).padStart(64, "0");
type Receipt = {
  transactionHash: string;
  status: string;
  blockNumber: string;
  blockHash: string;
  logs: {
    address: string;
    topics: string[];
    data: string;
    removed?: boolean;
  }[];
};
type Tx = {
  from: string;
  to: string;
  input: string;
  value: string;
  hash: string;
  blockHash: string;
  chainId?: string;
};
const mismatch =
  "This transfer does not match the request. Check the network, sender, recipient and amount.";
type SolReceipt = {
  slot: number;
  blockTime: number;
  meta: { err: unknown; innerInstructions?: { instructions: unknown[] }[] };
  transaction: {
    signatures: string[];
    message: {
      accountKeys: { pubkey: string; signer: boolean }[];
      instructions: {
        programId: string;
        parsed?:
          | {
              type: string;
              info: { source: string; destination: string; lamports: number };
            }
          | string;
      }[];
    };
  };
};
function checkBlock(intent: Intent, block: number, time: number) {
  if (
    !Number.isSafeInteger(block) ||
    block <= intent.start ||
    !Number.isFinite(time) ||
    time * 1000 < intent.time - 30000 ||
    time * 1000 > intent.expires
  )
    throw new PaymentError("Transaction outside the authorized window.");
  return block;
}
export async function verifyReceipt(
  n: Network,
  e: Entry,
  intent: Intent,
  tx: string,
) {
  if (!validTx(n, tx)) throw new PaymentError("Invalid transaction ID.");
  const height = await head(n);
  if (n === "solana") {
    const result = await rpc<SolReceipt | null>(n, "getTransaction", [
      tx,
      {
        encoding: "jsonParsed",
        commitment: "finalized",
        maxSupportedTransactionVersion: 0,
      },
    ]);
    if (!result) throw new PaymentError(waitMessage);
    const msg = result.transaction.message;
    const instructions = msg.instructions.filter(
      (i) => i.programId !== "ComputeBudget111111111111111111111111111111",
    );
    const i = instructions[0],
      p = i?.parsed;
    if (
      !result.meta ||
      result.meta.err !== null ||
      result.transaction.signatures[0] !== tx ||
      !msg.accountKeys[0]?.signer ||
      msg.accountKeys[0].pubkey !== intent.sender ||
      instructions.length !== 1 ||
      result.meta.innerInstructions?.some((x) => x.instructions.length)
    )
      throw new PaymentError(mismatch);
    if (intent.commitment) {
      if (
        i.programId !== "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr" ||
        p !== intent.commitment
      )
        throw new PaymentError(mismatch);
    } else if (
      i.programId !== "11111111111111111111111111111111" ||
      !p ||
      typeof p === "string" ||
      p.type !== "transfer" ||
      p.info.source !== intent.sender ||
      p.info.destination !== e.vendor ||
      p.info.lamports !== Number(rawAmount(n, e.cents))
    )
      throw new PaymentError(mismatch);
    return checkBlock(intent, result.slot, result.blockTime);
  }
  const [r, t] = await Promise.all([
    rpc<Receipt | null>(n, "eth_getTransactionReceipt", [tx]),
    rpc<Tx | null>(n, "eth_getTransactionByHash", [tx]),
  ]);
  if (!r || !t || height < Number(r.blockNumber) + 1)
    throw new PaymentError(waitMessage);
  if (r.status !== "0x1")
    throw new PaymentError(
      "The transaction failed on-chain. Check it in the explorer.",
    );
  if (
    r.transactionHash !== tx ||
    t.hash !== tx ||
    r.blockHash !== t.blockHash ||
    !t.blockHash ||
    (t.chainId && t.chainId !== chains[n].id) ||
    t.from?.toLowerCase() !== intent.sender
  )
    throw new PaymentError(mismatch);
  const to = t.to?.toLowerCase();
  if (intent.commitment) {
    if (
      to !== intent.sender ||
      BigInt(t.value) !== 0n ||
      t.input !== intent.commitment
    )
      throw new PaymentError(mismatch);
  } else if (n === "base") {
    if (
      to !== usdc ||
      BigInt(t.value) !== 0n ||
      t.input !== transferData(e.vendor, e.cents) ||
      !r.logs.some(
        (l) =>
          !l.removed &&
          l.address.toLowerCase() === usdc &&
          l.topics.length === 3 &&
          l.topics[0] === event &&
          l.topics[1] === topic(intent.sender) &&
          l.topics[2] === topic(e.vendor) &&
          BigInt(l.data) === rawAmount(n, e.cents),
      )
    )
      throw new PaymentError(mismatch);
  } else if (
    to !== e.vendor ||
    BigInt(t.value) !== rawAmount(n, e.cents) ||
    t.input !== "0x"
  )
    throw new PaymentError(mismatch);
  const b = await rpc<{ hash: string; timestamp: string }>(
    n,
    "eth_getBlockByNumber",
    [r.blockNumber, false],
  );
  if (b?.hash !== r.blockHash) throw new PaymentError(waitMessage);
  return checkBlock(intent, Number(r.blockNumber), Number(b.timestamp));
}
export async function settle(
  state: Workspace,
  c: Command,
  issuer: string,
  now: number,
) {
  const p = state.policies[0],
    n = p.network,
    e = state.entries.find((x) => x.id === c.id);
  if (!e || !["Approved", "Auto-approved"].includes(e.status))
    throw new PaymentError("An approved request is required.");
  const target = e[c.mode];
  if (target?.confirmed) throw new PaymentError("Already confirmed.");
  if (c.kind === "reserve") {
    const origin = state.policies.find((x) => x.version === e.version);
    if (target) throw new PaymentError("Finish the open transaction first.");
    if (
      !c.sender ||
      address(n, c.sender) !== c.sender ||
      (c.mode === "payment" && e.vendor === c.sender)
    )
      throw new PaymentError(
        "Choose a valid sender different from the recipient.",
      );
    const current = routeFor(state.entries, e, p, now, e.id);
    const issued = origin && evaluate(e, origin, e.prior);
    const consistent =
      issued &&
      issued.tier === e.tier &&
      (e.status === "Auto-approved"
        ? issued.status === "Auto-approved"
        : issued.status === "Pending" && !!e.decision);
    if (
      !origin ||
      !consistent ||
      p.version !== e.version ||
      state.stopped ||
      !p.enabled ||
      current.status === "Blocked" ||
      !e.proofs ||
      !e.nonce ||
      !(await verify(e, origin, e.nonce, e.proofs, e.prior)) ||
      !(await validPassports(e, issuer, state.epoch ?? 0, now))
    )
      throw new PaymentError(
        "Approval expired or policy changed. Submit a new request.",
      );
    if (
      c.automatic &&
      (c.mode !== "payment" ||
        e.status !== "Auto-approved" ||
        e.cents > chains[n].max)
    )
      throw new PaymentError("Outside automatic spending limits.");
    e[c.mode] = {
      sender: c.sender,
      start: await head(n),
      time: now,
      expires: Math.min(e.time + 86400000, now + 15 * 60000),
      automatic: c.automatic,
      ...(c.mode === "anchor"
        ? {
            commitment:
              "0x" +
              (await hexDigest(
                JSON.stringify([
                  "plenum/approval/v1",
                  n,
                  issuer,
                  e.nonce,
                  e.proofs,
                  e.status,
                  e.decision?.time,
                  e.decision?.note,
                ]),
              )),
          }
        : {}),
    };
  } else {
    if (!target) throw new PaymentError("No open transaction.");
    if (c.kind === "cancel") {
      if (target.submitted || (target.automatic && target.expires > now))
        throw new PaymentError("Check your transaction before retrying.");
      delete e[c.mode];
    } else {
      if (!validTx(n, c.tx)) throw new PaymentError("Invalid transaction ID.");
      if (c.kind === "submitted") {
        if (target.submitted) throw new PaymentError("Already broadcast.");
        target.submitted = c.tx;
      } else {
        const block = await verifyReceipt(n, e, target, c.tx);
        Object.assign(target, {
          tx: c.tx,
          block,
          confirmed: now,
          submitted: c.tx,
          hash: "0x" + (await hexDigest(n + ":" + c.tx)),
        });
      }
    }
  }
  if (c.kind !== "submitted")
    (state.events ??= []).unshift({
      time: now,
      label:
        "#" +
        e.id +
        " · " +
        (c.mode === "anchor" ? "Approval record" : "Payment") +
        " " +
        { reserve: "started", cancel: "cancelled", confirm: "confirmed" }[
          c.kind
        ],
    });
}
