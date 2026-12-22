import type { z } from "zod";
import type { settlementCommands } from "./guard";
import {
  chains,
  type Network,
  usdc,
  displayRaw,
  rawAmount,
  validTx,
  address,
} from "./networks";
import {
  type Workspace,
  type Entry,
  type Intent,
  type PaymentReceipt,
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
async function readTransfer(n: Network, intent: Intent, tx: string) {
  if (!validTx(n, tx)) throw new PaymentError("Invalid transaction ID.");
  const height = await head(n);
  let amount = 0n,
    recipient = "";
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
      !Number.isSafeInteger(p.info.lamports) ||
      p.info.lamports <= 0 ||
      !address(n, p.info.destination)
    )
      throw new PaymentError(mismatch);
    else {
      amount = BigInt(p.info.lamports);
      recipient = p.info.destination;
    }
    return {
      block: checkBlock(intent, result.slot, result.blockTime),
      amount,
      recipient,
    };
  }
  const [r, t] = await Promise.all([
    rpc<Receipt | null>(n, "eth_getTransactionReceipt", [tx]),
    rpc<Tx | null>(n, "eth_getTransactionByHash", [tx]),
  ]);
  if (!r || !t || height < Number(r.blockNumber) + 1)
    throw new PaymentError(waitMessage);
  const destination = t.to?.toLowerCase();
  const bundled =
    n === "base" &&
    !intent.commitment &&
    [
      "0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789",
      "0x0000000071727de22e5e9d8baf0edac6f37da032",
      "0x4337084d9e255ff0702461cf8895ce9e3b5ff108",
      "0x433709009b8330fda32311df1c2afa402ed8d009",
    ].includes(destination || "");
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
    (!bundled && t.from?.toLowerCase() !== intent.sender)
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
  } else if (bundled) {
    // A bundler submits the outer transaction. Count only a successful,
    // unambiguous single operation and one USDC transfer by this account.
    const operations = r.logs.filter(
      (l) =>
        !l.removed &&
        l.address.toLowerCase() === destination &&
        l.topics[0] ===
          "0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f",
    );
    const transfers = r.logs.filter(
      (l) =>
        !l.removed &&
        l.address.toLowerCase() === usdc &&
        l.topics[0] === event &&
        l.topics[1] === topic(intent.sender),
    );
    const op = operations[0],
      log = transfers[0];
    if (
      operations.length !== 1 ||
      op.topics.length !== 4 ||
      op.topics[2] !== topic(intent.sender) ||
      !/^0x[a-f0-9]{64}0{63}1[a-f0-9]{128}$/.test(op.data) ||
      transfers.length !== 1 ||
      r.logs.indexOf(log) > r.logs.indexOf(op) ||
      log.topics.length !== 3 ||
      !/^0x0{24}[a-f0-9]{40}$/.test(log.topics[2]) ||
      !/^0x[a-f0-9]{64}$/.test(log.data)
    )
      throw new PaymentError(mismatch);
    recipient = address(n, "0x" + log.topics[2].slice(-40));
    amount = BigInt(log.data);
    if (!recipient || amount <= 0n) throw new PaymentError(mismatch);
  } else if (n === "base") {
    // Decode only a canonical direct transfer and corroborate it with the contract log.
    const call = /^0xa9059cbb0{24}([a-f0-9]{40})([a-f0-9]{64})$/.exec(t.input);
    if (!call) throw new PaymentError(mismatch);
    recipient = address(n, "0x" + call[1]);
    amount = BigInt("0x" + call[2]);
    if (
      to !== usdc ||
      BigInt(t.value) !== 0n ||
      !recipient ||
      amount <= 0n ||
      !r.logs.some(
        (l) =>
          !l.removed &&
          l.address.toLowerCase() === usdc &&
          l.topics.length === 3 &&
          l.topics[0] === event &&
          l.topics[1] === topic(intent.sender) &&
          l.topics[2] === topic(recipient) &&
          BigInt(l.data) === amount,
      )
    )
      throw new PaymentError(mismatch);
  } else {
    recipient = address(n, to || "");
    amount = BigInt(t.value);
    if (!recipient || amount <= 0n || t.input !== "0x")
      throw new PaymentError(mismatch);
  }
  const b = await rpc<{ hash: string; timestamp: string }>(
    n,
    "eth_getBlockByNumber",
    [r.blockNumber, false],
  );
  if (b?.hash !== r.blockHash) throw new PaymentError(waitMessage);
  return {
    block: checkBlock(intent, Number(r.blockNumber), Number(b.timestamp)),
    amount,
    recipient,
  };
}
export async function verifyReceipt(
  n: Network,
  e: Entry,
  intent: Intent,
  tx: string,
) {
  const transfer = await readTransfer(n, intent, tx);
  if (
    !intent.commitment &&
    (transfer.recipient !== e.vendor ||
      transfer.amount !== rawAmount(n, e.cents))
  )
    throw new PaymentError(mismatch);
  return transfer.block;
}
export function reconcile(
  n: Network,
  e: Entry,
  payment: Intent,
  receipts: PaymentReceipt[],
  now: number,
  review?: { time: number; note: string },
) {
  const expected = rawAmount(n, e.cents);
  const matching = receipts.filter((r) => r.recipient === e.vendor);
  const total = matching.reduce((sum, r) => sum + BigInt(r.amount), 0n);
  const balance = expected - total;
  const wrong = receipts.some((r) => r.recipient !== e.vendor && !r.reviewed);
  const status = wrong
    ? "Wrong recipient"
    : matching.some((r) => r.duplicate)
      ? "Possible duplicate"
      : balance < 0n
        ? "Overpaid"
        : balance > 0n
          ? "Underpaid"
          : "Paid";
  const unit = rawAmount(n, 1);
  payment.reconciliation = {
    status,
    total: String(total),
    balance: String(balance),
    updated: receipts.at(-1)!.time,
    reserved: Math.min(
      Number.MAX_SAFE_INTEGER,
      Number((total + unit - 1n) / unit),
    ),
    review,
  };
  payment.receipts = receipts;
  const last = matching.at(-1);
  if (status === "Paid" && last) {
    payment.confirmed = now;
    payment.tx = last.tx;
    payment.block = last.block;
    payment.hash = last.hash;
  } else {
    delete payment.confirmed;
    delete payment.tx;
    delete payment.block;
    delete payment.hash;
  }
  return status;
}

