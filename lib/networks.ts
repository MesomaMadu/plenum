import { base58 } from "@scure/base";
export const chains = {
  base: {
    label: "Base Sepolia",
    symbol: "USDC",
    scale: 100,
    id: "0x14a34",
    explorer: "https://sepolia.basescan.org/tx/",
    rpc: "https://sepolia.base.org",
    max: 1000,
  },
  ethereum: {
    label: "Ethereum Sepolia",
    symbol: "ETH",
    scale: 1000000,
    id: "0xaa36a7",
    explorer: "https://sepolia.etherscan.io/tx/",
    rpc: "https://ethereum-sepolia-rpc.publicnode.com",
    max: 10000,
  },
  solana: {
    label: "Solana devnet",
    symbol: "SOL",
    scale: 1000000,
    id: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    explorer: "https://explorer.solana.com/tx/",
    rpc: "https://api.devnet.solana.com",
    max: 100000,
  },
} as const;
export type Network = keyof typeof chains;
export const networks = Object.keys(chains) as Network[];
export const usdc = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
export const explorer = (n: Network, tx: string) =>
  chains[n].explorer +
  encodeURIComponent(tx) +
  (n === "solana" ? "?cluster=devnet" : "");
export function units(n: Network, amount: string) {
  if (
    !/^\d{1,8}(\.\d{1,6})?$/.test(amount) ||
    (n === "base" && (amount.split(".")[1]?.length || 0) > 2)
  )
    return 0;
  const value = Math.round(Number(amount) * chains[n].scale);
  return value <= 9999999999 ? value : 0;
}
export function display(n: Network, value: number) {
  return (
    (value / chains[n].scale).toLocaleString("en-US", {
      maximumFractionDigits: 6,
    }) +
    " " +
    chains[n].symbol
  );
}
export function address(n: Network, value: string) {
  if (n === "solana") {
    try {
      return value.length <= 44 &&
        base58.decode(value).length === 32 &&
        value !== "11111111111111111111111111111111"
        ? value
        : "";
    } catch {
      return "";
    }
  }
  return /^0x[0-9a-f]{40}$/i.test(value) &&
    !/^0x0{40}$/i.test(value) &&
    value.toLowerCase() !== usdc
    ? value.toLowerCase()
    : "";
}
export function validTx(n: Network, tx: string) {
  if (n !== "solana") return /^0x[0-9a-f]{64}$/.test(tx);
  try {
    return tx.length <= 88 && base58.decode(tx).length === 64;
  } catch {
    return false;
  }
}
export const rawAmount = (n: Network, v: number) =>
  BigInt(v) *
  (n === "base" ? 10000n : n === "ethereum" ? 1000000000000n : 1000n);
export function displayRaw(n: Network, raw: string) {
  const unit = rawAmount(n, chains[n].scale);
  const amount = BigInt(raw);
  const absolute = amount < 0n ? -amount : amount;
  const fraction = (absolute % unit)
    .toString()
    .padStart(unit.toString().length - 1, "0")
    .replace(/0+$/, "");
  return (
    (amount < 0n ? "-" : "") +
    (absolute / unit).toLocaleString("en-US") +
    (fraction ? "." + fraction : "") +
    " " +
    chains[n].symbol
  );
}
export function transferData(to: string, value: number) {
  return (
    "0xa9059cbb" +
    to.slice(2).padStart(64, "0") +
    rawAmount("base", value).toString(16).padStart(64, "0")
  );
}
export const short = (v: string) => v.slice(0, 6) + "…" + v.slice(-5);
