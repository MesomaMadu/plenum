-- Keep the global transaction primary key and every existing claim.
alter table plenum_private.receipts drop constraint receipts_owner_request_id_key;
create index receipts_request_idx on plenum_private.receipts(owner, request_id);

create or replace function plenum_private.claim_payment() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Wrong-recipient evidence is an alert, never a claim on someone else's receipt.
  with versions as (
    select true as fresh, value as entry from jsonb_array_elements(new.state->'entries')
    union all
    select false, value from jsonb_array_elements(old.state->'entries')
  ), claims as (
    select fresh, (entry->>'id')::bigint as request_id, entry #>> '{payment,hash}' as tx
      from versions where entry #>> '{payment,hash}' is not null
    union
    select fresh, (entry->>'id')::bigint, receipt->>'hash'
      from versions cross join lateral jsonb_array_elements(entry #> '{payment,receipts}') receipt
      where receipt->>'recipient' = entry->>'vendor'
  )
  insert into plenum_private.receipts(tx,owner,request_id)
    select tx,new.owner,request_id from claims where fresh
    except
    select tx,old.owner,request_id from claims where not fresh;
  return new;
end; $$;
revoke all on function plenum_private.claim_payment() from public, anon, authenticated;
-- A deployed server checks this before persisting multi-receipt evidence.
alter table public.plenum_workspaces add column receipt_version smallint not null default 2;
