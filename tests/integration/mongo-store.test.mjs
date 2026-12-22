import assert from "node:assert/strict";
import test from "node:test";
import { MongoClient } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { MongoStorage } from "../../lib/mongo-store.ts";

const ownerA = "a".repeat(64);
const ownerB = "b".repeat(64);
const hash = "0x" + "2".repeat(64);
const otherHash = "0x" + "3".repeat(64);
const workspace = () => ({ policies: [{ network: "base" }], entries: [] });
const issued = { publicKey: "fixture", secret: "encrypted", iv: "fixture" };
const issuer = JSON.stringify(issued);
const claim = (id, tx) => ({ id, payment: { hash: tx } });
let replica, client, storage, db;
test.before(async () => {
  if (process.env.PLENUM_TEST_MONGO_URI) {
    client = new MongoClient(process.env.PLENUM_TEST_MONGO_URI);
  } else {
    replica = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: "wiredTiger", args: ["--nounixsocket"] },
      binary: { version: process.env.MONGOMS_VERSION || "8.0.12", downloadDir: "/tmp/plenum-mongodb-binaries" },
    });
    client = new MongoClient(replica.getUri());
  }
  await client.connect();
  // Unique disposable database. Never target the live Plenum database.
  db = client.db("plenum_test_" + crypto.randomUUID().replaceAll("-", ""));
  storage = new MongoStorage(client, db);
  await storage.ready();
});
test.after(async () => {
  if (db) await db.dropDatabase();
  await client?.close();
  await replica?.stop();
});
test("profiles are owner-scoped and usernames are unique but unset usernames can coexist", async () => {
  const value = { username:"", biography:"", photo:null };
  assert.equal(await storage.readProfile(ownerA), null);
  await storage.writeProfile(ownerA, value);
  await storage.writeProfile(ownerB, value);
  const profile = { ...value, username:"sample_user", biography:"first" };
  await storage.writeProfile(ownerA, profile);
  assert.deepEqual(await storage.readProfile(ownerA), profile);
  assert.deepEqual(await storage.readProfile(ownerB), value);
  await assert.rejects(storage.writeProfile(ownerB, profile), {code:11000});
  assert.deepEqual(await storage.readProfile(ownerB), value);
  assert.equal(await storage.readProfile("app:" + "a".repeat(36)).catch(() => null), null);
});
test("workspace creation is race-safe and discovery is scoped to owner or unique grant", async () => {
  const rows = await Promise.all(Array.from({length:6}, () => storage.openWorkspace(ownerA, workspace(), issuer, true)));
  assert.equal(new Set(rows.map(x=>x.integration)).size, 1);
  const a = rows[0];
  const b = await storage.openWorkspace(ownerB, workspace(), issuer, true);
  assert.notEqual(a.integration, b.integration);
  assert.equal(a.owner, ownerA);
  assert.equal(b.owner, ownerB);
  assert.equal(a.revision, 0);
  assert.equal(a.issuer, issuer);
  assert.equal(await storage.openWorkspace("c".repeat(64), workspace(), issuer, false), null);
  assert.equal((await storage.readByGrant(a.integration)).issuer, issuer);
  assert.equal(await storage.readByGrant(crypto.randomUUID()), null);
  assert.equal(await storage.readWorkspace(ownerA, "0"), null);
  assert.equal((await storage.readWorkspace(ownerA, "1")).revision, 0);
});
test("stale revision and lock conflict; a challenge can be consumed only once", async () => {
  const base = await storage.readWorkspace(ownerA);
  const prepared = await storage.saveWorkspace(base, {challenge:"challenge"});
  assert.equal(prepared.revision, base.revision);
  assert.notEqual(prepared.lock_id, base.lock_id);
  assert.equal(await storage.saveWorkspace(base, {challenge:"stale"}), null);
  const a = await Promise.all([
    storage.saveWorkspace(prepared, {state:workspace(),revision:1,challenge:null}),
    storage.saveWorkspace(prepared, {state:workspace(),revision:1,challenge:null}),
  ]);
  assert.equal(a.filter(Boolean).length, 1);
  assert.equal((await storage.readWorkspace(ownerA)).revision, 1);
  assert.equal((await storage.readWorkspace(ownerA)).challenge, null);
});
test("receipt claims are transactional and globally single-use across workspaces", async () => {
  const a = await storage.readWorkspace(ownerA);
  const b = await storage.readWorkspace(ownerB);
  const result = await Promise.all([
    storage.saveWorkspace(a, {state:{...workspace(),entries:[claim(1,hash)]},revision:a.revision+1,challenge:null}),
    storage.saveWorkspace(b, {state:{...workspace(),entries:[claim(1,hash)]},revision:b.revision+1,challenge:null}),
  ]);
  assert.equal(result.filter(Boolean).length,1);
  const winner = result.find(Boolean);
  const loser = winner.owner === ownerA ? ownerB : ownerA;
  const untouched = await storage.readWorkspace(loser);
  assert.equal(untouched.state.entries.length,0);
  const updated = await storage.saveWorkspace(winner, {state:winner.state,revision:winner.revision+1,challenge:null});
  assert.ok(updated);
  // A different hash for the same request is forbidden even if the old one disappears.
  assert.equal(await storage.saveWorkspace(updated, {state:{...workspace(),entries:[claim(1,otherHash)]},revision:updated.revision+1,challenge:null}),null);
  const after = await storage.readWorkspace(winner.owner);
  assert.equal(after.state.entries[0].payment.hash,hash);
  assert.equal(await db.collection("plenum_receipts").countDocuments(),1);
  const vendor="vendor";
  const receipts=[{recipient:vendor,hash},{recipient:vendor,hash:otherHash},{recipient:"wrong",hash:"0x"+"4".repeat(64)}];
  const multi={id:1,vendor,payment:{receipts,hash:otherHash}};
  const saved=await storage.saveWorkspace(after,{state:{...workspace(),entries:[multi]},revision:after.revision+1,challenge:null});
  assert.ok(saved);
  assert.equal(await db.collection("plenum_receipts").countDocuments(),2);
  assert.equal(await storage.saveWorkspace(untouched,{state:{...workspace(),entries:[claim(2,otherHash)]},revision:untouched.revision+1,challenge:null}),null);
});

