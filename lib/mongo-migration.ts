import { createHash } from "node:crypto";
import { z } from "zod";
import type { Db, MongoClient } from "mongodb";
import { MongoStorage } from "./mongo-store.ts";

const owner = z.string().regex(/^[a-f0-9]{64}$/);
const uuid = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
const tx = z.string().regex(/^0x[a-f0-9]{64}$/);
const profile = z.object({
  owner, username: z.string().regex(/^[a-z0-9_]{3,24}$/).nullable(),
  biography: z.string().max(200), photo: z.string().max(100000).startsWith("data:image/jpeg;base64,/9j/").nullable(),
}).strict();
const state = z.object({
  policies: z.array(z.object({network:z.enum(["base","ethereum","solana"])}).passthrough()).length(1),
  entries: z.array(z.object({id:z.number().int().nonnegative().safe(),vendor:z.string().optional(),payment:z.object({hash:tx.optional(),receipts:z.array(z.object({recipient:z.string(),hash:tx}).passthrough()).optional()}).passthrough().optional()}).passthrough()),
}).passthrough();
const workspace = z.object({
  owner, integration: uuid, revision:z.number().int().nonnegative().safe(),lock_id:uuid,
  challenge:z.string().nullable(),issuer:z.string().refine(value=>{
    try {return z.object({publicKey:z.string().min(1),secret:z.string().min(1),iv:z.string().min(1)}).strict().safeParse(JSON.parse(value)).success} catch {return false}
  }), state,
}).strict();
const numeric=z.number().int().nonnegative().safe();
const receipt=z.union([z.object({tx,owner,request_id:numeric}).strict(),z.object({tx,owner,request_id:z.string().regex(/^\d+:[1-9]\d*$/),original_request_id:numeric}).strict().refine(r=>r.request_id.startsWith(r.original_request_id+":"))]);
const schema=z.object({version:z.literal(1),profiles:z.array(profile),workspaces:z.array(workspace),receipts:z.array(receipt)}).strict();
export type Snapshot=z.infer<typeof schema>;
function unique(values: string[], kind: string) {
  if(new Set(values).size!==values.length) throw Error("Duplicate "+kind);
}
export function validateSnapshot(input: unknown):Snapshot {
  const s=schema.parse(input);
  unique(s.profiles.map(v=>v.owner),"profile owner");
  unique(s.profiles.flatMap(v=>v.username?[v.username]:[]),"username");
  unique(s.workspaces.map(v=>v.owner),"workspace owner");
  unique(s.workspaces.map(v=>v.integration),"workspace integration");
  unique(s.receipts.map(v=>v.tx),"receipt transaction");
  unique(s.receipts.map(v=>JSON.stringify([v.owner,v.request_id])),"receipt request");
  const claims=new Set(s.receipts.map(v=>JSON.stringify([v.tx,v.owner,v.request_id])));
  for(const row of s.workspaces) {
    unique(row.state.entries.map(e=>String(e.id)),"workspace request");
    for(const entry of row.state.entries){
      const hashes=new Set(entry.payment?.receipts?.filter(r=>r.recipient===entry.vendor).map(r=>r.hash));
      if(entry.payment?.hash)hashes.add(entry.payment.hash);
      [...hashes].forEach((hash,index)=>{
        if(!claims.has(JSON.stringify([hash,row.owner,index?entry.id+":"+index:entry.id])))throw Error("Missing matching receipt owner/request");
      });
    }
  }
  // Preserve even historical/orphan registry rows: deleting them could allow
  // an already-used transaction to settle another request.
  return s;
}
function canonical(value:unknown):unknown {
  if(Array.isArray(value)) return value.map(canonical);
  if(value && typeof value==="object") return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,canonical(v)]));
  return value;
}
export function snapshotDigest(input:unknown) {
  const s=validateSnapshot(input);
  const ordered={...s,profiles:[...s.profiles].sort((a,b)=>a.owner.localeCompare(b.owner)),
    workspaces:[...s.workspaces].sort((a,b)=>a.owner.localeCompare(b.owner)),
    receipts:[...s.receipts].sort((a,b)=>a.tx.localeCompare(b.tx))};
  return createHash("sha256").update(JSON.stringify(canonical(ordered))).digest("hex");
}
export async function readSnapshot(db:Db):Promise<Snapshot> {
  const [profiles,workspaces,receipts]=await Promise.all(
    ["plenum_profiles","plenum_workspaces","plenum_receipts"].map(name=>db.collection(name).find({},{projection:{_id:0}}).toArray()));
  return validateSnapshot({version:1,profiles,workspaces,receipts});
}
// Only writes to an empty destination. A previously completed matching import
// is a no-op. Never replaces, clears or merges an existing database.
export async function importSnapshot(client:MongoClient,db:Db,input:unknown) {
  const snapshot=validateSnapshot(input), digest=snapshotDigest(snapshot);
  await new MongoStorage(client,db).ready();
  const existing=await readSnapshot(db);
  if(snapshotDigest(existing)===digest) return {digest,alreadyImported:true};
  if(existing.profiles.length||existing.workspaces.length||existing.receipts.length)
    throw Error("Destination already contains records; refusing to overwrite");
  const session=client.startSession();
  try {
    await session.withTransaction(async()=>{
      for(const name of ["plenum_profiles","plenum_workspaces","plenum_receipts"])
        if(await db.collection(name).countDocuments({}, {session,limit:1})) throw Error("Destination changed; refusing to import");
      for(const [name,rows] of [
        ["plenum_profiles",snapshot.profiles],["plenum_workspaces",snapshot.workspaces],["plenum_receipts",snapshot.receipts],
      ] as const) if(rows.length) await db.collection(name).insertMany(rows.map(row=>({...row})),{session,ordered:true});
    },{readConcern:{level:"snapshot"},writeConcern:{w:"majority"},readPreference:"primary"});
  } finally { await session.endSession(); }
  const actual=snapshotDigest(await readSnapshot(db));
  if(actual!==digest) throw Error("Imported snapshot does not match source");
  return {digest,alreadyImported:false};
}
