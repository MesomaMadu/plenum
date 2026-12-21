import WalletEntry from "../wallet-entry";
import { AuthDashboard } from "../google";
import { publicConfig } from "@/lib/privy";
import { redirect } from "next/navigation";
export const dynamic = "force-dynamic";
export default function Page() {
  const config = publicConfig();
  if (!config.appId) redirect("/sign-in");
  return (
    <>
      <script defer type="module" src="/plenum.js" />
      {process.env.PLENUM_PRIVY_WALLETS === "1" &&
      process.env.PLENUM_LOOPBACK_PREVIEW !== "1" ? (
        <WalletEntry config={config} workspace />
      ) : (
        <AuthDashboard config={config} />
      )}
    </>
  );
}
