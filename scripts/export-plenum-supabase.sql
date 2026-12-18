-- Read-only consistent snapshot, run only via an authorized SQL console on
-- the restored ORIGINAL Plenum database. Save 'snapshot' column privately as
-- JSON. Do not expose the raw snapshot to logs, chat, or source control.
select jsonb_build_object(
  'version',1,
  'profiles',coalesce((select jsonb_agg(to_jsonb(p) order by p.owner) from public.plenum_profiles p),'[]'::jsonb),
  'workspaces',coalesce((select jsonb_agg(to_jsonb(w) order by w.owner) from public.plenum_workspaces w),'[]'::jsonb),
  'receipts',coalesce((select jsonb_agg(to_jsonb(r) order by r.tx) from plenum_private.receipts r),'[]'::jsonb)
) as snapshot;
