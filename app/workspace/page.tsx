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
      <AuthDashboard config={config} />
    </>
  );
}
