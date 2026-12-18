// Run with Node 24. Use a secure local snapshot, never commit or paste it.
import { readFile } from "node:fs/promises";
import { MongoClient } from "mongodb";
import { validateSnapshot, snapshotDigest, importSnapshot, readSnapshot } from "../lib/mongo-migration.ts";
const [file, flag] = process.argv.slice(2);
if (!file || (flag && !["--apply","--verify"].includes(flag))) {
  console.error("Usage: node scripts/import-plenum-mongo.mjs snapshot.json [--apply|--verify]");
  process.exit(2);
}
let client;
try {
  const s=validateSnapshot(JSON.parse(await readFile(file,"utf8")));
  const digest=snapshotDigest(s);
  console.log(JSON.stringify({profiles:s.profiles.length,workspaces:s.workspaces.length,receipts:s.receipts.length,sha256:digest,mode:flag||"dry-run"}));
  if (flag) {
    const uri=process.env.MONGODB_URI;
    if(!uri?.startsWith("mongodb+srv://")) throw Error("Set the scoped Atlas URI securely");
    client=new MongoClient(uri,{tls:true,serverSelectionTimeoutMS:10000,maxPoolSize:5});
    await client.connect();
    const db=client.db("plenum");
    const result=flag==="--apply"?await importSnapshot(client,db,s):{digest:snapshotDigest(await readSnapshot(db))};
    if (result.digest!==digest) throw Error("Snapshot mismatch");
    console.log(JSON.stringify({verified:true,sha256:digest}));
  }
} catch {
  console.error("Migration validation or verification failed. No overwrite was authorized. Inspect the private snapshot and destination before retrying.");
  process.exitCode=1;
} finally {await client?.close();}
