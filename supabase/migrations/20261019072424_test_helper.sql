create or replace function public.test_send(p_test int, p_model text, p_message text, p_conv uuid default null, p_step int default 1, p_extra jsonb default '{}'::jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare rid bigint;
begin
  select net.http_post(
    url := 'https://yfzcndcptxksshgmadcy.supabase.co/functions/v1/agent',
    body := jsonb_build_object('message', p_message, 'channel', 'test', 'model', p_model)
            || case when p_conv is null then '{}'::jsonb else jsonb_build_object('conversation_id', p_conv) end || p_extra,
    headers := jsonb_build_object('content-type', 'application/json', 'x-test-token', (select value->>'token' from public.settings where key = 'cron_token')),
    timeout_milliseconds := 120000) into rid;
  insert into public.test_runs (test_no, model, step, message, request_id, conversation_id) values (p_test, p_model, p_step, p_message, rid, p_conv);
  return rid;
end $$;
revoke all on function public.test_send(int, text, text, uuid, int, jsonb) from public, anon, authenticated;

create or replace view public.test_results with (security_invoker = true) as
select t.id, t.test_no, t.model, t.step, t.message, r.status_code,
  (r.content::jsonb)->>'conversation_id' as conversation_id,
  (r.content::jsonb)->>'reply' as reply
from public.test_runs t left join net._http_response r on r.id = t.request_id;
revoke all on public.test_results from public, anon, authenticated;

select public.test_send(0, 'claude-sonnet-5-5', 'Hello');
select public.test_send(0, 'claude-haiku-5-5', 'Hello');;
