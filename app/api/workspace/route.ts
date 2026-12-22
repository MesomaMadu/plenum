import { destination } from "@/lib/jira";
import { publicConfig, privyOwner } from "@/lib/privy";
import { openIssuer } from "@/lib/issuer-store";
import { hexDigest, mongoStorageEnabled } from "@/lib/db";
import { issueGrant, attest, validPassports } from "@/lib/authority";
import { update, recent, projectName } from "@/lib/policy";
import { networks, type Network } from "@/lib/networks";
import {
  settle,
  PaymentError,
  Unavailable,
  waitMessage,
} from "@/lib/settlement";
import { save, workspaceRow, WorkspaceReadError } from "@/lib/workspace-store";
import {
  boundedBody,
  envelope,
  sameOriginWrite,
  issueChallenge,
  matchesChallenge,
} from "@/lib/guard";
export const dynamic = "force-dynamic";
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
const conflict = () =>
  reply(
    {
      error:
        "Workspace changed, receipt already used or request expired. Refresh and review.",
    },
    409,
  );
async function handle(req: Request) {
  const { appId } = publicConfig(),
    owner = await privyOwner(req, appId);
  if (owner === undefined)
    return reply(
      {
        error: "Privy verification is unavailable. Please retry.",
        code: "verification_unavailable",
      },
      503,
    );
  if (!owner)
    return reply({ error: "Sign in to open this private workspace." }, 401);
  const n = req.headers.get("x-plenum-network") as Network;
  if (!networks.includes(n)) return reply({ error: "Choose a testnet." }, 400);
  const write = req.method === "POST";
  if (write && !sameOriginWrite(req))
    return reply({ error: "Access denied." }, 403);
  let row = await workspaceRow(
    owner,
    n,
    !write,
    write ? null : req.headers.get("x-plenum-revision"),
  );
  if (row === null) return reply({ unchanged: true });
  if (!row || row.state.policies[0].network !== n) return conflict();
  const authority = await openIssuer(row.owner, row.issuer);
  let token: string | undefined;
  if (write) {
    const raw = await boundedBody(req);
    if (raw === null) return reply({ error: "Payload too large." }, 413);
    const input = envelope.safeParse(
      (() => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      })(),
    );
    if (!input.success)
      return reply({ error: "Invalid request. Check your input." }, 400);
    const { revision, command: c } = input.data;
    if (revision !== row.revision) return conflict();
    const now = Date.now(),
      state = row.state,
      p = state.policies[0];
    if (c.kind === "prepare") {
      if (
        state.stopped ||
        !p.enabled ||
        c.version !== p.version ||
        new Set(c.roster).size !== 3
      )
        return conflict();
      const { record, nonce } = issueChallenge(c, revision, now);
      return (await save(row, { challenge: record }))
        ? reply({ nonce, prior: recent(state.entries, c.draft.vendor, now) })
        : conflict();
    }
    try {
      if (c.kind === "policy" && c.policy.reviewer === row.owner)
        return reply({ error: "Choose another Plenum account as reviewer." }, 400);
      if (c.kind === "grant") {
        if (!projectName(c.project)) throw Error();
        token = await issueGrant(state, row.integration, c, now);
      } else if (
        c.kind === "reserve" ||
        c.kind === "reviewPayment" ||
        c.kind === "stopWatch" ||
        c.kind === "confirm" ||
        c.kind === "cancel" ||
        c.kind === "submitted"
      ) {
        if (
          c.mode === "payment" &&
          !mongoStorageEnabled() &&
          row.receipt_version !== 2
        )
          throw new Unavailable(
            "Payment reconciliation requires the database update. Do not send a payment.",
          );
        try {
          await settle(state, c, authority.publicKey, now);
        } catch (error) {
          const payment = state.entries.find((e) => e.id === c.id)?.payment;
          if (
            c.kind !== "confirm" ||
            c.mode !== "payment" ||
            !payment ||
            payment.watching ||
            (payment.submitted && !payment.confirmed) ||
            !(error instanceof PaymentError) ||
            error.message !== waitMessage
          )
            throw error;
          payment.watching = c.tx;
          (state.events ??= []).unshift({
            time: now,
            label: "#" + c.id + " · Watching pending receipt · " + c.tx,
          });
        }
      } else {
        if (
          c.kind === "create" &&
          !matchesChallenge(row.challenge, c, revision, now)
        )
          return conflict();
        if (c.kind === "decide" && c.approve) {
          const e = state.entries.find((x) => x.id === c.id);
          if (
            !e ||
            e.version !== p.version ||
            !(await validPassports(
              e,
              authority.publicKey,
              state.epoch ?? 0,
              now,
            ))
          )
            throw Error();
        }
        await update(state, c, now, row.owner);
        if (c.kind === "create") {
          await attest(state.entries[0], authority, state.epoch ?? 0);
          if (!matchesChallenge(row.challenge, c, revision, Date.now()))
            return conflict();
        }
      }
    } catch (err) {
      if (err instanceof Unavailable) throw err;
      if (err instanceof PaymentError)
        return reply(
          { error: err.message, pending: err.message === waitMessage },
          err.message === waitMessage ? 202 : 400,
        );
      return reply(
        {
          error:
            "Check your limits, approvals, signatures and recipient addresses.",
        },
        400,
      );
    }
    if (new TextEncoder().encode(JSON.stringify(state)).length > 3000000)
      return reply(
        { error: "Workspace size limit reached. Export your records." },
        413,
      );
    const changed = await save(row, {
      state,
      revision: revision + 1,
      challenge: null,
    });
    if (!changed) return conflict();
    row = changed;
  }
  return reply({
    reviewId: row.owner,
    jiraEnabled: !!destination(owner, appId),
    feed: mongoStorageEnabled()
      ? undefined
      : {
          url: process.env.SUPABASE_URL?.trim().replace(/\/$/, ""),
          key: process.env.SUPABASE_PUBLISHABLE_KEY?.trim(),
          topic: await hexDigest("plenum/notify/v1/" + row.owner),
        },
    data: {
      ...row.state,
      grants: row.state.grants?.map(
        ({ id, name, cap, project, created, expires, revoked }) => ({
          id,
          name,
          cap,
          project,
          created,
          expires,
          revoked,
        }),
      ),
    },
    issuer: authority.publicKey,
    token,
    revision: row.revision,
    now: Date.now(),
  });
}
async function workspace(req: Request) {
  try {
    return await handle(req);
  } catch (err) {
    if (err instanceof WorkspaceReadError) {
      // Log only the HTTP status or a fixed category, never URLs or user data.
      console.warn("workspace_read_unavailable", err.reason);
      return reply({ code: "storage_unavailable", error: err.message }, 503);
    }
    return reply(
      {
        error:
          err instanceof Unavailable
            ? err.message
            : "Workspace temporarily unavailable. Please retry.",
      },
      503,
    );
  }
}
export { workspace as GET, workspace as POST };
