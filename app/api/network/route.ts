import { head } from "@/lib/settlement";
import { networks, type Network } from "@/lib/networks";
import { privyOwner, publicConfig } from "@/lib/privy";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const network = req.headers.get("x-plenum-network") as Network;
  if (!networks.includes(network))
    return Response.json({ error: "Invalid testnet" }, { status: 400 });
  const owner = await privyOwner(req, publicConfig().appId);
  if (!owner)
    return Response.json(
      { error: "Authentication required." },
      { status: owner === undefined ? 503 : 401 },
    );
  try {
    return Response.json(
      { network, height: await head(network), at: Date.now() },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return Response.json({ error: "Testnet unavailable." }, { status: 503 });
  }
}
