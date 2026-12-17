-- Removes whole <div> blocks (with everything nested inside) whose opening tag matches a marker:
-- class names containing "demo" or "tpl", or the hidden attribute.
create or replace function public.strip_demo_blocks(html text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  t text := coalesce(html, '');
  marker text := '<div\s[^>]*?(class="[^"]*(demo|tpl)[^"]*"|\shidden[\s>=])[^>]*>';
  s int; pos int; depth int; nxt_open int; nxt_close int; guard int := 0;
begin
  loop
    s := regexp_instr(t, marker, 1, 1, 0, 'i');
    exit when s = 0 or guard > 500;
    guard := guard + 1;
    pos := s + 4; depth := 1;
    while depth > 0 loop
      nxt_open := regexp_instr(t, '<div[\s>]', pos, 1, 0, 'i');
      nxt_close := regexp_instr(t, '</div>', pos, 1, 0, 'i');
      exit when nxt_close = 0;
      if nxt_open > 0 and nxt_open < nxt_close then
        depth := depth + 1; pos := nxt_open + 4;
      else
        depth := depth - 1; pos := nxt_close + 6;
      end if;
    end loop;
    if depth > 0 then
      t := substr(t, 1, s - 1); -- unbalanced: cut to end, safest
    else
      t := substr(t, 1, s - 1) || ' ' || substr(t, pos);
    end if;
  end loop;
  return t;
end $$;
revoke all on function public.strip_demo_blocks(text) from public, anon, authenticated;;
