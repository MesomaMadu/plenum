import { chains, usdc, displayRaw, rawAmount, validTx, address } from "./networks.js";
export async function hexDigest(value) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
    ),
    (n) => n.toString(16).padStart(2, "0")
  ).join("");
}
export class Unavailable extends Error {
}
export class PaymentError extends Error {
}
export const waitMessage = "Waiting for testnet confirmation. Do not send another payment.";
export async function rpc(n, method, params = []) {
  const url = chains[n].rpc;
  try {
    if (!url.startsWith("https://")) throw Error();
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10500)
    });
    if (!res.ok) throw Error();
    const json = await res.json();
    if (json.error || json.id !== 1 || !("result" in json)) throw Error();
    return json.result;
  } catch {
    throw new Unavailable(
      "Testnet unavailable. Retry when the connection improves."
    );
  }
}
export async function head(n) {
  const sol = n === "solana";
  const [id, latest] = await Promise.all([
    rpc(n, sol ? "getGenesisHash" : "eth_chainId"),
    rpc(
      n,
      sol ? "getSlot" : "eth_blockNumber",
      sol ? [{ commitment: "confirmed" }] : []
    )
  ]);
  const height = Number(latest);
  if (id !== chains[n].id || !Number.isSafeInteger(height) || height <= 0)
    throw new Unavailable("Could not confirm the test network.");
  return height;
}
const event = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const topic = (a) => "0x" + a.slice(2).padStart(64, "0");
const mismatch = "This transfer does not match the request. Check the network, sender, recipient and amount.";
function checkBlock(intent, block, time) {
  if (!Number.isSafeInteger(block) || block <= intent.start || !Number.isFinite(time) || time * 1e3 < intent.time - 3e4 || time * 1e3 > intent.expires)
    throw new PaymentError("Transaction outside the authorized window.");
  return block;
}
async function readTransfer(n, intent, tx) {
  if (!validTx(n, tx)) throw new PaymentError("Invalid transaction ID.");
  const height = await head(n);
  let amount = 0n, recipient = "";
  if (n === "solana") {
    const result = await rpc(n, "getTransaction", [
      tx,
      {
        encoding: "jsonParsed",
        commitment: "finalized",
        maxSupportedTransactionVersion: 0
      }
    ]);
    if (!result) throw new PaymentError(waitMessage);
    const msg = result.transaction.message;
    const instructions = msg.instructions.filter(
      (i2) => i2.programId !== "ComputeBudget111111111111111111111111111111"
    );
    const i = instructions[0], p = i?.parsed;
    if (!result.meta || result.meta.err !== null || result.transaction.signatures[0] !== tx || !msg.accountKeys[0]?.signer || msg.accountKeys[0].pubkey !== intent.sender || instructions.length !== 1 || result.meta.innerInstructions?.some((x) => x.instructions.length))
      throw new PaymentError(mismatch);
    if (intent.commitment) {
      if (i.programId !== "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr" || p !== intent.commitment)
        throw new PaymentError(mismatch);
    } else if (i.programId !== "11111111111111111111111111111111" || !p || typeof p === "string" || p.type !== "transfer" || p.info.source !== intent.sender || !Number.isSafeInteger(p.info.lamports) || p.info.lamports <= 0 || !address(n, p.info.destination))
      throw new PaymentError(mismatch);
    else {
      amount = BigInt(p.info.lamports);
      recipient = p.info.destination;
    }
    return {
      block: checkBlock(intent, result.slot, result.blockTime),
      amount,
      recipient
    };
  }
  const [r, t] = await Promise.all([
    rpc(n, "eth_getTransactionReceipt", [tx]),
    rpc(n, "eth_getTransactionByHash", [tx])
  ]);
  if (!r || !t || height < Number(r.blockNumber) + 1)
    throw new PaymentError(waitMessage);
  const destination=t.to?.toLowerCase();
  const bundled=n==="base"&&!intent.commitment&&[
    "0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789",
    "0x0000000071727de22e5e9d8baf0edac6f37da032",
    "0x4337084d9e255ff0702461cf8895ce9e3b5ff108",
    "0x433709009b8330fda32311df1c2afa402ed8d009"
  ].includes(destination||"");
  if (r.status !== "0x1")
    throw new PaymentError(
      "The transaction failed on-chain. Check it in the explorer."
    );
  if (r.transactionHash !== tx || t.hash !== tx || r.blockHash !== t.blockHash || !t.blockHash || t.chainId && t.chainId !== chains[n].id || (!bundled && t.from?.toLowerCase() !== intent.sender))
    throw new PaymentError(mismatch);
  const to = t.to?.toLowerCase();
  if (intent.commitment) {
    if (to !== intent.sender || BigInt(t.value) !== 0n || t.input !== intent.commitment)
      throw new PaymentError(mismatch);
  } else if(bundled){
    // A bundler submits the outer transaction. Count only a successful,
    // unambiguous single operation and one USDC transfer by this account.
    const operations=r.logs.filter(l=>!l.removed&&l.address.toLowerCase()===destination&&l.topics[0]==="0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f");
    const transfers=r.logs.filter(l=>!l.removed&&l.address.toLowerCase()===usdc&&l.topics[0]===event&&l.topics[1]===topic(intent.sender));
    const op=operations[0],log=transfers[0];
    if(operations.length!==1||op.topics.length!==4||op.topics[2]!==topic(intent.sender)||
       !/^0x[a-f0-9]{64}0{63}1[a-f0-9]{128}$/.test(op.data)||
       transfers.length!==1||r.logs.indexOf(log)>r.logs.indexOf(op)||log.topics.length!==3||
       !/^0x0{24}[a-f0-9]{40}$/.test(log.topics[2])||!/^0x[a-f0-9]{64}$/.test(log.data))throw new PaymentError(mismatch);
    recipient=address(n,"0x"+log.topics[2].slice(-40));
    amount=BigInt(log.data);
    if(!recipient||amount<=0n)throw new PaymentError(mismatch);
  } else if (n === "base") {
    const call = /^0xa9059cbb0{24}([a-f0-9]{40})([a-f0-9]{64})$/.exec(t.input);
    if (!call) throw new PaymentError(mismatch);
    recipient = address(n, "0x" + call[1]);
    amount = BigInt("0x" + call[2]);
    if (to !== usdc || BigInt(t.value) !== 0n || !recipient || amount <= 0n || !r.logs.some(
      (l) => !l.removed && l.address.toLowerCase() === usdc && l.topics.length === 3 && l.topics[0] === event && l.topics[1] === topic(intent.sender) && l.topics[2] === topic(recipient) && BigInt(l.data) === amount
    ))
      throw new PaymentError(mismatch);
  } else {
    recipient = address(n, to || "");
    amount = BigInt(t.value);
    if (!recipient || amount <= 0n || t.input !== "0x")
      throw new PaymentError(mismatch);
  }
  const b = await rpc(
    n,
    "eth_getBlockByNumber",
    [r.blockNumber, false]
  );
  if (b?.hash !== r.blockHash) throw new PaymentError(waitMessage);
  return {
    block: checkBlock(intent, Number(r.blockNumber), Number(b.timestamp)),
    amount,
    recipient
  };
}
export function reconcile(n, e, payment, receipts, now, review) {
  const expected = rawAmount(n, e.cents);
  const matching = receipts.filter((r) => r.recipient === e.vendor);
  const total = matching.reduce((sum, r) => sum + BigInt(r.amount), 0n);
  const balance = expected - total;
  const wrong = receipts.some((r) => r.recipient !== e.vendor && !r.reviewed);
  const status = wrong ? "Wrong recipient" : matching.some((r) => r.duplicate) ? "Possible duplicate" : balance < 0n ? "Overpaid" : balance > 0n ? "Underpaid" : "Paid";
  const unit = rawAmount(n, 1);
  payment.reconciliation = {
    status,
    total: String(total),
    balance: String(balance),
    updated: receipts.at(-1).time,
    reserved: Math.min(
      Number.MAX_SAFE_INTEGER,
      Number((total + unit - 1n) / unit)
    ),
    review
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
export async function recordTransfer(state, n, e, payment, tx, now) {
  const receipts = [...payment.receipts ?? []];
  const expected = rawAmount(n, e.cents);
  if (!receipts.length && payment.confirmed && payment.hash && payment.tx && payment.block)
    receipts.push({
      tx: payment.tx,
      hash: payment.hash,
      block: payment.block,
      recipient: e.vendor,
      amount: String(expected),
      time: payment.confirmed
    });
  if (receipts.some((r) => r.tx === tx))
    throw new PaymentError(
      "Already confirmed or recorded. Duplicate receipt ignored."
    );
  const used = state.entries.find(
    (other) => other.id !== e.id && (other.payment?.tx === tx || other.payment?.receipts?.some(
      (r) => r.tx === tx && r.recipient === other.vendor
    ))
  );
  if (used)
    throw new PaymentError(
      "Duplicate receipt. Already credited to request #" + used.id + ". Review both requests."
    );
  if (payment.watching && payment.watching !== tx || payment.submitted && !payment.confirmed && payment.submitted !== tx)
    throw new PaymentError("Check the pending transaction first.");
  const { block, amount, recipient } = await readTransfer(n, payment, tx);
  const prior = BigInt(
    payment.reconciliation?.total ?? (payment.confirmed ? expected : 0n)
  );
  const duplicate = recipient === e.vendor && prior >= expected;
  const hash = "0x" + await hexDigest(n + ":" + tx);
  receipts.push({
    tx,
    hash,
    block,
    amount: String(amount),
    recipient,
    time: now,
    duplicate
  });
  delete payment.submitted;
  delete payment.watching;
  const status = reconcile(n, e, payment, receipts, now);
  (state.events ??= []).unshift({
    time: now,
    label: "#" + e.id + " \xB7 " + status + " \xB7 " + displayRaw(n, String(amount)) + " \xB7 " + tx
  });
}
