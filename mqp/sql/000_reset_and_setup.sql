-- =====================================================================
--  MUSIC QUEUE PARTY — ล้างระบบเดิมทั้งหมด แล้วสร้างใหม่ (ไฟล์เดียวจบ)
--  วิธีใช้: Supabase > SQL Editor > วางไฟล์นี้ทั้งหมด > Run ครั้งเดียว
--  ⚠ ลบ "ทุกตาราง/ฟังก์ชัน" ใน schema public (ข้อมูลเก่าหายหมด) รันซ้ำได้เสมอ
--  จบแล้วจะมีตารางผลลัพธ์ 1 แถว: เอา room_id ไปใส่ VITE_ROOM_ID และ host_token ไว้ใช้เข้า /host
--  ระบบนี้ใช้ SQL (RPC) ล้วนๆ ไม่ต้องมี Edge Function แล้ว (ลบ function ชื่อ api ทิ้งได้)
-- =====================================================================

-- ---------- 0) ล้างของเก่าใน public ----------
do $$ declare r record; begin
  begin perform cron.unschedule(jobid) from cron.job; exception when others then null; end;   -- เลิก cron เก่า (ถ้ามี)
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    begin execute 'drop function if exists ' || r.sig || ' cascade'; exception when others then null; end;
  end loop;
  for r in select format('%I.%I', n.nspname, c.relname) as nm, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r','p','v','m','S','f')
             and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
           order by case c.relkind when 'v' then 0 when 'm' then 0 else 1 end loop
    begin execute 'drop ' || case r.relkind when 'v' then 'view' when 'm' then 'materialized view' when 'S' then 'sequence'
                                          when 'f' then 'foreign table' else 'table' end || ' if exists ' || r.nm || ' cascade';
    exception when others then null; end;
  end loop;
  for r in select format('%I.%I', n.nspname, t.typname) as nm from pg_type t join pg_namespace n on n.oid = t.typnamespace
           where n.nspname = 'public' and t.typtype in ('e','d') loop
    begin execute 'drop type if exists ' || r.nm || ' cascade'; exception when others then null; end;
  end loop;
end $$;

-- ---------- 1) ตาราง ----------
create table rooms (
  id uuid primary key default gen_random_uuid(),
  room_name text not null default 'Music Queue Party',
  host_last_seen_at timestamptz,
  created_at timestamptz not null default now());

create table room_host_secret (            -- เก็บ host token (หน้าเว็บอ่านตรงไม่ได้)
  room_id uuid primary key references rooms(id) on delete cascade,
  token text not null);

create table room_visitors (
  room_id uuid not null references rooms(id) on delete cascade,
  session_id uuid not null,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_added_at timestamptz,
  primary key (room_id, session_id));

create sequence song_pos_seq;
create table songs (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  youtube_video_id text not null,
  title text not null,
  artist text not null default '',
  thumbnail text not null,
  duration_seconds int not null,
  status text not null default 'queued' check (status in ('queued','playing','played','skipped','failed')),
  queue_position bigint not null default nextval('song_pos_seq'),
  added_by uuid,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz);
create index songs_room_status_idx on songs (room_id, status, queue_position);

create table player_state (
  room_id uuid primary key references rooms(id) on delete cascade,
  current_song_id uuid references songs(id) on delete set null,
  playback_status text not null default 'paused' check (playback_status in ('playing','paused')),
  updated_at timestamptz not null default now());

create table vote_sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  song_id uuid not null references songs(id) on delete cascade,
  status text not null default 'active' check (status in ('active','passed','expired')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  keep_count int not null default 0,       -- คะแนนเก็บไว้ในแถวนี้เลย => ทุกเครื่องเห็นเรียลไทม์ ไม่ต้องอ่านตาราง votes
  skip_count int not null default 0);
create unique index one_active_vote_per_room on vote_sessions (room_id) where status = 'active';

create table votes (
  id uuid primary key default gen_random_uuid(),
  vote_session_id uuid not null references vote_sessions(id) on delete cascade,
  voter_session_id uuid not null,
  choice text not null check (choice in ('keep','skip')),
  created_at timestamptz not null default now(),
  unique (vote_session_id, voter_session_id));

