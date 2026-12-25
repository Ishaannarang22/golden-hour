-- Everything about a person hangs off users.id, so deleting that row deletes all of it.
-- Secrets (session tokens, agent keys, sign-in codes) are stored only as SHA-256 hashes.

create table users (
  id text primary key,                         -- the Neon Auth user id
  email text not null,
  name text not null default '',
  time_zone text not null default '',
  analytics boolean not null default true,
  analytics_id uuid not null default gen_random_uuid(),   -- what analytics sees instead of the user id
  created_at timestamptz not null default now()
);

-- One dashboard per person. Every change locks this row, so changes happen one after another.
create table dashboards (
  user_id text primary key references users (id) on delete cascade,
  state jsonb not null,
  rev integer not null default 1,              -- goes up with every change
  cmd_seq integer not null default 0,          -- the last command sent to open tabs
  next_run timestamptz,                        -- when something is next due: a schedule, an expiring card, the end of a view
  agent_at timestamptz,                        -- the last agent call, so tabs check more often for a while
  updated_at timestamptz not null default now()
);

-- Things to do in open tabs right now, such as starting the focus timer. Gone after two minutes.
create table commands (
  user_id text not null references dashboards (user_id) on delete cascade,
  seq integer not null,
  cmd jsonb not null,
  expires_at timestamptz not null,
  primary key (user_id, seq)
);

-- Open tabs and what each last reported (focus timer, sound, photo).
create table tabs (
  user_id text not null references users (id) on delete cascade,
  tab_id text not null,
  time_zone text not null default '',
  presence jsonb,
  seen_at timestamptz not null default now(),
  primary key (user_id, tab_id)
);

-- The latest calendar events and layout a tab reported, for agents to read.
create table snapshots (
  user_id text primary key references users (id) on delete cascade,
  calendar jsonb,
  calendar_at timestamptz,
  layout jsonb,
  layout_at timestamptz
);

-- Ops already applied, so an offline queue can be sent again safely.
create table applied_ops (
  user_id text not null references users (id) on delete cascade,
  op_id text not null,
  at timestamptz not null default now(),
  primary key (user_id, op_id)
);
create index applied_ops_at on applied_ops (at);

-- Signed-in browsers.
create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references users (id) on delete cascade,
  token_hash text not null unique,
  label text not null default '',
  created_at timestamptz not null default now(),
  last_used timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user on sessions (user_id);

-- One-time codes that hand a sign-in to the extension.
create table sign_in_codes (
  code_hash text primary key,
  user_id text not null references users (id) on delete cascade,
  extension_id text not null,
  challenge text not null,
  expires_at timestamptz not null
);
create index sign_in_codes_user on sign_in_codes (user_id);

-- Agents: ones that hold a key (kind 'key'), and ones that signed in with OAuth (kind 'oauth').
create table agent_keys (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references users (id) on delete cascade,
  kind text not null check (kind in ('key', 'oauth')),
  name text not null,
  level text not null check (level in ('read', 'show', 'full')),
  key_hash text unique,
  client_id text,
  created_at timestamptz not null default now(),
  last_used timestamptz,
  revoked_at timestamptz,
  check ((kind = 'key' and key_hash is not null) or (kind = 'oauth' and client_id is not null))
);
create unique index agent_keys_client on agent_keys (user_id, client_id) where kind = 'oauth';
create unique index agent_keys_name on agent_keys (user_id, lower(name)) where revoked_at is null;

create table email_prefs (
  user_id text primary key references users (id) on delete cascade,
  morning boolean not null default false,
  weekly boolean not null default false,
  token text not null unique,                  -- in unsubscribe links; all it can do is turn emails off
  morning_sent date,
  weekly_sent date
);

-- Counts per minute or hour. Buckets are hashes, so no addresses are kept here.
create table rate_limits (
  bucket text primary key,
  count integer not null,
  resets_at timestamptz not null
);
create index rate_limits_resets on rate_limits (resets_at);
