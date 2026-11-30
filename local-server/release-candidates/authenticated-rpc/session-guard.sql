-- Hosted isolated pilot only; not a local migration or production migration.
-- Applied to the empty candidate schema. The internal helper reads only current
-- session existence and account state and does not expose auth rows or credentials.
create function chs_authenticated_relay_candidate.current_session_live()
returns boolean language sql stable security definer set search_path=pg_catalog as $$
 select coalesce((select auth.uid()) is not null and
  (select auth.jwt()->>'role')='authenticated' and
  (select auth.jwt()->>'is_anonymous')='false' and
  exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.user_id=(select auth.uid()) and s.id::text=(select auth.jwt()->>'session_id')
      and u.deleted_at is null and u.is_anonymous=false
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
      and (s.not_after is null or s.not_after>statement_timestamp())
      and s.created_at<=statement_timestamp()),false)
$$;
revoke all on function chs_authenticated_relay_candidate.current_session_live() from public,anon,authenticated,service_role;
grant execute on function chs_authenticated_relay_candidate.current_session_live() to authenticated;
create policy current_auth_session on chs_authenticated_relay_candidate.mailboxes as restrictive for select to authenticated using ((select chs_authenticated_relay_candidate.current_session_live()));
-- Session existence cannot alone prove timeout policy validity; require bounded
-- pairing expiry, current scope, secure enrollment and real sign-out acceptance.
