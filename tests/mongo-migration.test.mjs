import test from "node:test";
import assert from "node:assert/strict";
import { validateSnapshot, snapshotDigest } from "../lib/mongo-migration.ts";
const owner = "a".repeat(64), tx = "0x"+"b".repeat(64);
const fixture=()=>({version:1,profiles:[{owner,username:"demo_user",biography:"hello",photo:null}],workspaces:[{
  owner,revision:2,lock_id:"00000000-0000-4000-8000-000000000001",integration:"00000000-0000-4000-8000-000000000002",
  issuer:JSON.stringify({publicKey:"fixture",secret:"ciphertext",iv:"fixture"}),
  challenge:null,state:{policies:[{network:"base"}],entries:[{id:7,payment:{hash:tx},status:"Approved"}]}
}],receipts:[{owner,request_id:7,tx},{owner,request_id:8,tx:"0x"+"c".repeat(64)}]});
test("snapshot includes historical receipts and retains exact original issuer, grant, lock and state",()=>{
  const original=fixture();
  assert.deepEqual(validateSnapshot(original),original);
  assert.equal(snapshotDigest(original),snapshotDigest({...original,receipts:[...original.receipts].reverse()}));
});
test("reject missing current receipts, duplicates, and orphan receipts",()=>{
  const a=fixture();a.receipts.pop();a.receipts.pop();assert.throws(()=>validateSnapshot(a),/receipt/i);
  const b=fixture();b.receipts.push({...b.receipts[0]});assert.throws(()=>validateSnapshot(b),/duplicate/i);
  const c=fixture();c.receipts[0].owner="d".repeat(64);assert.throws(()=>validateSnapshot(c),/owner/i);
});
test("reject unexpected fields and duplicate workspace IDs; digest changes after state change",()=>{
  const a=fixture();a.workspaces.push({...a.workspaces[0]});assert.throws(()=>validateSnapshot(a),/duplicate/i);
  const b=fixture();b.workspaces[0].unexpected="data";assert.throws(()=>validateSnapshot(b));
  const c=fixture(), d=fixture();d.workspaces[0].state.entries[0].status="Paid";assert.notEqual(snapshotDigest(c),snapshotDigest(d));
});
