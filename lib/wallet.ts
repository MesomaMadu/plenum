import { base58 } from "@scure/base";
import { getWallets } from "@wallet-standard/app";
import type { StandardConnectFeature } from "@wallet-standard/features";
import type { SolanaSignAndSendTransactionFeature } from "@solana/wallet-standard-features";
import {
  address,
  chains,
  rawAmount,
  transferData,
  usdc,
  type Network,
} from "./networks";
import type { Entry, Intent, Policy } from "./policy";

type Hex = `0x${string}`;
export type Wallet = {
  sender: string;
  send: (e: Entry, intent: Intent) => Promise<string>;
};
type Evm = {
  request: (input: { method: string; params?: unknown[] }) => Promise<unknown>;
};
type Transfer = { to: Hex; data: Hex; value: bigint };
export function evmTransfer(n: Network, e: Entry, it: Intent): Transfer {
  if (n === "solana") throw Error();
  if (it.commitment)
    return { to: it.sender as Hex, value: 0n, data: it.commitment as Hex };
  if (n === "base")
    return {
      to: usdc,
      data: transferData(e.vendor, e.cents) as Hex,
      value: 0n,
    };
  return { to: e.vendor as Hex, data: "0x", value: rawAmount(n, e.cents) };
}
async function solRpc<T>(method: string, params: unknown[] = []) {
  const response = await fetch(chains.solana.rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  const body = await response.json();
  if (!response.ok || body.error || !body.result)
    throw Error("Solana devnet unavailable");
  return body.result as T;
}
// A single legacy System Program transfer or a single SPL Memo. All counts are <128.
export function solMessage(sender: string, e: Entry, it: Intent, hash: string) {
  const memo = it.commitment;
  const keys = [
    sender,
    ...(memo ? [] : [e.vendor]),
    memo
      ? "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
      : "11111111111111111111111111111111",
  ].map((k) => base58.decode(k));
  const block = base58.decode(hash);
  if (block.length !== 32 || !keys.every((k) => k.length === 32))
    throw Error("Invalid Solana key");
  const data = memo ? new TextEncoder().encode(memo) : new Uint8Array(12);
  if (!memo) {
    const view = new DataView(data.buffer);
    view.setUint32(0, 2, true);
    view.setBigUint64(4, rawAmount("solana", e.cents), true);
  }
  return new Uint8Array([
    1,
    0,
    1,
    keys.length,
    ...keys.flatMap((k) => Array.from(k)),
    ...block,
    1,
    keys.length - 1,
    ...(memo ? [0] : [2, 0, 1]),
    data.length,
    ...data,
  ]);
}
export async function solTx(sender: string, e: Entry, it: Intent) {
  const [genesis, latest] = await Promise.all([
    solRpc<string>("getGenesisHash"),
    solRpc<{ value: { blockhash: string } }>("getLatestBlockhash", [
      { commitment: "confirmed" },
    ]),
  ]);
  if (genesis !== chains.solana.id) throw Error("Wrong cluster.");
  return solMessage(sender, e, it, latest.value.blockhash);
}
export async function connect(n: Network): Promise<Wallet> {
  if (n === "solana") {
    const w = getWallets()
      .get()
      .find(
        (w) =>
          w.chains.includes("solana:devnet") &&
          w.features["standard:connect"] &&
          w.features["solana:signAndSendTransaction"],
      );
    if (!w)
      throw Error(
        "Open Plenum in a browser with a Solana devnet wallet, or use an external payment.",
      );
    const f = w.features as StandardConnectFeature &
      SolanaSignAndSendTransactionFeature;
    const { accounts } = await f["standard:connect"].connect();
    const account = accounts.find((a) => a.chains.includes("solana:devnet"));
    if (!account) throw Error("Choose a Solana devnet account.");
    return {
      sender: account.address,
      async send(e, it) {
        const msg = await solTx(account.address, e, it);
        const [result] = await f[
          "solana:signAndSendTransaction"
        ].signAndSendTransaction({
          account,
          chain: "solana:devnet",
          transaction: new Uint8Array([1, ...new Uint8Array(64), ...msg]),
        });
        return base58.encode(result.signature);
      },
    };
  }
  const wallet = (window as Window & { ethereum?: Evm }).ethereum;
  if (!wallet)
    throw Error(
      "Open Plenum in a browser with an Ethereum wallet, or use an external payment.",
    );
  const chainId = chains[n].id;
  const accounts = (await wallet.request({
    method: "eth_requestAccounts",
  })) as string[];
  const sender = address(n, accounts[0] || "");
  if (!sender) throw Error("No wallet selected.");
  if ((await wallet.request({ method: "eth_chainId" })) !== chainId)
    await wallet.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId }],
    });
  return {
    sender,
    async send(e, it) {
      if ((await wallet.request({ method: "eth_chainId" })) !== chainId)
        throw Error("Wrong testnet.");
      const { to, value, data } = evmTransfer(n, e, it);
      return (await wallet.request({
        method: "eth_sendTransaction",
        params: [
          { from: sender, chainId, to, value: "0x" + value.toString(16), data },
        ],
      })) as string;
    },
  };
}
export type AgentWallet = Wallet & {
  expires: number;
  remaining: () => number;
  stop: () => void;
  policy: number;
  after: number;
  network: Network;
};
// Ephemeral, non-custodial test-only session. No user keys or seed phrases are accepted.
// Deduct before signing, even on an ambiguous transport failure. No automatic retries.
export async function agentWallet(
  n: Network,
  budget: number,
  rules: Policy,
  after: number,
): Promise<AgentWallet> {
  const expires = Date.now() + 15 * 60_000;
  if (
    !rules.enabled ||
    rules.network !== n ||
    !rules.auto ||
    !rules.trusted.length
  )
    throw Error("Configure a spending policy first.");
  const { version: policy, auto } = rules;
  const trusted = new Set(rules.trusted);
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > chains[n].max)
    throw Error("Invalid session cap.");
  let left = budget;
  let sender: string;
  let sign: Wallet["send"] | undefined;
  const fresh = () => {
    if (!sign || Date.now() >= expires) throw Error("Session ended.");
  };
  if (n === "solana") {
    const pair = (await crypto.subtle.generateKey("Ed25519", false, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    sender = base58.encode(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    );
    sign = async (e, it) => {
      const msg = await solTx(sender, e, it);
      fresh();
      const sig = new Uint8Array(
        await crypto.subtle.sign("Ed25519", pair.privateKey, msg),
      );
      const bytes = new Uint8Array([1, ...sig, ...msg]);
      fresh();
      const tx = await solRpc<string>("sendTransaction", [
        btoa(String.fromCharCode(...bytes)),
        { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 0 },
      ]);
      if (tx !== base58.encode(sig)) throw Error("Signature mismatch.");
      return tx;
    };
  } else {
    const [
      { privateKeyToAccount, generatePrivateKey },
      { createPublicClient, http },
      { baseSepolia, sepolia },
    ] = await Promise.all([
      import("viem/accounts"),
      import("viem"),
      import("viem/chains"),
    ]);
    const account = privateKeyToAccount(generatePrivateKey());
    sender = account.address.toLowerCase();
    const chain = n === "base" ? baseSepolia : sepolia;
    const client = createPublicClient({
      chain,
      transport: http(chains[n].rpc, { retryCount: 0, timeout: 12000 }),
    });
    sign = async (e, it) => {
      const call = evmTransfer(n, e, it);
      const [chainId, nonce, gasPrice, gas] = await Promise.all([
        client.getChainId(),
        client.getTransactionCount({
          address: account.address,
          blockTag: "pending",
        }),
        client.getGasPrice(),
        client.estimateGas({ account: account.address, ...call }),
      ]);
      if (chainId !== chain.id || gas > 150000n || gasPrice > 50000000000n)
        throw Error("Check network or fees.");
      fresh();
      const serializedTransaction = await account.signTransaction({
        ...call,
        chainId,
        nonce,
        gas: (gas * 12n) / 10n,
        gasPrice,
        type: "legacy",
      });
      fresh();
      return client.sendRawTransaction({ serializedTransaction });
    };
  }
  const seen = new Set<number>();
  return {
    sender,
    expires,
    policy,
    after,
    network: n,
    remaining: () => left,
    stop() {
      left = 0;
      sign = undefined;
    },
    async send(e, it) {
      fresh();
      if (
        !trusted.has(e.vendor) ||
        e.cents > auto ||
        !it.automatic ||
        it.sender !== sender ||
        it.commitment ||
        it.submitted ||
        it.expires <= Date.now() ||
        !Number.isSafeInteger(e.cents) ||
        e.cents <= 0 ||
        e.cents > left ||
        e.id <= after ||
        e.version !== policy ||
        e.status !== "Auto-approved" ||
        seen.has(e.id)
      )
        throw Error("Outside the agent session.");
      seen.add(e.id);
      left -= e.cents;
      return sign!(e, it);
    },
  };
}
