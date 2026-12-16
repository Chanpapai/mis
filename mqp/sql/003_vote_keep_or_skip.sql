-- ระบบโหวตใหม่: "ฟังต่อ" vs "เปลี่ยนเพลง" ฝั่งไหนคะแนนมากกว่าชนะ
--  - มีคนกด "โหวตเปลี่ยนเพลง" 1 คน = เริ่มโหวต 30 วินาที (คะแนนของคนกดนับเป็นฝั่ง "เปลี่ยน")
--  - ระหว่างโหวต ทุกคนกด "ฟังต่อ" หรือ "เปลี่ยน" ได้ (กดเปลี่ยนใจได้)
--  - หมดเวลา: เปลี่ยน > ฟังต่อ  => ข้ามเพลง / นอกนั้น (เสมอ ก็ถือว่า) => ฟังต่อ
--  - ไม่นับจำนวนคนในห้อง ไม่ใช้เกณฑ์ 3 คะแนนอีกต่อไป
-- รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้ ไม่พัง) ไม่ต้องรัน 002 ก่อน

alter table votes add column if not exists choice text not null default 'skip';

-- สรุปผลโหวต (ใครก็เรียกได้ แต่จะทำงานก็ต่อเมื่อหมดเวลา หรือเพลงเปลี่ยนไปแล้ว)
create or replace function resolve_vote(p_room uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_song uuid; v_vs vote_sessions; v_skip int; v_keep int;
begin
  perform 1 from rooms where id = p_room for update;
  select * into v_vs from vote_sessions where room_id = p_room and status = 'active'
    order by started_at desc limit 1;
  if not found then return json_build_object('result', 'none'); end if;

  select current_song_id into v_song from player_state where room_id = p_room;

  -- เพลงเปลี่ยนไปแล้ว (จบเอง/โฮสต์กดข้าม) -> ปิดโหวตทิ้งเฉยๆ
  if v_song is distinct from v_vs.song_id then
    update vote_sessions set status = 'expired' where room_id = p_room and status = 'active';
    return json_build_object('result', 'stale');
  end if;

  if v_vs.expires_at > now() then return json_build_object('result', 'pending'); end if;

  select count(*) filter (where choice = 'skip'), count(*) filter (where choice = 'keep')
    into v_skip, v_keep from votes where vote_session_id = v_vs.id;

  if v_skip > v_keep then
    update vote_sessions set status = 'passed' where id = v_vs.id;
    perform advance_song(p_room, v_song, 'skipped');
    return json_build_object('result', 'skip', 'skip', v_skip, 'keep', v_keep);
  end if;

  update vote_sessions set status = 'expired' where id = v_vs.id;
  return json_build_object('result', 'keep', 'skip', v_skip, 'keep', v_keep);
end $$;

-- ลงคะแนน p_choice = 'skip' (เปลี่ยนเพลง) หรือ 'keep' (ฟังต่อ)
create or replace function cast_vote2(p_room uuid, p_session uuid, p_choice text) returns json
language plpgsql security definer set search_path = public as $$
declare v_song uuid; v_vs vote_sessions; v_skip int; v_keep int;
begin
  if p_choice not in ('skip', 'keep') then raise exception 'BAD_CHOICE'; end if;
  perform 1 from rooms where id = p_room for update;
  select current_song_id into v_song from player_state where room_id = p_room;
  if v_song is null then raise exception 'NO_SONG'; end if;
  if not exists (select 1 from room_visitors where room_id = p_room and session_id = p_session)
    then raise exception 'NOT_IN_ROOM'; end if;

  perform resolve_vote(p_room);   -- ปิดโหวตเก่าที่หมดเวลา/ค้างอยู่ก่อน

  select * into v_vs from vote_sessions where room_id = p_room and status = 'active'
    order by started_at desc limit 1;
  if not found then
    if p_choice = 'keep' then raise exception 'NO_ACTIVE_VOTE'; end if;   -- เริ่มโหวตได้ด้วยการกด "เปลี่ยน" เท่านั้น
    insert into vote_sessions(room_id, song_id, expires_at)
      values (p_room, v_song, now() + interval '30 seconds') returning * into v_vs;
  end if;

  delete from votes where vote_session_id = v_vs.id and voter_session_id = p_session;
  insert into votes(room_id, song_id, vote_session_id, voter_session_id, choice)
    values (p_room, v_song, v_vs.id, p_session, p_choice);

  select count(*) filter (where choice = 'skip'), count(*) filter (where choice = 'keep')
    into v_skip, v_keep from votes where vote_session_id = v_vs.id;
  return json_build_object('vote_id', v_vs.id, 'skip', v_skip, 'keep', v_keep, 'expires_at', v_vs.expires_at);
end $$;

-- ให้หน้าเว็บเรียกตรงผ่าน supabase.rpc ได้ (ไม่ต้องแก้ Edge Function)
revoke all on function resolve_vote(uuid) from public;
revoke all on function cast_vote2(uuid, uuid, text) from public;
grant execute on function resolve_vote(uuid) to anon, authenticated, service_role;
grant execute on function cast_vote2(uuid, uuid, text) to anon, authenticated, service_role;

-- เปิด realtime ให้ตารางที่หน้าเว็บฟังอยู่ (คะแนนโหวตขึ้นทันที) — ถ้าเปิดอยู่แล้วจะข้ามเอง
do $$ declare t text; begin
  foreach t in array array['songs','vote_sessions','votes','player_state'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null; end;
  end loop;
end $$;
