import { privyOwner, publicConfig } from "@/lib/privy";
import { sameOriginWrite, boundedBody } from "@/lib/guard";
import { workspaceRow, save } from "@/lib/workspace-store";
import { networks, type Network } from "@/lib/networks";
import { destination, exchange } from "@/lib/jira";
export async function POST(req: Request) {
  const error = (status: number) =>
    Response.json({ error: "Jira sync unavailable" }, { status });
  try {
    const n = req.headers.get("x-plenum-network") as Network;
    if (!networks.includes(n) || !sameOriginWrite(req)) return error(403);
    const { appId } = publicConfig(),
      owner = await privyOwner(req, appId);
    if (!owner) return error(401);
    const config = destination(owner, appId);
    if (!config) return error(403);
    const id = JSON.parse((await boundedBody(req, 128)) ?? "null")?.id;
    if (!Number.isSafeInteger(id)) return error(400);
    const row = await workspaceRow(owner, n, false);
    const e = row?.state.entries.find((x) => x.id === id);
    if (!row || !e?.payment || row.state.policies[0]?.network !== n)
      return error(404);
    const result = await exchange(config, row.owner, n, e);
    if (e.payment.jira?.revision === result.revision)
      return Response.json({ changed: false });
    e.payment.jira = result;
    (row.state.events ??= []).unshift({
      time: Date.now(),
      label: "#" + id + " · Jira " + result.key + " · " + result.decision,
    });
    if (
      !(await save(row, {
        state: row.state,
        revision: row.revision + 1,
        challenge: null,
      }))
    )
      return error(409);
    return Response.json({ changed: true });
  } catch {
    return error(503);
  }
}
