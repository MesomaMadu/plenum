import type { Collection, Db, MongoClient } from "mongodb";
import type { Row } from "./workspace-store";
import type { Workspace } from "./policy";
import type { Profile } from "./profile";

type ProfileRow = Omit<Profile, "username"> & { owner: string; username: string | null };
type Receipt = { tx: string; owner: string; request_id: number|string; original_request_id?: number };
type Change = { state: Workspace; revision: number; challenge: null } | { challenge: string };
const ownerPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function requireOwner(owner: string) {
  if (!ownerPattern.test(owner)) throw Error("Invalid workspace owner");
}
function duplicate(error: unknown) {
  return !!error && typeof error === "object" && "code" in error && error.code === 11000;
}

function newReceipts(owner:string,before: Workspace,after: Workspace) {
  const claims=(workspace:Workspace)=>workspace.entries.flatMap(e=>{
    const hashes=new Set(e.payment?.receipts?.filter(r=>r.recipient===e.vendor).map(r=>r.hash));
    if(e.payment?.hash) hashes.add(e.payment.hash);
    return [...hashes].map((tx,index):Receipt=>{
      if(!/^0x[a-f0-9]{64}$/.test(tx)||!Number.isSafeInteger(e.id)||e.id<0) throw Error("Invalid receipt");
      // Keep the first claim at the legacy unique key. Additional credits
      // occupy distinct slots without dropping either existing unique index.
      return index===0?{tx,owner,request_id:e.id}:{tx,owner,request_id:e.id+":"+index,original_request_id:e.id};
    });
  });
  const prior=new Set(claims(before).map(r=>r.request_id+":"+r.tx));
  return claims(after).filter(r=>!prior.has(r.request_id+":"+r.tx));
}

