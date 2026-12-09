-- OmniStudio Phase 1 schema (run once in Supabase: SQL Editor -> New query -> Run)
create extension if not exists pgcrypto;

-- "Today" always means today in Pakistan (UTC+5, no DST). The daily limit resets at 12:00 AM PKT.
create or replace function pk_today() returns date language sql stable as
$$ select (now() at time zone 'Asia/Karachi')::date $$;

create table if not exists packages (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  price_pkr     int  not null default 0 check (price_pkr >= 0),
  total_credits int  not null check (total_credits >= 0),
  daily_limit   int  not null check (daily_limit >= 0),
  duration_days int  not null default 30 check (duration_days > 0),
  bulk_limit    int  not null default 30 check (bulk_limit > 0),
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists users (
  id                   uuid primary key default gen_random_uuid(),
  username             text not null unique check (username = lower(username)),
  password_hash        text not null,                 -- bcrypt only, never plain text
  display_name         text not null,
  whatsapp             text,
  notes                text,
  package_id           uuid references packages(id),
  credits_balance      int  not null default 0 check (credits_balance >= 0),
  daily_limit          int  not null default 0 check (daily_limit >= 0),   -- per-client override of the package
  daily_used           int  not null default 0 check (daily_used >= 0),
  usage_date           date not null default pk_today(),                    -- day daily_used belongs to (PKT)
  status               text not null default 'active' check (status in ('active','suspended')),
  starts_at            timestamptz not null default now(),
  expires_at           timestamptz not null,
  must_change_password boolean not null default true,
  last_login_at        timestamptz,
  created_at           timestamptz not null default now()
);
create index if not exists users_status_expiry_idx on users (status, expires_at);

create table if not exists credit_logs (
  id            bigserial primary key,
  user_id       uuid not null references users(id) on delete cascade,
  delta         int  not null,
  balance_after int  not null,
  kind          text not null check (kind in ('grant','consume','refund','adjust')),
  reason        text,
  ref           text,
  created_at    timestamptz not null default now()
);
create index if not exists credit_logs_user_idx on credit_logs (user_id, created_at desc);

create table if not exists admin_audit (
  id          bigserial primary key,
  actor       text not null,
  action      text not null,
  target_user uuid,
  details     jsonb not null default '{}'::jsonb,
  ip          text,
  created_at  timestamptz not null default now()
);
create index if not exists admin_audit_created_idx on admin_audit (created_at desc);

-- Only the server (service connection) may touch these tables. Block the public Supabase API entirely.
alter table packages     enable row level security;
alter table users        enable row level security;
alter table credit_logs  enable row level security;
alter table admin_audit  enable row level security;

-- Atomic limit check + deduction. Locks the user row so two parallel requests cannot overspend.
create or replace function consume_credits(p_user uuid, p_cost int, p_reason text default 'generation', p_ref text default null)
returns table (o_ok boolean, o_code text, o_balance int, o_daily_left int, o_daily_limit int, o_expires_at timestamptz)
language plpgsql as $$
declare
  u users%rowtype;
  today date := pk_today();
  code text := 'OK';
begin
  if p_cost is null or p_cost <= 0 then raise exception 'cost must be positive'; end if;
  select * into u from users where users.id = p_user for update;
  if not found then
    return query select false, 'NOT_FOUND', 0, 0, 0, null::timestamptz; return;
  end if;
  if u.usage_date <> today then u.daily_used := 0; u.usage_date := today; end if;   -- midnight PKT reset

  if    u.status <> 'active'                      then code := 'SUSPENDED';
  elsif u.expires_at <= now()                     then code := 'EXPIRED';
  elsif u.daily_used + p_cost > u.daily_limit     then code := 'DAILY_LIMIT';
  elsif u.credits_balance < p_cost                then code := 'NO_CREDITS';
  end if;

  if code = 'OK' then
    update users set credits_balance = credits_balance - p_cost,
                     daily_used = u.daily_used + p_cost, usage_date = today
     where users.id = p_user;
    u.credits_balance := u.credits_balance - p_cost;
    u.daily_used := u.daily_used + p_cost;
    insert into credit_logs (user_id, delta, balance_after, kind, reason, ref)
    values (p_user, -p_cost, u.credits_balance, 'consume', p_reason, p_ref);
  end if;

  return query select code = 'OK', code, u.credits_balance,
                      greatest(0, least(u.daily_limit - u.daily_used, u.credits_balance)),
                      u.daily_limit, u.expires_at;
end $$;

-- Server-side refund (call from the job worker when a generation fails).
create or replace function refund_credits(p_user uuid, p_amount int, p_reason text default 'failed generation', p_ref text default null)
returns int language plpgsql as $$
declare bal int; today date := pk_today();
begin
  if p_amount <= 0 then raise exception 'amount must be positive'; end if;
  update users set credits_balance = credits_balance + p_amount,
                   daily_used = case when usage_date = today then greatest(0, daily_used - p_amount) else daily_used end
   where id = p_user returning credits_balance into bal;
  if bal is null then raise exception 'user not found'; end if;
  insert into credit_logs (user_id, delta, balance_after, kind, reason, ref) values (p_user, p_amount, bal, 'refund', p_reason, p_ref);
  return bal;
end $$;

-- Admin manual add/remove (delta may be negative; balance can never go below 0).
create or replace function admin_adjust_credits(p_user uuid, p_delta int, p_reason text)
returns int language plpgsql as $$
declare bal int;
begin
  update users set credits_balance = credits_balance + p_delta where id = p_user returning credits_balance into bal;
  if bal is null then raise exception 'user not found'; end if;   -- the CHECK (>= 0) rejects overdrafts
  insert into credit_logs (user_id, delta, balance_after, kind, reason) values (p_user, p_delta, bal, 'adjust', p_reason);
  return bal;
end $$;

-- Sample packages (edit freely)
insert into packages (name, price_pkr, total_credits, daily_limit, duration_days, bulk_limit) values
  ('Lite',    2249,  3825, 300, 30, 30),
  ('Starter', 2999,  5100, 400, 30, 30),
  ('Growth',  5499,  9600, 700, 30, 50),
  ('Pro',     8999, 16800, 1200, 30, 100)
on conflict (name) do nothing;

-- =====================================================================
-- PHASE 2 + 3 (safe to run on top of Phase 1; every statement is idempotent)
-- =====================================================================
create table if not exists settings (key text primary key, value text not null);
insert into settings (key, value) values
  ('usd_pkr', '280'),                -- exchange rate used for cost/profit analytics
  ('maintenance', 'off'),            -- 'on' blocks all generation
  ('maintenance_message', 'OmniStudio is under maintenance. Generation will be back shortly.'),
  ('alert_days', '3'),               -- renewal alert window
  ('trial_credits', '50'), ('trial_daily', '50'), ('trial_hours', '24')
on conflict (key) do nothing;

alter table packages add column if not exists max_devices int not null default 1 check (max_devices > 0);
alter table users    add column if not exists max_devices int not null default 1 check (max_devices > 0);
alter table users    add column if not exists is_trial boolean not null default false;
update packages set max_devices = 2 where name = 'Growth' and max_devices = 1;
update packages set max_devices = 3 where name = 'Pro' and max_devices = 1;

create table if not exists user_devices (
  id        bigserial primary key,
  user_id   uuid not null references users(id) on delete cascade,
  device_id text not null,
  user_agent text,
  ip        text,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  unique (user_id, device_id)
);

create table if not exists payments (
  id         bigserial primary key,
  user_id    uuid not null references users(id) on delete cascade,
  amount_pkr int  not null check (amount_pkr >= 0),
  method     text not null check (method in ('jazzcash','easypaisa','bank','cash','other')),
  reference  text,
  note       text,
  package_id uuid references packages(id),
  paid_at    timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists payments_paid_idx on payments (paid_at desc);
create index if not exists payments_user_idx on payments (user_id);

-- What each model costs YOU per generated item (edit these to your real provider prices in Admin > Settings).
create table if not exists model_costs (
  model    text primary key,
  kind     text not null check (kind in ('video','image')),
  cost_usd numeric(10,4) not null default 0 check (cost_usd >= 0),
  active   boolean not null default true
);
insert into model_costs (model, kind, cost_usd) values
  ('OmniFlash Fast','video',0.20), ('Veo 3.1','video',0.60), ('Veo 3.1 Fast','video',0.30), ('Veo 3','video',0.50),
  ('Imagen 4','image',0.04), ('Nano Banana 2','image',0.04), ('GPT Image','image',0.04)
on conflict (model) do nothing;

create table if not exists generations (
  id              bigserial primary key,
  user_id         uuid not null references users(id) on delete cascade,
  model           text not null,
  kind            text not null,
  count           int  not null check (count > 0),
  failed          int  not null default 0,
  credits_charged int  not null,
  unit_cost_usd   numeric(10,4) not null default 0,   -- cost per item frozen at the time of the request
  created_at      timestamptz not null default now()
);
create index if not exists generations_created_idx on generations (created_at desc);
create index if not exists generations_user_idx on generations (user_id);

alter table settings     enable row level security;
alter table user_devices enable row level security;
alter table payments     enable row level security;
alter table model_costs  enable row level security;
alter table generations  enable row level security;

-- Call from your job worker when items of a generation fail: refunds credits and removes the API cost for those items.
create or replace function fail_generation(p_gen bigint, p_count int, p_reason text default 'failed generation')
returns int language plpgsql as $$
declare g generations%rowtype; n int;
begin
  select * into g from generations where id = p_gen for update;
  if not found then raise exception 'generation not found'; end if;
  n := least(p_count, g.count - g.failed);
  if n <= 0 then return 0; end if;
  update generations set failed = failed + n where id = p_gen;
  perform refund_credits(g.user_id, (g.credits_charged / g.count) * n, p_reason, 'gen:' || p_gen);
  return n;
end $$;
