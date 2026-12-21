import { createHmac } from "node:crypto";
import { hexDigest } from "./db";
import type { Entry, Intent } from "./policy";
import type { Network } from "./networks";
export function destination(owner: string, appId: string) {
  const {
    PLENUM_JIRA_URL: url,
    PLENUM_SYNC_SECRET: secret,
    PLENUM_JIRA_PRIVY_DID: did,
  } = process.env;
  if (
    !did?.startsWith("did:privy:") ||
    owner !== "privy:" + appId + ":" + did ||
    !secret ||
    secret.length < 32 ||
    !url ||
    !URL.canParse(url)
  )
    return;
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !u.hostname.endsWith(".atlassian-dev.net")
  )
    return;
  return { url, secret };
}
export async function exchange(
  config: { url: string; secret: string },
  owner: string,
  network: Network,
  e: Entry,
) {
  const p = e.payment,
    r = p?.reconciliation;
  if (
    !p ||
    !r ||
    !p.receipts?.length ||
    p.receipts.length > 24 ||
    (!p.jira && r.status === "Paid" && p.receipts.length === 1)
  )
    throw Error();
  const version = p.receipts.length;
  const body = JSON.stringify({
    at: Date.now(),
    link: await hexDigest(JSON.stringify([owner, network, e.id, e.time])),
    network,
    id: e.id,
    version,
    cents: e.cents,
    vendor: e.vendor,
    sender: p.sender,
    receipts: p.receipts.map(
      ({ tx, block, recipient, amount, time, duplicate }) => ({
        tx,
        block,
        recipient,
        amount,
        time,
        duplicate,
      }),
    ),
  });
  const response = await fetch(config.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-plenum-signature": createHmac("sha256", config.secret)
        .update(body)
        .digest("hex"),
    },
    body,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw Error();
  const v = await response.json();
  if (
    !/^\w{1,64}-\d+$/.test(v.key) ||
    v.version !== version ||
    !Number.isSafeInteger(v.revision) ||
    v.revision < 1 ||
    !["Approved", "Rejected", "Pending"].includes(v.decision) ||
    (p.jira && (p.jira.key !== v.key || p.jira.revision > v.revision))
  )
    throw Error();
  const record: NonNullable<Intent["jira"]> = {
    key: v.key,
    decision: v.decision,
    version,
    revision: v.revision,
  };
  return record;
}
