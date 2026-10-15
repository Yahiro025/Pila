-- Existing projects: route player chat through the same private actions inbox as game actions.
-- The host validates the window, group and cooldown before its paced broadcast.
create or replace function public.submit_action(p_pid uuid, p_kind text, p_payload jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  select code into c from players where pid = p_pid;
  if c is null then raise exception 'no_player'; end if;
  if p_kind not in ('hello','chat','cut','bluff','accuse','answer') then raise exception 'bad_kind'; end if;
  if length(coalesce(p_payload, '{}')::text) > 400 then raise exception 'too_big'; end if;
  insert into actions (code, pid, kind, payload) values (c, p_pid, p_kind, coalesce(p_payload, '{}'));
end $$;
