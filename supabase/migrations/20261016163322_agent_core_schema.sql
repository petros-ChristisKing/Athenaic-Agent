-- Athenaic Company Agent: core tables. All locked to the server (row level security on, no public policies).

-- SPIRIT: purpose, laws, limits. Changed only by Petros.
create table public.spirit_rules (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('purpose','law','value','voice','goal','never','handover','rest')),
  text text not null,
  source text,
  active boolean not null default true,
  changed_by text not null default 'petros',
  created_at timestamptz not null default now()
);

-- SOUL: approved knowledge the agent reads.
create table public.knowledge (
  id bigint generated always as identity primary key,
  source text not null,
  title text not null,
  url text,
  body text not null,
  use text not null default 'full' check (use in ('full','internal','data_terms')),
  active boolean not null default true,
  approved_by text,
  updated_at timestamptz not null default now()
);

-- Settings: fit rule, limits, rest day, credit.
create table public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Conversations (website, other AIs, tests).
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('web','mcp','test')),
  visitor_key text,
  demo boolean not null default false,
  language text,
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  message_count int not null default 0
);

-- THE RECORD: every step. Append-only.
create table public.events (
  id bigint generated always as identity primary key,
  conversation_id uuid references public.conversations(id),
  at timestamptz not null default now(),
  actor text not null check (actor in ('visitor','soul','spirit','body','system','petros')),
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  redacted boolean not null default false
);
create index on public.events (conversation_id, at);

create or replace function public.events_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'The record cannot be deleted';
  end if;
  if coalesce(current_setting('athenaic.redaction', true), '') <> 'on' then
    raise exception 'The record cannot be changed';
  end if;
  return new;
end $$;

create trigger events_no_update_delete before update or delete on public.events
  for each row execute function public.events_append_only();

create or replace function public.events_no_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The record cannot be emptied';
end $$;
create trigger events_no_truncate before truncate on public.events
  for each statement execute function public.events_no_truncate();

-- Enquiries (from the agent and, later, the contact form).
create table public.enquiries (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations(id),
  kind text not null check (kind in ('company_agent','partnership','service','other')),
  name text, email text, company text, role text,
  answers jsonb not null default '{}'::jsonb,
  summary text,
  clear_fit boolean,
  status text not null default 'new' check (status in ('new','booked','waiting_reply','replied','closed')),
  reply_due date,
  source text not null default 'agent' check (source in ('agent','form')),
  demo boolean not null default false,
  created_at timestamptz not null default now(),
  personal_removed_at timestamptz
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid references public.enquiries(id),
  cal_uid text,
  starts_at timestamptz,
  status text not null default 'booked' check (status in ('booked','cancelled','rescheduled','done','no_show')),
  demo boolean not null default false,
  created_at timestamptz not null default now()
);

-- Questions it could not answer, for Petros.
create table public.open_questions (
  id bigint generated always as identity primary key,
  conversation_id uuid references public.conversations(id),
  question text not null,
  status text not null default 'open' check (status in ('open','answered','dismissed')),
  answer text,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);

-- Model usage, for credit warnings.
create table public.model_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  conversation_id uuid references public.conversations(id),
  model text not null,
  purpose text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cost_usd numeric(12,6) not null default 0
);

-- Emails sent.
create table public.notifications (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  to_address text,
  subject text,
  status text not null default 'queued',
  detail text
);

-- Remove a person's details on request (or after 24 months). Only a person can run this.
create or replace function public.remove_personal_details(p_email text, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int := 0; conv uuid[];
begin
  select array_agg(distinct conversation_id) into conv from public.enquiries where lower(email) = lower(p_email);
  update public.enquiries set name = null, email = null, company = null, role = null,
         answers = '{}'::jsonb, summary = '[removed]', personal_removed_at = now()
   where lower(email) = lower(p_email);
  get diagnostics n = row_count;
  perform set_config('athenaic.redaction', 'on', true);
  update public.events set payload = jsonb_build_object('removed', true), redacted = true
   where conversation_id = any(coalesce(conv, '{}')) and actor in ('visitor','soul','body');
  perform set_config('athenaic.redaction', 'off', true);
  insert into public.events (actor, type, payload)
   values ('petros', 'personal_details_removed', jsonb_build_object('enquiries', n, 'reason', p_reason));
  return n;
end $$;

revoke all on function public.remove_personal_details(text, text) from public, anon, authenticated;

-- Lock everything to the server.
alter table public.spirit_rules enable row level security;
alter table public.knowledge enable row level security;
alter table public.settings enable row level security;
alter table public.conversations enable row level security;
alter table public.events enable row level security;
alter table public.enquiries enable row level security;
alter table public.bookings enable row level security;
alter table public.open_questions enable row level security;
alter table public.model_usage enable row level security;
alter table public.notifications enable row level security;;
