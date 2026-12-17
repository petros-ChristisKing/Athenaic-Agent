create extension if not exists pg_cron;

-- The 24-month rule: personal details removed, the record that something happened stays.
create or replace function public.retention_cleanup() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select distinct email from public.enquiries
           where email is not null and created_at < now() - interval '24 months' loop
    n := n + public.remove_personal_details(r.email, 'automatic: 24 months');
  end loop;
  perform set_config('athenaic.redaction', 'on', true);
  update public.events set payload = jsonb_build_object('removed', true), redacted = true
   where not redacted and actor in ('visitor','soul','body') and at < now() - interval '24 months';
  perform set_config('athenaic.redaction', 'off', true);
  return n;
end $$;
revoke all on function public.retention_cleanup() from public, anon, authenticated;

-- A private token so only the schedule can trigger the daily check.
insert into public.settings (key, value)
values ('cron_token', jsonb_build_object('token', encode(extensions.gen_random_bytes(24), 'hex')))
on conflict (key) do nothing;;
