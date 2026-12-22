import { z } from "zod";
import { publicConfig, privyOwner } from "@/lib/privy";
import { boundedBody, sameOriginWrite } from "@/lib/guard";
import { reviewRow, save } from "@/lib/workspace-store";
import { hexDigest } from "@/lib/db";
import { openIssuer } from "@/lib/issuer-store";
import { validPassports } from "@/lib/authority";
import { networks, type Network } from "@/lib/networks";
import { routeFor, verify, evaluate } from "@/lib/policy";

const base = z.object({ owner: z.string().regex(/^[a-f0-9]{64}$/) });
const decision = base.extend({
  revision: z.number().int().nonnegative().safe(),
  approve: z.boolean(),
  note: z.string().trim().min(1).max(300).regex(/^[^\u202a-\u202e\u2066-\u2069]+$/),
});
const schema = z.discriminatedUnion("action", [
  base.extend({action: z.literal("list")}).strict(),
  decision.extend({action:z.literal("supplier"), address:z.string().min(1).max(60)}).strict(),
  decision.extend({action:z.literal("purchase"), id:z.number().int().positive().safe()}).strict(),
]);
const reply = (data: unknown, status = 200) => Response.json(data, {
  status, headers: {"Cache-Control":"private, no-store","Cross-Origin-Resource-Policy":"same-origin"},
});
const forbidden = () => reply({error:"Only the assigned reviewer on this network can open this queue."},403);
const stale = () => reply({error:"Review expired or changed. Reload the queue."},409);

export async function POST(req:Request) {
  if (!sameOriginWrite(req)) return forbidden();
  const n = req.headers.get("x-plenum-network") as Network;
  if (!networks.includes(n)) return forbidden();
  try {
    const who = await privyOwner(req,publicConfig().appId);
    if (!who) return reply({error:"Sign in to review."},who === undefined ? 503 : 401);
    const raw = await boundedBody(req);
    let input: unknown;
    try { input = JSON.parse(raw || "null"); } catch { input = null; }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return reply({error:"Check the workspace ID and decision details."},400);
    const c = parsed.data;
    const actor = await hexDigest("plenum/workspace/" + n + "/" + who);
    if (actor === c.owner) return forbidden();
    const row = await reviewRow(c.owner);
    const p = row?.state.policies[0];
    if (!row || row.owner !== c.owner || !p || p.network !== n || p.reviewer !== actor) return forbidden();
    const state = row.state, now = Date.now();
    const pending = state.entries.filter(e=>e.tier===2 && e.version===p.version &&
      e.status==="Pending" && e.firstApproval?.by===row.owner && !e.secondApproval &&
      e.time + 86400000 > now);
    if (c.action === "list") return reply({
      revision:row.revision, frozen:state.frozen ?? [],
      paused:!!state.stopped || !p.enabled,
      requests:pending.map(({id,item,project,cents,vendor,firstApproval,prior})=>({
        id,item,project,cents,vendor,note:firstApproval?.note,prior:prior ?? 0
      })),
    });
    if (c.revision !== row.revision || state.stopped || !p.enabled) return stale();
    let label:string;
    if (c.action === "supplier") {
      if (!state.frozen?.includes(c.address) || p.trusted.includes(c.address)) return stale();
      state.frozen = state.frozen.filter(v=>v!==c.address);
      if (c.approve) {
        if (p.trusted.length >= 20) return stale();
        state.policies.unshift({...p, version:p.version+1, time:now, trusted:[...p.trusted,c.address]});
      }
      label = (c.approve ? "Recipient verified" : "Recipient refused") + " · " + c.address;
    } else {
      const e = pending.find(v=>v.id===c.id);
      if (!e || !e.firstApproval) return stale();
      if (c.approve) {
        const issued = evaluate(e,p,e.prior);
        if (issued.status!=="Pending" || issued.tier!==2 ||
            routeFor(state.entries,e,p,now,e.id).status==="Blocked" ||
            !e.proofs || !e.nonce || !(await verify(e,p,e.nonce,e.proofs,e.prior)) ||
            !(await validPassports(e,(await openIssuer(row.owner,row.issuer)).publicKey,state.epoch??0,now))) return stale();
        e.secondApproval = {by:actor,time:now,note:c.note};
      }
      e.status = c.approve ? "Approved" : "Rejected";
      e.decision = {note:c.note,time:now};
      label = "#" + e.id + (c.approve ? " · Second approval" : " · Reviewer rejected");
    }
    (state.events ??= []).unshift({time:now,label:label+" · "+actor+" · "+c.note});
    if (new TextEncoder().encode(JSON.stringify(state)).length > 3000000)
      return reply({error:"Workspace size limit reached."},413);
    if (!(await save(row,{state,revision:row.revision+1,challenge:null}))) return stale();
    return reply({saved:true});
  } catch {
    return reply({error:"Review unavailable. Reload before retrying."},503);
  }
}
