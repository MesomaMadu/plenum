-- The per-request server secret is validated by profile_owner(). No direct
-- browser access. Application-scoped reads never satisfy a write policy.
create table public.plenum_workspaces (
  owner text primary key check (owner ~ '^[0-9a-f]{64}$'),
  integration uuid unique not null default gen_random_uuid(),
  revision bigint not null default 0 check (revision >= 0),
  lock_id uuid not null default gen_random_uuid(),
  challenge text,
  issuer text not null,
  state jsonb not null check (jsonb_typeof(state) = 'object')
);
alter table public.plenum_workspaces enable row level security;
revoke all on public.plenum_workspaces from public, anon, authenticated;
grant select on public.plenum_workspaces to anon;
grant insert(owner,issuer,state) on public.plenum_workspaces to anon;
grant update(state,revision,lock_id,challenge) on public.plenum_workspaces to anon;
create policy "Workspace access" on public.plenum_workspaces for select to anon using (
 owner = (select plenum_private.profile_owner()) or
 'app:' || integration::text = (select plenum_private.profile_owner())
);
create policy "Open workspace" on public.plenum_workspaces for insert to anon
 with check (owner = (select plenum_private.profile_owner()));
create policy "Workspace changes" on public.plenum_workspaces for update to anon
 using (owner = (select plenum_private.profile_owner()))
 with check (owner = (select plenum_private.profile_owner()));

-- A successful transfer can settle only one request across all workspaces.
create table plenum_private.receipts (
  tx text primary key check (tx ~ '^0x[0-9a-f]{64}$'),
  owner text not null,
  request_id bigint not null,
  unique(owner,request_id)
);
alter table plenum_private.receipts enable row level security;
revoke all on plenum_private.receipts from public, anon, authenticated;
grant insert on plenum_private.receipts to anon;
create policy "Claim own receipt" on plenum_private.receipts for insert to anon
 with check (owner = (select plenum_private.profile_owner()));
create function plenum_private.claim_payment() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into plenum_private.receipts(tx,owner,request_id)
    select e #>> '{payment,hash}', new.owner, (e->>'id')::bigint
    from jsonb_array_elements(new.state->'entries') e
    where e #>> '{payment,hash}' is not null
    except
    select e #>> '{payment,hash}', old.owner, (e->>'id')::bigint
    from jsonb_array_elements(old.state->'entries') e
    where e #>> '{payment,hash}' is not null;
  return new;
end; $$;
revoke all on function plenum_private.claim_payment() from public, anon, authenticated;
create trigger claim_transfer before update of state on public.plenum_workspaces
 for each row execute function plenum_private.claim_payment();
