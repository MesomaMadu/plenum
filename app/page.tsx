import { publicConfig } from "@/lib/privy";
import { Landing } from "./tour";
export default function Page() {
  return <Landing privyEnabled={!!publicConfig().appId} />;
}
