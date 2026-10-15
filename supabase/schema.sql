-- Tables. RLS is on and has no policies, so the anon key cannot read or write them.
create table rooms (
  code text primary key,
  host_key text not null,
  open boolean not null default true,
  next_slot int not null default 0,
  snapshot jsonb,
  created_at timestamptz not null default now()
);
create table players (
  pid uuid primary key,
  code text not null references rooms(code) on delete cascade,
  slot int not null,
  nick text not null,
  unique (code, slot)
);
create unique index players_nick on players (code, lower(nick));
create table actions (
  id bigserial primary key,
  code text not null references rooms(code) on delete cascade,
  pid uuid not null,
  kind text not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default clock_timestamp()
);
create index actions_code_id on actions (code, id);

alter table rooms enable row level security;
alter table players enable row level security;
alter table actions enable row level security;
revoke all on rooms, players, actions from anon, authenticated;
revoke all on sequence actions_id_seq from anon, authenticated;

-- Server clock in ms.
create function server_now() returns bigint
language sql security definer set search_path = public as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint
$$;

-- Host makes a room.
create function create_room() returns json
language plpgsql security definer set search_path = public as $$
declare c text; k text; i int;
begin
  k := gen_random_uuid()::text;
  loop
    c := '';
    for i in 1..4 loop
      c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + floor(random() * 24)::int, 1);
    end loop;
    begin
      insert into rooms (code, host_key) values (c, k);
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  return json_build_object('code', c, 'host_key', k);
end $$;

-- Player joins. Safe to call again with the same pid.
create function join_room(p_code text, p_pid uuid, p_nick text) returns int
language plpgsql security definer set search_path = public as $$
declare r rooms; s int; n text;
begin
  select * into r from rooms where code = upper(p_code) for update;
  if not found then raise exception 'no_room'; end if;
  select slot into s from players where pid = p_pid and code = r.code;
  if found then return s; end if;
  if not r.open then raise exception 'closed'; end if;
  if r.next_slot >= 60 then raise exception 'full'; end if;
  n := left(trim(p_nick), 16);
  if length(n) < 1 then raise exception 'bad_nick'; end if;
  if exists (select 1 from players where code = r.code and lower(nick) = lower(n)) then
    raise exception 'dup_nick';
  end if;
  insert into players (pid, code, slot, nick) values (p_pid, r.code, r.next_slot, n);
  update rooms set next_slot = next_slot + 1 where code = r.code;
  return r.next_slot;
end $$;

-- Player action. The pid is the secret.
create function submit_action(p_pid uuid, p_kind text, p_payload jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  select code into c from players where pid = p_pid;
  if c is null then raise exception 'no_player'; end if;
  if p_kind not in ('hello','chat','cut','bluff','accuse','answer') then raise exception 'bad_kind'; end if;
  if length(coalesce(p_payload, '{}')::text) > 400 then raise exception 'too_big'; end if;
  insert into actions (code, pid, kind, payload) values (c, p_pid, p_kind, coalesce(p_payload, '{}'));
end $$;

-- Host functions. Each one checks host_key.
create function close_lobby(p_code text, p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update rooms set open = false where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
end $$;

create function host_pull(p_code text, p_key text, p_after bigint) returns json
language plpgsql security definer set search_path = public as $$
declare r rooms;
begin
  select * into r from rooms where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
  return json_build_object(
    'now', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'players', coalesce((select json_agg(json_build_object('pid', pid, 'slot', slot, 'nick', nick) order by slot)
                         from players where code = r.code), '[]'::json),
    'actions', coalesce((select json_agg(json_build_object('id', id, 'pid', pid, 'kind', kind, 'payload', payload,
                           't', (extract(epoch from created_at) * 1000)::bigint) order by id)
                         from actions where code = r.code and id > p_after), '[]'::json)
  );
end $$;

create function host_save(p_code text, p_key text, p_snap jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update rooms set snapshot = p_snap where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
end $$;

create function host_load(p_code text, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb;
begin
  select snapshot into s from rooms where code = upper(p_code) and host_key = p_key;
  if not found then raise exception 'bad_key'; end if;
  return s;
end $$;

grant execute on function server_now(), create_room(), join_room(text, uuid, text),
  submit_action(uuid, text, jsonb), close_lobby(text, text), host_pull(text, text, bigint),
  host_save(text, text, jsonb), host_load(text, text) to anon;