-- ---------- 2) สิทธิ์: หน้าเว็บ "อ่านได้อย่างเดียว" 4 ตาราง, เขียนผ่านฟังก์ชันเท่านั้น ----------
alter table rooms enable row level security;
alter table room_host_secret enable row level security;
alter table room_visitors enable row level security;
alter table songs enable row level security;
alter table player_state enable row level security;
alter table vote_sessions enable row level security;
alter table votes enable row level security;
create policy read_all on rooms for select to anon, authenticated using (true);
create policy read_all on songs for select to anon, authenticated using (true);
create policy read_all on player_state for select to anon, authenticated using (true);
create policy read_all on vote_sessions for select to anon, authenticated using (true);
revoke all on all tables in schema public from anon, authenticated;
grant select on rooms, songs, player_state, vote_sessions to anon, authenticated;

-- ---------- 3) ฟังก์ชันภายใน (หน้าเว็บเรียกไม่ได้) ----------
create function _check_host(p_room uuid, p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_token, '') <> '' and exists (select 1 from room_host_secret where room_id = p_room and token = p_token)
$$;

-- จบเพลงปัจจุบัน (ด้วยสถานะ p_status) แล้วเริ่มเพลงแรกในคิว ถ้าคิวว่าง = ว่าง (เพลงปัจจุบัน = null)
create function _advance(p_room uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_cur uuid; v_next uuid;
begin
  select current_song_id into v_cur from player_state where room_id = p_room;
  if v_cur is not null then
    update songs set status = p_status, ended_at = now() where id = v_cur and status = 'playing';
  end if;
  update vote_sessions set status = 'expired' where room_id = p_room and status = 'active';
  select id into v_next from songs where room_id = p_room and status = 'queued' order by queue_position limit 1;
  if v_next is null then
    update player_state set current_song_id = null, playback_status = 'paused', updated_at = now() where room_id = p_room;
  else
    update songs set status = 'playing', started_at = now() where id = v_next;
    update player_state set current_song_id = v_next, playback_status = 'playing', updated_at = now() where room_id = p_room;
  end if;
end $$;

-- ---------- 4) ฟังก์ชันที่หน้าเว็บเรียก ----------
create function join_room(p_room uuid, p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from rooms where id = p_room) then raise exception 'NO_ROOM'; end if;
  insert into room_visitors (room_id, session_id) values (p_room, p_session)
    on conflict (room_id, session_id) do update set last_seen_at = now();
end $$;

