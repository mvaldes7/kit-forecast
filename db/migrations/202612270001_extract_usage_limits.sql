-- Kit Forecast persistent daily Gemini usage limits & paid-tier pause (Neon Postgres)
--
-- STATUS: UNAPPLIED. Do not run against any remote database until Mike has reviewed
-- and approved it. Intended for a SEPARATE Neon Free project dedicated to Kit Forecast
-- (never the Family To-Do database or Job Buddy database).
--
-- NEON ROLE GOTCHA:
-- Roles created through the Neon Console or Neon API/CLI (`neonctl roles create`) are
-- silently added to `neon_superuser` (read/write all data, CREATEROLE, BYPASSRLS), and
-- the owner cannot revoke it. Least-privilege Neon roles MUST be created via SQL as the
-- database owner (`CREATE ROLE ... LOGIN PASSWORD ...`). Never put a password in this
-- migration; set the password out of band as the database owner:
--   ALTER ROLE kit_forecast_extract WITH PASSWORD '<strong-random-password>';
-- Note: Neon's connection pooler can cache a deleted role's OID for a while.
--
-- Least-privilege design:
-- * `kit_forecast_extract` has ZERO table privileges (cannot read, truncate, reset caps,
--   or clear the billing pause). It only has EXECUTE on the two SECURITY DEFINER functions
--   below, both with `set search_path = ''`.
-- * Pausing / resuming manually as the database owner (Neon SQL Editor):
--   - Immediate pause across all live instances (no redeploy):
--       INSERT INTO public.extract_billing_pause (id, reason)
--       VALUES (1, 'manual')
--       ON CONFLICT (id) DO UPDATE SET reason = excluded.reason, paused_at = pg_catalog.now();
--   - Resume (existing warm instances pick up the change automatically on the next request):
--       DELETE FROM public.extract_billing_pause WHERE id = 1;

-- ---------------------------------------------------------------- least-privilege server role
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'kit_forecast_extract') then
    create role kit_forecast_extract login noinherit nobypassrls nocreatedb nocreaterole connection limit 5;
  end if;
end;
$$;

-- ---------------------------------------------------------------- tables
create table public.extract_billing_pause (
  id         smallint    primary key default 1,
  reason     text        not null,
  paused_at  timestamptz not null default pg_catalog.now(),
  constraint extract_billing_pause_singleton check (id = 1),
  constraint extract_billing_pause_reason_len check (char_length(reason) between 1 and 120)
);

comment on table public.extract_billing_pause is
  'Singleton row (id=1) present while PDF extraction is paused due to a billing/paid-tier signal or manual operator pause.';

create table public.extract_usage_global (
  day         date        primary key,
  calls       integer     not null default 0,
  updated_at  timestamptz not null default pg_catalog.now(),
  constraint extract_usage_global_calls_cap check (calls between 0 and 100)
);

comment on table public.extract_usage_global is
  'Global daily Gemini extraction calls per America/Los_Angeles calendar day (hard cap: 100). Rows older than 48 hours are deleted on the next extraction request (old rows remain while idle).';

create table public.extract_usage_ip (
  day         date        not null,
  ip_hash     text        not null,
  calls       integer     not null default 0,
  updated_at  timestamptz not null default pg_catalog.now(),
  primary key (day, ip_hash),
  constraint extract_usage_ip_hash_format check (ip_hash ~ '^[0-9a-f]{64}$'),
  constraint extract_usage_ip_calls_cap check (calls between 0 and 15)
);

comment on table public.extract_usage_ip is
  'Per-IP daily Gemini extraction calls per America/Los_Angeles calendar day (cap: 15). Stores daily-rotated salted SHA-256 IP hashes only (never raw IPs). Rows older than 48 hours are deleted on the next extraction request (old rows remain while idle).';

create index extract_usage_ip_updated_at_idx on public.extract_usage_ip (updated_at);
create index extract_usage_global_updated_at_idx on public.extract_usage_global (updated_at);

revoke all on table public.extract_billing_pause from public, kit_forecast_extract;
revoke all on table public.extract_usage_global from public, kit_forecast_extract;
revoke all on table public.extract_usage_ip from public, kit_forecast_extract;

