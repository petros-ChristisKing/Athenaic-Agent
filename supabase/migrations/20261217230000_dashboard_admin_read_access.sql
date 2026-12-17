-- Who may use the admin dashboard. Rows are added by hand, one per person.
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.admins enable row level security;
create policy admins_self_read on public.admins for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Read-only access for admins. Nothing here allows inserting, changing or deleting.
create policy admin_read on public.spirit_rules   for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.knowledge      for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.conversations  for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.events         for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.enquiries      for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.bookings       for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.open_questions for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.model_usage    for select to authenticated using ((select public.is_admin()));
create policy admin_read on public.notifications  for select to authenticated using ((select public.is_admin()));
-- Settings: everything except the private schedule token.
create policy admin_read on public.settings for select to authenticated
  using ((select public.is_admin()) and key <> 'cron_token');

grant select on public.spirit_rules, public.knowledge, public.conversations, public.events, public.enquiries,
  public.bookings, public.open_questions, public.model_usage, public.notifications, public.settings, public.admins to authenticated;
