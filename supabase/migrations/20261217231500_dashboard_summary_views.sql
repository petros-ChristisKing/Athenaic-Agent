-- One row per conversation, worked out in the database so the dashboard never has to page through raw events.
-- security_invoker: the caller's row-level security applies, so only admins see rows.
create or replace view public.conversation_summary with (security_invoker = true) as
select
  c.id,
  c.channel,
  c.demo,
  (c.demo or c.channel = 'test') as is_test,
  c.started_at,
  c.last_at,
  c.message_count,
  fm.text as first_message,
  fm.from_page,
  exists (select 1 from public.events e where e.conversation_id = c.id and e.type = 'booking_confirmed') as booked,
  exists (select 1 from public.events e where e.conversation_id = c.id and e.type = 'enquiry_saved') as enquiry,
  (select count(*) from public.events e
    where e.conversation_id = c.id and e.type = 'reply_check' and e.payload->>'ok' = 'false')::int as blocked,
  (select count(*) from public.events e
    where e.conversation_id = c.id and e.type = 'reply_check_after_rewrite' and e.payload->>'ok' = 'false')::int as fallbacks,
  exists (select 1 from public.events e where e.conversation_id = c.id and e.type = 'model_failed') as failed,
  (select coalesce(sum(m.cost_usd), 0) from public.model_usage m where m.conversation_id = c.id) as cost_usd
from public.conversations c
left join lateral (
  select e.payload->>'text' as text, e.payload->>'from_page' as from_page
  from public.events e
  where e.conversation_id = c.id and e.type = 'visitor_message'
  order by e.id
  limit 1
) fm on true;

-- Model spend per Athens day, purpose and model.
create or replace view public.model_usage_daily with (security_invoker = true) as
select
  (m.at at time zone 'Europe/Athens')::date as day,
  m.purpose,
  m.model,
  count(*)::int as calls,
  sum(m.cost_usd) as cost_usd,
  sum(m.input_tokens)::bigint as input_tokens,
  sum(m.cache_read_tokens)::bigint as cache_read_tokens,
  sum(m.cache_write_tokens)::bigint as cache_write_tokens
from public.model_usage m
group by 1, 2, 3;

revoke all on public.conversation_summary, public.model_usage_daily from public, anon;
grant select on public.conversation_summary, public.model_usage_daily to authenticated;

create index if not exists model_usage_conversation_id_idx on public.model_usage (conversation_id);
create index if not exists events_type_idx on public.events (type);