-- ---------------------------------------------------------------- atomic reservation RPC
-- Single consistent transaction-scoped advisory lock serializes pause checks, cap checks,
-- counter updates, pause writes, and 48-hour retention cleanup across concurrent requests
-- and multiple serverless instances.
create function public.extract_usage_reserve(
  p_day date,
  p_ip_hash text,
  p_global_cap integer default 100,
  p_ip_cap integer default 15
)
returns table (
  status text,
  global_count integer,
  ip_count integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := coalesce(p_day, (pg_catalog.now() at time zone 'America/Los_Angeles')::date);
  v_global integer;
  v_ip integer;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid ip_hash' using errcode = '22023';
  end if;
  if p_global_cap is null or p_global_cap < 1 or p_global_cap > 100 then
    raise exception 'invalid global_cap' using errcode = '22023';
  end if;
  if p_ip_cap is null or p_ip_cap < 1 or p_ip_cap > 15 then
    raise exception 'invalid ip_cap' using errcode = '22023';
  end if;

  -- Consistent lock shared with extract_usage_set_billing_paused()
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('kit_forecast:extract_usage', 0)
  );

  -- 48-hour retention cleanup for stale daily counter rows
  delete from public.extract_usage_ip
    where updated_at < pg_catalog.now() - interval '48 hours';
  delete from public.extract_usage_global
    where updated_at < pg_catalog.now() - interval '48 hours';

  -- 1. Check billing pause before modifying any counter
  if exists (select 1 from public.extract_billing_pause where id = 1) then
    return query select 'billing_paused'::text, 0, 0;
    return;
  end if;

  -- 2. Read existing counts (defaulting to 0) without inserting any rows yet
  select coalesce(
    (select g.calls from public.extract_usage_global g where g.day = v_day),
    0
  ) into v_global;

  select coalesce(
    (select i.calls from public.extract_usage_ip i where i.day = v_day and i.ip_hash = p_ip_hash),
    0
  ) into v_ip;

  -- 3. Check both caps before writing either counter (rejected requests write no rows)
  if v_global >= p_global_cap then
    return query select 'global_daily_cap'::text, v_global, v_ip;
    return;
  end if;

  if v_ip >= p_ip_cap then
    return query select 'ip_daily_cap'::text, v_global, v_ip;
    return;
  end if;

  -- 4. Upsert both counters atomically inside the same transaction
  insert into public.extract_usage_global (day, calls, updated_at)
    values (v_day, 1, pg_catalog.now())
    on conflict (day) do update
      set calls = public.extract_usage_global.calls + 1,
          updated_at = pg_catalog.now()
    returning calls into v_global;

  insert into public.extract_usage_ip (day, ip_hash, calls, updated_at)
    values (v_day, p_ip_hash, 1, pg_catalog.now())
    on conflict (day, ip_hash) do update
      set calls = public.extract_usage_ip.calls + 1,
          updated_at = pg_catalog.now()
    returning calls into v_ip;

  return query select 'ok'::text, v_global, v_ip;
end;
$$;

revoke all on function public.extract_usage_reserve(date, text, integer, integer) from public;
grant execute on function public.extract_usage_reserve(date, text, integer, integer) to kit_forecast_extract;

-- ---------------------------------------------------------------- persistent billing pause RPC
create function public.extract_usage_set_billing_paused(p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := left(coalesce(nullif(btrim(p_reason), ''), 'paid_tier_signal'), 120);
begin
  -- Consistent lock shared with extract_usage_reserve()
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('kit_forecast:extract_usage', 0)
  );

  insert into public.extract_billing_pause (id, reason, paused_at)
    values (1, v_reason, pg_catalog.now())
    on conflict (id) do update
      set reason = excluded.reason,
          paused_at = pg_catalog.now();

  return true;
end;
$$;

revoke all on function public.extract_usage_set_billing_paused(text) from public;
grant execute on function public.extract_usage_set_billing_paused(text) to kit_forecast_extract;
