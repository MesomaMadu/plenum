# Plenum storage-only migration

Status: storage candidate tested on an isolated Render deployment with a separate
Privy app and Atlas project. Recovered source records were independently matched
in the production Atlas destination; no source records were used in staging.
Authentication and workspace load survived a redeploy. Production remains on
Supabase until a restricted production network route is approved and tested.
No policy engine, wallet, approval, or payment semantics are changed.

## What changes
- MongoDB is selectable with `PLENUM_STORAGE=mongodb`, using an Atlas SRV
  connection string provided **only** as the Vercel server secret `MONGODB_URI`.
  Default is the existing Supabase adapter; an error never triggers fallback.
- Preserve Privy and hashed owner IDs, integration IDs, encrypted issuer records
  and the current issuer master secret, workspace revisions, CAS locks, spending
  policies and all entries. A uniquely indexed immutable receipt registry is
  updated in the same MongoDB transaction as the workspace.
- Profile usernames retain uniqueness, with the empty username represented as null.
- MongoDB is not contacted from browsers. The existing authenticated refresh
  every five seconds, on focus, and same-browser tab notification remains. Supabase
  Realtime broadcasting is not used in Mongo mode; cross-browser updates arrive
  on periodic refresh. This is the only live-update transport difference.

## Recovery and cutover checklist
1. Recover the original Supabase project; it is paused, and restoration was denied
   due to the two-active-free-project account quota. Use the project's dashboard
   to check if a backup download is available; otherwise restore by explicitly
   freeing an unused free slot, without disrupting Coretta/other apps. Do not
   delete or reset the original. Never use a new empty database as a substitute.
2. Freeze Plenum writes during export/import/cutover. In an authorized console on
   the restored original database, run `scripts/export-plenum-supabase.sql` as a
   single consistent read. Save its JSON snapshot privately (not in git/chat).
   If working from a downloaded Postgres backup, restore it into an isolated
   local Postgres instance and run the same SQL. The original must remain intact.
3. Run `node scripts/import-plenum-mongo.mjs snapshot.json` with Node 24. Compare
   profile/workspace/receipt counts and SHA-256 with source. Include historical
   receipt claims not visible in current workspace entries. Retain original issuer
   ciphertext and `PLENUM_ISSUER_KEY` unchanged. Do not export the master key or
   the Supabase server token into the snapshot. Confirm workspace access with the
   same key in the target before release.
4. Ensure the new isolated Atlas cluster has a database user restricted to the
   Plenum database, TLS and a defined allowlist. User explicitly declined
   unrestricted IP access. Vercel Hobby does not provide fixed egress IPs; don't
   change that rule. Use an approved hosting solution with stable outbound IP or
   separately approved paid static egress. Do not touch Menmo's cluster.
5. In that approved environment, supply the scoped Atlas URI via secure secret
   storage. Run the import with `--apply` only on the empty target. It refuses
   conflicting/nonempty targets and does not overwrite records. It uses a
   transaction, reads the result, and compares content digest. Use `--verify`
   again before cutover. An identical import is a no-op.
6. Run the test gates below against a disposable replica set, then rehearse with
   an authorized real Privy account on a controlled deployment. Do not broadcast
   payments or reveal private profile data in test evidence.
7. With explicit cutover approval, configure `PLENUM_STORAGE=mongodb` and deploy
   the tested commit. Verify login -> workspace, profile, reads, scoped grant,
   approvals, stale revision, cross-account isolation and simulated receipt claims.
   Preserve old DB as read-only recovery source. If rollback is needed after any
   Mongo writes, first reconcile/export those writes; never blindly revert to a
   stale database, which could allow a duplicate payment.

## Test gates
- `npm test`: existing tests and snapshot verification unit tests.
- `npm run test:mongo`: creates disposable local MongoDB 8 replica set; if the
  test host cannot run 8's build, use `MONGOMS_VERSION=7.0.24 npm run test:mongo`
  for the compatible transaction semantics. Target Atlas 8 must still be verified.
  Optional `PLENUM_TEST_MONGO_URI` must be restricted to a disposable test
  environment; the tests generate a fresh random database then drop it.
- `npm run typecheck`, `npm run lint`, `npm run build`, `git diff --check`.
- Existing production storage and all other projects must remain unchanged until approved.