test("Mongo-backed authenticated API opens the workspace, isolates profiles and fails closed", async (t) => {
  const {build}=await import("esbuild");
  const {outputFiles}=await build({
    stdin:{resolveDir:process.cwd(),contents:'export { GET, POST } from "./app/api/workspace/route"; export {GET as profileGet, POST as profilePost} from "./app/api/profile/route";'},
    bundle:true,write:false,format:"esm",platform:"node",
    plugins:[{name:"test-bindings",setup(b){
      b.onResolve({filter:/^@\/lib\/privy$/},({path})=>({path,namespace:"fixture-auth"}));
      b.onLoad({filter:/.*/,namespace:"fixture-auth"},()=>({contents:'export const publicConfig=()=>({appId:"test"});export const privyOwner=req=>req.headers.get("test-subject");'}));
      b.onResolve({filter:/^\.\/mongo-store$/},({path})=>({path,namespace:"fixture-mongo"}));
      b.onLoad({filter:/.*/,namespace:"fixture-mongo"},()=>({contents:'export const getMongoStorage=async()=>globalThis[Symbol.for("plenum-integration-mongo")];'}));
    }}],
  });
  globalThis[Symbol.for("plenum-integration-mongo")]=storage;
  const oldMode=process.env.PLENUM_STORAGE, oldKey=process.env.PLENUM_ISSUER_KEY;
  process.env.PLENUM_STORAGE="mongodb"; process.env.PLENUM_ISSUER_KEY="e".repeat(64);
  t.after(()=>{delete globalThis[Symbol.for("plenum-integration-mongo")];if(oldMode===undefined)delete process.env.PLENUM_STORAGE;else process.env.PLENUM_STORAGE=oldMode;if(oldKey===undefined)delete process.env.PLENUM_ISSUER_KEY;else process.env.PLENUM_ISSUER_KEY=oldKey;});
  const api=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].contents).toString("base64"));
  const origin="https://plenum.example";
  const request=(path,subject,body,extra={})=>new Request(origin+path,{
    method:body===undefined?"GET":"POST",
    headers:{...(subject?{"test-subject":subject}:{}),"x-plenum-network":"base","content-type":"application/json","x-plenum":"workspace",origin,...extra},
    ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  assert.equal((await api.GET(request("/api/workspace"))).status,401);
  const first=await (await api.GET(request("/api/workspace","alpha"))).json();
  assert.ok(first.issuer);
  assert.equal(first.revision,0);
  assert.equal(first.feed,undefined);
  const beta=await (await api.GET(request("/api/workspace","beta"))).json();
  assert.notEqual(first.issuer,beta.issuer);
  const profile={username:"api_alpha",biography:"",photo:null};
  assert.equal((await api.profilePost(request("/api/profile","alpha",profile))).status,200);
  assert.deepEqual((await (await api.profileGet(request("/api/profile","alpha"))).json()).profile,profile);
  assert.equal((await (await api.profileGet(request("/api/profile","beta"))).json()).profile.username,"");
  assert.equal((await api.profilePost(request("/api/profile","beta",profile))).status,409);
  assert.equal((await api.profilePost(request("/api/profile","alpha",profile,{origin:"https://other.example"}))).status,403);
});

test("snapshot import preserves original rows and refuses to overwrite a different destination", async () => {
  const {importSnapshot, readSnapshot, snapshotDigest}=await import("../../lib/mongo-migration.ts");
  const target=client.db(db.databaseName+"_import");
  try {
    const snapshot=await readSnapshot(db);
    const result=await importSnapshot(client,target,snapshot);
    assert.equal(result.alreadyImported,false);
    assert.equal(snapshotDigest(await readSnapshot(target)),snapshotDigest(snapshot));
    assert.equal((await importSnapshot(client,target,snapshot)).alreadyImported,true);
    const changed=structuredClone(snapshot);changed.profiles[0].biography="changed";
    await assert.rejects(importSnapshot(client,target,changed),/already contains/);
    assert.equal(snapshotDigest(await readSnapshot(target)),snapshotDigest(snapshot));
  } finally {await target.dropDatabase();}
});
