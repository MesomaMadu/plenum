-- Only the server contacts PostgREST. The publishable API key alone grants
-- no rows. Enroll the SHA-256 fingerprint of a random 32-byte server token
-- separately. No provider identifiers or access tokens are stored here.
create schema plenum_private;
revoke all on schema plenum_private from public, anon, authenticated;
grant usage on schema plenum_private to anon;

create table plenum_private.profile_clients (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{64}$')
);
alter table plenum_private.profile_clients enable row level security;
revoke all on plenum_private.profile_clients from public, anon, authenticated;
grant select on plenum_private.profile_clients to anon;
create policy "Match a registered profile server" on plenum_private.profile_clients
  for select to anon using (
    fingerprint = (select encode(sha256(convert_to(
      nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-plenum-access',
      'UTF8')), 'hex'))
  );

-- This helper runs as the caller, so the policy above applies to the lookup.
create function plenum_private.profile_owner() returns text
language sql stable security invoker set search_path = ''
as $$
  select nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-plenum-owner'
  where exists (select 1 from plenum_private.profile_clients)
$$;
revoke all on function plenum_private.profile_owner() from public, anon, authenticated;
grant execute on function plenum_private.profile_owner() to anon;

create table public.plenum_profiles (
  owner text primary key check (owner ~ '^[0-9a-f]{64}$'),
  username text unique check (username ~ '^[a-z0-9_]{3,24}$'),
  biography text not null default '' check (char_length(biography) <= 200),
  photo text check (octet_length(photo) <= 100000 and photo like 'data:image/jpeg;base64,/9j/%')
);
alter table public.plenum_profiles enable row level security;
revoke all on public.plenum_profiles from public, anon, authenticated;
grant select, insert, update on public.plenum_profiles to anon;
create policy "Read own profile" on public.plenum_profiles
  for select to anon using (owner = (select plenum_private.profile_owner()));
create policy "Create own profile" on public.plenum_profiles
  for insert to anon with check (owner = (select plenum_private.profile_owner()));
create policy "Edit own profile" on public.plenum_profiles
  for update to anon using (owner = (select plenum_private.profile_owner()))
  with check (owner = (select plenum_private.profile_owner()));