-- เพิ่มเพลง: แขกเว้น 5 นาที/เพลง (โฮสต์ส่ง token มาด้วย = ไม่จำกัด). ถ้าตอนนี้ไม่มีเพลงเล่นอยู่ เพลงใหม่จะเริ่มเล่นเอง
-- ความยาวสูงสุดต่อเพลง 900 วินาที (15 นาที) — แก้เลข 900 ตรงนี้และ MAX_SECONDS ใน src/lib.ts ให้ตรงกัน
create function add_song(p_room uuid, p_session uuid, p_video_id text, p_title text, p_artist text, p_duration int, p_token text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_host boolean; v_last timestamptz; v_id uuid; v_cur uuid; v_wait int;
begin
  if p_video_id is null or p_video_id !~ '^[A-Za-z0-9_-]{11}$' then raise exception 'BAD_VIDEO'; end if;
  if p_duration is null or p_duration < 1 or p_duration > 900 then raise exception 'BAD_DURATION'; end if;
  perform 1 from rooms where id = p_room for update;
  if not found then raise exception 'NO_ROOM'; end if;
  v_host := _check_host(p_room, p_token);
  insert into room_visitors (room_id, session_id) values (p_room, p_session)
    on conflict (room_id, session_id) do update set last_seen_at = now();
  if not v_host then
    select last_added_at into v_last from room_visitors where room_id = p_room and session_id = p_session;
    if v_last is not null and v_last > now() - interval '5 minutes' then
      v_wait := ceil(extract(epoch from (v_last + interval '5 minutes' - now())));
      raise exception 'COOLDOWN:%', v_wait;
    end if;
  end if;
  if exists (select 1 from songs where room_id = p_room and youtube_video_id = p_video_id and status in ('queued','playing')) then
    raise exception 'DUPLICATE'; end if;
  if (select count(*) from songs where room_id = p_room and status = 'queued') >= 50 then raise exception 'QUEUE_FULL'; end if;
  insert into songs (room_id, youtube_video_id, title, artist, thumbnail, duration_seconds, added_by)
    values (p_room, p_video_id, left(coalesce(nullif(trim(p_title), ''), '(ไม่มีชื่อ)'), 200), left(coalesce(p_artist, ''), 120),
            'https://i.ytimg.com/vi/' || p_video_id || '/mqdefault.jpg', p_duration, p_session) returning id into v_id;
  if not v_host then update room_visitors set last_added_at = now() where room_id = p_room and session_id = p_session; end if;
  select current_song_id into v_cur from player_state where room_id = p_room;
  if v_cur is null then perform _advance(p_room, 'played'); end if;
  return json_build_object('id', v_id);
end $$;

-- สรุปผลโหวต (ใครเรียกก็ได้ ทำงานเมื่อหมดเวลา หรือเพลงเปลี่ยนไปแล้ว): "เปลี่ยน" มากกว่า "ฟังต่อ" = ข้าม, เสมอ = ฟังต่อ
create function resolve_vote(p_room uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_song uuid; v_vs vote_sessions; v_skip int; v_keep int;
begin
  perform 1 from rooms where id = p_room for update;
  select * into v_vs from vote_sessions where room_id = p_room and status = 'active' limit 1;
  if not found then return json_build_object('result', 'none'); end if;
  select current_song_id into v_song from player_state where room_id = p_room;
  if v_song is distinct from v_vs.song_id then
    update vote_sessions set status = 'expired' where id = v_vs.id;
    return json_build_object('result', 'stale');
  end if;
  if v_vs.expires_at > now() then return json_build_object('result', 'pending'); end if;
  select count(*) filter (where choice = 'skip'), count(*) filter (where choice = 'keep') into v_skip, v_keep
    from votes where vote_session_id = v_vs.id;
  if v_skip > v_keep then
    update vote_sessions set status = 'passed', skip_count = v_skip, keep_count = v_keep where id = v_vs.id;
    perform _advance(p_room, 'skipped');
    return json_build_object('result', 'skip', 'skip', v_skip, 'keep', v_keep);
  end if;
  update vote_sessions set status = 'expired', skip_count = v_skip, keep_count = v_keep where id = v_vs.id;
  return json_build_object('result', 'keep', 'skip', v_skip, 'keep', v_keep);
end $$;

-- ลงคะแนน: p_choice = 'skip' (เปลี่ยนเพลง) หรือ 'keep' (ฟังต่อ). คนแรกที่กด "เปลี่ยน" = เริ่มโหวต 30 วินาที กดเปลี่ยนใจได้
create function cast_vote(p_room uuid, p_session uuid, p_choice text) returns json
language plpgsql security definer set search_path = public as $$
declare v_song uuid; v_vs vote_sessions; v_skip int; v_keep int;
begin
  if p_choice not in ('skip','keep') then raise exception 'BAD_CHOICE'; end if;
  perform 1 from rooms where id = p_room for update;
  if not exists (select 1 from room_visitors where room_id = p_room and session_id = p_session) then raise exception 'NOT_IN_ROOM'; end if;
  perform resolve_vote(p_room);
  select current_song_id into v_song from player_state where room_id = p_room;
  if v_song is null then raise exception 'NO_SONG'; end if;
  select * into v_vs from vote_sessions where room_id = p_room and status = 'active' limit 1;
  if not found then
    if p_choice = 'keep' then raise exception 'NO_ACTIVE_VOTE'; end if;
    insert into vote_sessions (room_id, song_id, expires_at) values (p_room, v_song, now() + interval '30 seconds') returning * into v_vs;
  end if;
  insert into votes (vote_session_id, voter_session_id, choice) values (v_vs.id, p_session, p_choice)
    on conflict (vote_session_id, voter_session_id) do update set choice = excluded.choice;
  select count(*) filter (where choice = 'skip'), count(*) filter (where choice = 'keep') into v_skip, v_keep
    from votes where vote_session_id = v_vs.id;
  update vote_sessions set skip_count = v_skip, keep_count = v_keep where id = v_vs.id;
  return json_build_object('vote_id', v_vs.id, 'skip', v_skip, 'keep', v_keep, 'expires_at', v_vs.expires_at);
end $$;

-- ---------- 5) ฟังก์ชันของโฮสต์ (ต้องส่ง host token) ----------
create function host_login(p_room uuid, p_token text) returns boolean
language sql stable security definer set search_path = public as $$ select _check_host(p_room, p_token) $$;

create function host_heartbeat(p_room uuid, p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not _check_host(p_room, p_token) then return false; end if;
  update rooms set host_last_seen_at = now() where id = p_room;
  return true;
end $$;

create function host_playback(p_room uuid, p_token text, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _check_host(p_room, p_token) then raise exception 'FORBIDDEN'; end if;
  update player_state set playback_status = case when p_status = 'playing' then 'playing' else 'paused' end, updated_at = now()
    where room_id = p_room and current_song_id is not null;
end $$;

-- ไปเพลงถัดไป: p_expected = เพลงที่โฮสต์เห็นว่ากำลังเล่น (ถ้าเพลงเปลี่ยนไปแล้วจะไม่ทำอะไร กันข้ามซ้ำ) p_status = played | skipped | failed
create function host_next(p_room uuid, p_token text, p_expected uuid, p_status text) returns json
language plpgsql security definer set search_path = public as $$
declare v_cur uuid;
begin
  if not _check_host(p_room, p_token) then raise exception 'FORBIDDEN'; end if;
  perform 1 from rooms where id = p_room for update;
  select current_song_id into v_cur from player_state where room_id = p_room;
  if v_cur is distinct from p_expected then return json_build_object('moved', false); end if;
  perform _advance(p_room, case when p_status in ('skipped','failed') then p_status else 'played' end);
  return json_build_object('moved', true);
end $$;

create function host_remove_song(p_room uuid, p_token text, p_song uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _check_host(p_room, p_token) then raise exception 'FORBIDDEN'; end if;
  delete from songs where id = p_song and room_id = p_room and status = 'queued';
end $$;

-- ---------- 6) เปิดสิทธิ์เรียกฟังก์ชัน (เฉพาะที่หน้าเว็บต้องใช้) ----------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  join_room(uuid, uuid), add_song(uuid, uuid, text, text, text, int, text), cast_vote(uuid, uuid, text), resolve_vote(uuid),
  host_login(uuid, text), host_heartbeat(uuid, text), host_playback(uuid, text, text), host_next(uuid, text, uuid, text), host_remove_song(uuid, text, uuid)
  to anon, authenticated;

-- ---------- 7) Realtime ----------
do $$ declare t text; begin
  foreach t in array array['songs','player_state','vote_sessions','rooms'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null; end;
  end loop;
end $$;

-- ---------- 8) สร้างห้อง + host token ----------
-- ถ้าอยากใช้ room id เดิมจะได้ไม่ต้องแก้ VITE_ROOM_ID ใน Vercel ให้ใส่ค่าแทน null เช่น v_room uuid := '1234...'::uuid
-- host token ตั้งเองได้ เช่น v_token text := 'my-secret-2026' (ถ้า null จะสุ่มให้)
do $$ declare v_room uuid := null; v_token text := null; v_name text := 'Music Queue Party';
begin
  v_room := coalesce(v_room, gen_random_uuid());
  v_token := coalesce(v_token, replace(gen_random_uuid()::text, '-', ''));
  insert into rooms (id, room_name) values (v_room, v_name);
  insert into player_state (room_id) values (v_room);
  insert into room_host_secret (room_id, token) values (v_room, v_token);
end $$;

notify pgrst, 'reload schema';

-- ผลลัพธ์: คัดลอกไปใช้ (room_id -> VITE_ROOM_ID, host_token -> วางในหน้า /host)
select r.id as room_id, s.token as host_token from rooms r join room_host_secret s on s.room_id = r.id;
