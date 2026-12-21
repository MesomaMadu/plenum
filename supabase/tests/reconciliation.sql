-- Run only in an isolated test database.
begin;
insert into plenum_private.profile_clients values (encode(sha256(convert_to('test-only','UTF8')),'hex'));
set local role anon;
do $test$
declare
  alice text := repeat('a',64);
  bob text := repeat('b',64);
  a jsonb := jsonb_build_object('hash','0x'||repeat('a',64),'recipient','supplier');
  b jsonb := jsonb_build_object('hash','0x'||repeat('b',64),'recipient','supplier');
  entry jsonb := '{"id":1,"vendor":"supplier","payment":{}}';
begin
  perform set_config('request.headers',jsonb_build_object('x-plenum-access','test-only','x-plenum-owner',alice)::text,true);
  insert into public.plenum_workspaces(owner,issuer,state) values(alice,'test','{"entries":[]}');
  entry := jsonb_set(entry,'{payment,receipts}',jsonb_build_array(a));
  update public.plenum_workspaces set state=jsonb_build_object('entries',jsonb_build_array(entry)) where owner=alice;
  entry := jsonb_set(entry,'{payment,receipts}',jsonb_build_array(a,b));
  entry := jsonb_set(entry,'{payment,hash}',b->'hash');
  update public.plenum_workspaces set state=jsonb_build_object('entries',jsonb_build_array(entry)) where owner=alice;
  update public.plenum_workspaces set state=state where owner=alice;
  perform set_config('request.headers',jsonb_build_object('x-plenum-access','test-only','x-plenum-owner',bob)::text,true);
  insert into public.plenum_workspaces(owner,issuer,state) values(bob,'test','{"entries":[]}');
  begin
    entry := jsonb_set(entry,'{payment}',jsonb_build_object('receipts',jsonb_build_array(a)));
    update public.plenum_workspaces set state=jsonb_build_object('entries',jsonb_build_array(entry)) where owner=bob;
    raise exception 'Partial receipt replay succeeded';
  exception when unique_violation then null;
  end;
end $test$;
reset role;
do $$ begin
  if (select count(*) from plenum_private.receipts where owner=repeat('a',64))<>2 then
    raise exception 'Expected exactly two receipts';
  end if;
end $$;
rollback;