export async function recordTransfer(
  state: Workspace,
  n: Network,
  e: Entry,
  payment: Intent,
  tx: string,
  now: number,
) {
  const receipts = [...(payment.receipts ?? [])];
  const expected = rawAmount(n, e.cents);
  // Preserve exact matches from before multiple receipts were supported.
  if (
    !receipts.length &&
    payment.confirmed &&
    payment.hash &&
    payment.tx &&
    payment.block
  )
    receipts.push({
      tx: payment.tx,
      hash: payment.hash,
      block: payment.block,
      recipient: e.vendor,
      amount: String(expected),
      time: payment.confirmed,
    });
  if (receipts.some((r) => r.tx === tx))
    throw new PaymentError(
      "Already confirmed or recorded. Duplicate receipt ignored.",
    );
  const used = state.entries.find(
    (other) =>
      other.id !== e.id &&
      (other.payment?.tx === tx ||
        other.payment?.receipts?.some(
          (r) => r.tx === tx && r.recipient === other.vendor,
        )),
  );
  if (used)
    throw new PaymentError(
      "Duplicate receipt. Already credited to request #" +
        used.id +
        ". Review both requests.",
    );
  if (
    (payment.watching && payment.watching !== tx) ||
    (payment.submitted && !payment.confirmed && payment.submitted !== tx)
  )
    throw new PaymentError("Check the pending transaction first.");
  const { block, amount, recipient } = await readTransfer(n, payment, tx);
  const prior = BigInt(
    payment.reconciliation?.total ?? (payment.confirmed ? expected : 0n),
  );
  const duplicate = recipient === e.vendor && prior >= expected;
  const hash = "0x" + (await hexDigest(n + ":" + tx));
  receipts.push({
    tx,
    hash,
    block,
    amount: String(amount),
    recipient,
    time: now,
    duplicate,
  });
  delete payment.submitted;
  delete payment.watching;
  const status = reconcile(n, e, payment, receipts, now);
  (state.events ??= []).unshift({
    time: now,
    label:
      "#" +
      e.id +
      " · " +
      status +
      " · " +
      displayRaw(n, String(amount)) +
      " · " +
      tx,
  });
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
  if (
    target?.confirmed &&
    !(c.mode === "payment" && (c.kind === "confirm" || c.kind === "stopWatch"))
  )
    throw new PaymentError("Already confirmed.");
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
      (Math.max(current.tier, e.tier) === 2 &&
        (!p.reviewer || !e.firstApproval || !e.secondApproval ||
         e.secondApproval.by !== p.reviewer || e.firstApproval.by === p.reviewer)) ||
      state.frozen?.includes(e.vendor) ||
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
    if (c.kind === "stopWatch") {
      if (!target.watching) throw new PaymentError("No pending receipt.");
      (state.events ??= []).unshift({
        time: now,
        label: "#" + e.id + " · Stopped checking · " + target.watching,
      });
      delete target.watching;
      return;
    }
    if (c.kind === "reviewPayment") {
      if (
        !target.receipts?.length ||
        !target.reconciliation ||
        target.reconciliation.review
      )
        throw new PaymentError("No open review.");
      for (const r of target.receipts)
        if (r.recipient !== e.vendor) r.reviewed = true;
      const status = reconcile(n, e, target, target.receipts, now, {
        time: now,
        note: c.note,
      });
      (state.events ??= []).unshift({
        time: now,
        label: "#" + e.id + " · Owner review · " + status + " · " + c.note,
      });
      return;
    }
    if (c.kind === "cancel") {
      if (
        target.receipts?.length ||
        target.watching ||
        target.submitted ||
        (target.automatic && target.expires > now)
      )
        throw new PaymentError("Check your transaction before retrying.");
      delete e[c.mode];
    } else {
      if (!validTx(n, c.tx)) throw new PaymentError("Invalid transaction ID.");
      if (c.kind === "submitted") {
        if (target.submitted || target.watching || target.receipts?.length)
          throw new PaymentError("Already broadcast.");
        target.submitted = c.tx;
      } else if (c.mode === "payment") {
        return recordTransfer(state, n, e, target, c.tx, now);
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
