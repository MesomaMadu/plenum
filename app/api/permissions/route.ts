import { byGrant } from "@/lib/workspace-store";
import { address } from "@/lib/networks";
import { boundedBody, permissionRequest } from "@/lib/guard";
import { findGrant, scoped } from "@/lib/authority";
import { routeFor, roles, type Workspace } from "@/lib/policy";
import { verifyPassport } from "../../../public/passport.js";
export const dynamic = "force-dynamic";
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
const denied = () => reply({ error: "Permission unavailable." }, 403);
// Backend clients only. Never accept a browser session, mutate orders, or
// disclose the list of other projects, pending orders, or cumulative totals.
export async function POST(req: Request) {
  const match = /^Bearer (plm1\.([a-f0-9-]{36})\.[a-f0-9]{64})$/.exec(
    req.headers.get("authorization") || "",
  );
  if (!match) return denied();
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return reply({ error: "JSON required" }, 415);
  let body;
  try {
    const raw = await boundedBody(req);
    if (!raw) throw Error();
    body = permissionRequest.parse(JSON.parse(raw));
  } catch {
    return reply({ error: "Invalid permission request." }, 400);
  }
  const row = await byGrant(match[2]).catch(() => null);
  if (!row || !row.issuer) return denied();
  const state: Workspace = row.state;
  const now = Date.now();
  const grant = await findGrant(state, match[1], now);
  if (!grant) return denied();
  if (body.action === "preview") {
    const d = body.draft;
    if (
      !scoped(grant, d) ||
      address(state.policies[0].network, d.vendor) !== d.vendor
    )
      return denied();
    const p = state.policies[0],
      r = routeFor(state.entries, d, p, now);
    return reply({
      network: p.network,
      readOnly: true,
      decision: r.status,
      reviewer: r.status === "Pending" ? roles[r.tier] : null,
      policyVersion: p.version,
    });
  }
  const passport = body.passport;
  const entry = state.entries.find((e) => e.id === passport.request);
  if (!entry || !scoped(grant, entry) || passport.project !== grant.project)
    return denied();
  const valid =
    entry.passports?.some((p) => p.signature === passport.signature) &&
    (await verifyPassport(
      passport,
      JSON.parse(row.issuer).publicKey,
      state.epoch ?? 0,
      now,
    ));
  return reply({ valid: !!valid });
}
