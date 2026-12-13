-- Evaluate the request header once for the statement, even during key rotation.
alter policy "Match a registered profile server" on plenum_private.profile_clients
  using (
    fingerprint = encode(sha256(convert_to(
      nullif((select current_setting('request.headers', true)), '')::jsonb ->> 'x-plenum-access',
      'UTF8')), 'hex')
  );
