create or replace function public.html_to_text(html text) returns text
language plpgsql immutable set search_path = '' as $$
declare t text := coalesce(html, '');
begin
  t := regexp_replace(t, '<script[^>]*?>.*?</script>', ' ', 'gi');
  t := regexp_replace(t, '<style[^>]*?>.*?</style>', ' ', 'gi');
  t := regexp_replace(t, '<svg[^>]*?>.*?</svg>', ' ', 'gi');
  t := regexp_replace(t, '<br\s*/?>', E'\n', 'gi');
  t := regexp_replace(t, '</(p|h[1-6]|li|div|section|tr|blockquote)>', E'\n', 'gi');
  t := regexp_replace(t, '<[^>]+>', ' ', 'g');
  t := replace(t, '&nbsp;', ' ');
  t := replace(t, '&amp;', '&'); t := replace(t, '&#038;', '&');
  t := replace(t, '&#8217;', ''''); t := replace(t, '&rsquo;', ''''); t := replace(t, '&#8216;', ''''); t := replace(t, '&#039;', '''');
  t := replace(t, '&#8220;', '"'); t := replace(t, '&#8221;', '"'); t := replace(t, '&quot;', '"');
  t := replace(t, '&#8211;', '–'); t := replace(t, '&#8212;', '—'); t := replace(t, '&ndash;', '–'); t := replace(t, '&mdash;', '—');
  t := replace(t, '&#8230;', '…'); t := replace(t, '&hellip;', '…'); t := replace(t, '&euro;', '€'); t := replace(t, '&#8364;', '€');
  t := replace(t, '&lt;', '<'); t := replace(t, '&gt;', '>');
  t := regexp_replace(t, '[ \t]+', ' ', 'g');
  t := regexp_replace(t, '\n[ \t]+', E'\n', 'g');
  t := regexp_replace(t, '\n{3,}', E'\n\n', 'g');
  return btrim(t);
end $$;;
