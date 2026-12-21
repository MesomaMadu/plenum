"use client";
import { useEffect, useMemo, useState } from "react";
import {
  PrivyProvider,
  usePrivy,
  useWallets,
  useSetWalletRecovery,
  useCreateWallet,
} from "@privy-io/react-auth";
import {
  useWallets as useSolWallets,
  useSignAndSendTransaction,
  useCreateWallet as useSolCreate,
} from "@privy-io/react-auth/solana";
import {
  SmartWalletsProvider,
  useSmartWallets,
} from "@privy-io/react-auth/smart-wallets";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { baseSepolia, sepolia } from "viem/chains";
import { base58 } from "@scure/base";
import { visibleAccounts } from "@/lib/profile";
import { evmTransfer, solTx, type Wallet } from "@/lib/wallet";
import { chains } from "@/lib/networks";
import type { Session } from "@/lib/client";
import Dashboard from "./dashboard";

type Props = {
  config: { appId: string; clientId?: string };
  workspace?: boolean;
};
const solana = {
  rpcs: {
    "solana:devnet": {
      rpc: createSolanaRpc("https://api.devnet.solana.com"),
      rpcSubscriptions: createSolanaRpcSubscriptions(
        "wss://api.devnet.solana.com",
      ),
    },
  },
};
export default function WalletApp({ config, workspace }: Props) {
  return (
    <PrivyProvider
      {...config}
      config={{
        loginMethods: ["google", "email"],
        defaultChain: baseSepolia,
        supportedChains: [baseSepolia, sepolia],
        appearance: {
          walletChainType: "ethereum-and-solana",
          accentColor: "#235dfa",
        },
        embeddedWallets: {
          ethereum: { createOnLogin: "all-users" },
          solana: { createOnLogin: "all-users" },
          showWalletUIs: true,
        },
        sessions: { cookieWriteBehavior: "never" },
        solana,
      }}
    >
      <SmartWalletsProvider>
        <Gate workspace={workspace} />
      </SmartWalletsProvider>
    </PrivyProvider>
  );
}
function Gate({ workspace }: { workspace?: boolean }) {
  const { ready, authenticated, login, user, getAccessToken, logout } =
    usePrivy();
  useEffect(() => {
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
  useEffect(() => {
    if (!ready) return;
    if (workspace && !authenticated) location.replace("/sign-in");
    if (!workspace && authenticated) location.replace("/workspace");
  }, [ready, authenticated, workspace]);
  const session = useMemo<Session>(
    () => ({
      async token() {
        const token = await getAccessToken();
        if (!token) throw Error("Sign in again.");
        return token;
      },
      async accounts() {
        return visibleAccounts(
          (user?.linkedAccounts ?? []).map((a) => ({
            ...a,
            type: a.type,
            ...(a.type === "email" ? { email: a.address } : {}),
          })),
        );
      },
      async logout() {
        await logout();
        location.replace("/sign-in");
      },
    }),
    [getAccessToken, user, logout],
  );
  if (!ready) return <p role="status">Connecting to Privy…</p>;
  if (!authenticated)
    return (
      <>
        <p>Sign in to set up your testnet wallets with Privy.</p>
        <button className="primary" onClick={() => login()}>
          Continue with Google or email
        </button>
      </>
    );
  if (!workspace || !user) return <p role="status">Opening workspace…</p>;
  return <Connected key={user.id} session={session} />;
}
function Connected({ session }: { session: Session }) {
  const eth = useWallets(),
    sol = useSolWallets(),
    smart = useSmartWallets();
  const { signAndSendTransaction } = useSignAndSendTransaction();
  const { setWalletRecovery } = useSetWalletRecovery();
  const { createWallet } = useCreateWallet(),
    { createWallet: createSol } = useSolCreate();
  const { user } = usePrivy();
  const [busy, working] = useState(false),
    [message, notify] = useState("");
  const embedded = (chain: string) =>
    user?.linkedAccounts.find(
      (a) =>
        a.type === "wallet" &&
        a.chainType === chain &&
        a.connectorType === "embedded" &&
        !a.imported,
    );
  const a = embedded("ethereum"),
    b = embedded("solana");
  const signer = eth.wallets.find(
    (w) =>
      a?.type === "wallet" &&
      w.address.toLowerCase() === a.address.toLowerCase(),
  );
  const solanaWallet = sol.wallets.find(
    (w) => b?.type === "wallet" && w.address === b.address,
  );
  const smartAddress = smart.client?.account.address.toLowerCase();
  const accounts: Partial<Record<"base" | "ethereum" | "solana", Wallet>> = {};
  if (signer) {
    const sender = signer.address.toLowerCase();
    accounts.ethereum = {
      sender,
      async send(e, it) {
        await signer.switchChain(sepolia.id);
        const provider = await signer.getEthereumProvider();
        if (
          (await provider.request({ method: "eth_chainId" })) !==
          chains.ethereum.id
        )
          throw Error("Wrong network");
        const call = evmTransfer("ethereum", e, it);
        return provider.request({
          method: "eth_sendTransaction",
          params: [
            { from: sender, ...call, value: "0x" + call.value.toString(16) },
          ],
        }) as Promise<string>;
      },
    };
    if (
      smartAddress &&
      user?.smartWallet?.address.toLowerCase() === smartAddress
    )
      accounts.base = {
        sender: smartAddress,
        async send(e, it) {
          const client = smart.client;
          if (client) await client.switchChain({ id: baseSepolia.id });
          if (
            !client ||
            client.account.address.toLowerCase() !== smartAddress ||
            (await client.getChainId()) !== baseSepolia.id
          )
            throw Error("Check smart account");
          return client.sendTransaction(
            { calls: [evmTransfer("base", e, it)] },
            { uiOptions: { showWalletUIs: true } },
          );
        },
      };
  }
  if (solanaWallet)
    accounts.solana = {
      sender: solanaWallet.address,
      async send(e, it) {
        const msg = await solTx(solanaWallet.address, e, it);
        const { signature } = await signAndSendTransaction({
          wallet: solanaWallet,
          transaction: new Uint8Array([1, ...new Uint8Array(64), ...msg]),
          chain: "solana:devnet",
          options: { uiOptions: { showWalletUIs: true } },
        });
        return base58.encode(signature);
      },
    };
  async function manage() {
    working(true);
    notify("");
    try {
      if (!a) await createWallet();
      else if (!b) await createSol();
      else {
        await setWalletRecovery();
        notify("Recovery settings updated.");
      }
    } catch {
      notify("Setup incomplete. Check your Privy recovery settings and retry.");
    } finally {
      working(false);
    }
  }
  return (
    <Dashboard
      session={session}
      wallets={{
        accounts,
        manage,
        disabled: busy || !eth.ready || !sol.ready,
        label: !a || !b ? "Finish wallet setup" : "Set up recovery",
        message,
      }}
    />
  );
}