// Never import into client components. All application access goes through
// the existing authenticated routes and this typed, server-side repository.
export class MongoStorage {
  private readonly client: MongoClient;
  private readonly profiles: Collection<ProfileRow>;
  private readonly workspaces: Collection<Row>;
  private readonly receipts: Collection<Receipt>;
  private indexes?: Promise<void>;
  constructor(client: MongoClient, db: Db) {
    this.client = client;
    this.profiles = db.collection<ProfileRow>("plenum_profiles");
    this.workspaces = db.collection<Row>("plenum_workspaces");
    this.receipts = db.collection<Receipt>("plenum_receipts");
  }
  async ready() {
    this.indexes ??= Promise.all([
      this.profiles.createIndex({owner:1},{unique:true,name:"owner_unique"}),
      this.profiles.createIndex({username:1},{unique:true,name:"username_unique",partialFilterExpression:{username:{$type:"string"}}}),
      this.workspaces.createIndex({owner:1},{unique:true,name:"owner_unique"}),
      this.workspaces.createIndex({integration:1},{unique:true,name:"integration_unique"}),
      this.receipts.createIndex({tx:1},{unique:true,name:"transaction_unique"}),
      this.receipts.createIndex({owner:1,request_id:1},{unique:true,name:"request_unique"}),
    ]).then(()=>undefined).catch(error=>{this.indexes=undefined;throw error});
    await this.indexes;
  }
  async readProfile(owner: string): Promise<Profile | null> {
    requireOwner(owner);
    await this.ready();
    const row=await this.profiles.findOne({owner},{projection:{_id:0,username:1,biography:1,photo:1}});
    return row ? {username:row.username??"", biography:row.biography, photo:row.photo} : null;
  }
  async writeProfile(owner: string, profile: Profile): Promise<Profile> {
    requireOwner(owner);
    await this.ready();
    const row=await this.profiles.findOneAndUpdate({owner},
      {$set:{owner,username:profile.username||null,biography:profile.biography,photo:profile.photo}},
      {upsert:true,returnDocument:"after",projection:{_id:0,username:1,biography:1,photo:1}});
    if (!row) throw Error("Profile unavailable");
    return {username:row.username??"", biography:row.biography, photo:row.photo};
  }
  async readWorkspace(owner: string, revision?: string|null): Promise<Row | undefined | null> {
    requireOwner(owner);
    await this.ready();
    if (revision != null && /^\d+$/.test(revision) && Number.isSafeInteger(Number(revision))) {
      const match=await this.workspaces.findOne({owner,revision:Number(revision)},{projection:{_id:1}});
      if (match) return null;
    }
    return (await this.workspaces.findOne({owner},{projection:{_id:0}})) ?? undefined;
  }
  async openWorkspace(owner: string,state: Workspace,issuer: string,create: boolean): Promise<Row|null> {
    requireOwner(owner);
    await this.ready();
    const existing=await this.readWorkspace(owner);
    if (existing || !create) return existing??null;
    const row:Row={owner,state,issuer, revision:0, lock_id:crypto.randomUUID(),integration:crypto.randomUUID(),challenge:null};
    try {
      // insertOne mutates its argument by adding _id; keep it out of API records.
      await this.workspaces.insertOne({...row});
      return row;
    } catch (error) {
      if (!duplicate(error)) throw error;
      const original=await this.readWorkspace(owner);
      if (!original) throw error;
      return original;
    }
  }
  async readByGrant(integration: string): Promise<Pick<Row,"state"|"issuer">|null> {
    if (!uuidPattern.test(integration)) return null;
    await this.ready();
    const row=await this.workspaces.findOne({integration},{projection:{_id:0,state:1,issuer:1}});
    return row ? {state:row.state,issuer:row.issuer} : null;
  }
  async saveWorkspace(row: Row, changes: Change): Promise<Row|null> {
    requireOwner(row.owner);
    if (!uuidPattern.test(row.lock_id) || !Number.isSafeInteger(row.revision) || row.revision < 0)
      throw Error("Invalid workspace revision");
    if ("state" in changes && (changes.revision!==row.revision+1 || changes.challenge!==null))
      throw Error("Invalid workspace change");
    await this.ready();
    const filter={owner:row.owner,revision:row.revision,lock_id:row.lock_id};
    const lock_id=crypto.randomUUID();
    const patch="state" in changes ? {state:changes.state,revision:changes.revision,challenge:null,lock_id} : {challenge:changes.challenge,lock_id};
    if (!("state" in changes))
      return this.workspaces.findOneAndUpdate(filter,{$set:patch},{returnDocument:"after",projection:{_id:0}});
    const session=this.client.startSession();
    try {
      // Compare against persisted state, not row.state (the route mutates its copy).
      // The CAS and immutable receipt claims commit or abort together.
      return await session.withTransaction(async()=>{
        const current=await this.workspaces.findOne(filter,{session,projection:{_id:0}});
        if (!current) return null;
        const claims=newReceipts(row.owner,current.state,changes.state);
        const updated=await this.workspaces.findOneAndUpdate(filter,{$set:patch},{session,returnDocument:"after",projection:{_id:0}});
        if (!updated) return null;
        if (claims.length) await this.receipts.insertMany(claims,{session,ordered:true});
        return updated;
      },{readConcern:{level:"snapshot"},writeConcern:{w:"majority"},readPreference:"primary",maxCommitTimeMS:10000});
    } catch (error) {
      if (duplicate(error)) return null;
      throw error;
    } finally {
      await session.endSession();
    }
  }
}

let pending: Promise<MongoStorage> | undefined;
export function getMongoStorage() {
  if (process.env.PLENUM_MONGO_TRANSPORT === "render")
    return import("./render-storage").then(({ renderStorage }) => renderStorage());
  if (!pending) pending=(async()=>{
    const uri=process.env.MONGODB_URI?.trim();
    if (!uri || !uri.startsWith("mongodb+srv://")) throw Error("MongoDB storage unavailable");
    const {MongoClient}=await import("mongodb");
    const client=new MongoClient(uri,{maxPoolSize:5,minPoolSize:0,serverSelectionTimeoutMS:10000,connectTimeoutMS:10000,timeoutMS:20000,tls:true});
    try {
      await client.connect();
      const storage=new MongoStorage(client,client.db("plenum"));
      await storage.ready();
      return storage;
    } catch(error){
      await client.close().catch(()=>{});
      throw error;
    }
  })().catch(error=>{pending=undefined;throw error});
  return pending;
}
