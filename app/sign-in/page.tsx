import WalletEntry from "../wallet-entry";
import { SignIn } from "../tour";
import { publicConfig } from "@/lib/privy";
import { PrivyLogin } from "../google";
export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Plenum", referrer: "no-referrer" };
export default function Page() {
  // The managed preview browser blocks cross-site OAuth returns to loopback.
  const emailOnly = process.env.PLENUM_LOOPBACK_PREVIEW === "1";
  return (
    <SignIn>
      {process.env.PLENUM_PRIVY_WALLETS === "1" &&
      !emailOnly &&
      publicConfig().appId ? (
        <WalletEntry config={publicConfig()} />
      ) : (
        <PrivyLogin config={publicConfig()} emailOnly={emailOnly} />
      )}
    </SignIn>
  );
}
