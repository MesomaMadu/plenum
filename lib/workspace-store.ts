import { hexDigest, store, mongoStorageEnabled } from "./db";
import { sealIssuer } from "./issuer-store";
import { initial, type Workspace } from "./policy";
import type { Network } from "./networks";
export type Row = {
  receipt_version?: number;
  owner: string;
  state: Workspace;
  revision: number;
  lock_id: string;
  integration: string;
  issuer: string;
  challenge: string | null;
};
const table = "plenum_workspaces";
export class WorkspaceReadError extends Error {
  constructor(readonly reason: "connection" | "configuration" | "response" | number) {
    super("Workspace storage is unavailable. Plenum will reconnect automatically while this tab is open.");
  }
}

// Only retry the database SELECT. A workspace GET may also create a row,
// so replaying the whole request here would risk repeating a write.
async function select(owner: string, path: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await store(owner, table + path);
      if (res.ok) return res;
      await res.body?.cancel().catch(() => {});
      if (attempt || ![502, 503, 504].includes(res.status) || res.headers.has("retry-after"))
        throw new WorkspaceReadError(res.status);
    } catch (error) {
      if (error instanceof WorkspaceReadError) throw error;
      if (error instanceof Error && error.message === "Storage unavailable")
        throw new WorkspaceReadError("configuration");
      if (attempt || !(error instanceof TypeError))
        throw new WorkspaceReadError("connection");
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
}
async function read(owner: string, path: string) {
  const res = await select(owner, path);
  const result = (await res.json().catch(() => null)) as Row[] | null;
  if (!Array.isArray(result) || result.length > 1)
    throw new WorkspaceReadError("response");
  return result[0];
}
export async function byGrant(id: string) {
  if (mongoStorageEnabled()) {
    const { getMongoStorage } = await import("./mongo-store");
    return (await getMongoStorage()).readByGrant(id);
  }
  return read("app:" + id, "?integration=eq." + id + "&select=state,issuer");
}
export async function workspaceRow(
  identity: string,
  network: Network,
  create: boolean,
  revision?: string | null,
) {
  const owner = await hexDigest("plenum/workspace/" + network + "/" + identity);
  if (mongoStorageEnabled()) {
    const { getMongoStorage } = await import("./mongo-store");
    const mongo = await getMongoStorage();
    const row = await mongo.readWorkspace(owner, revision);
    if (row === null || row || !create) return row;
    return (await mongo.openWorkspace(owner, initial(Date.now(), network), await sealIssuer(owner), create)) ?? undefined;
  }
  const query = "?owner=eq." + owner;
  if (revision != null && /^\d+$/.test(revision)) {
    const last = await read(owner, query + "&select=revision");
    if (last && String(last.revision) === revision) return null;
  }
  const row = await read(owner, query);
  if (row || !create) return row;
  const res = await store(owner, table, "POST", {
    owner,
    state: initial(Date.now(), network),
    issuer: await sealIssuer(owner),
  });
  if (res.status === 409) return read(owner, query);
  if (!res.ok) throw Error("Workspace unavailable");
  return ((await res.json()) as Row[])[0];
}
export async function save(
  row: Row,
  changes:
    | { state: Workspace; revision: number; challenge: null }
    | { challenge: string },
) {
  if (mongoStorageEnabled()) {
    const { getMongoStorage } = await import("./mongo-store");
    return (await (await getMongoStorage()).saveWorkspace(row, changes)) ?? undefined;
  }
  const res = await store(
    row.owner,
    table +
      "?owner=eq." +
      row.owner +
      "&revision=eq." +
      row.revision +
      "&lock_id=eq." +
      row.lock_id,
    "PATCH",
    { ...changes, lock_id: crypto.randomUUID() },
  );
  if (res.status === 409) return;
  if (!res.ok) throw Error("Storage unavailable");
  return ((await res.json()) as Row[])[0];
}

// Callers must check the authenticated reviewer against the active policy
// before returning any fields. This lookup never provisions a workspace.
export async function reviewRow(owner: string) {
  if (!/^[a-f0-9]{64}$/.test(owner)) return;
  if (mongoStorageEnabled()) {
    const { getMongoStorage } = await import("./mongo-store");
    return (await getMongoStorage()).readWorkspace(owner);
  }
  return read(owner, "?owner=eq." + owner);
}
