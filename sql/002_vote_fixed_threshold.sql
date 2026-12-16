-- ระบบโหวตใหม่: ไม่นับจำนวนคนในห้องอีกต่อไป
-- มีคนกดโหวต 1 คน = เริ่มโหวต 2 นาที, ถ้าได้คะแนนถึง "need" ก่อนหมดเวลา เพลงจะถูกข้ามทันที
-- ปรับจำนวนคะแนนที่ต้องการได้ที่ v_need ด้านล่าง (ค่าเริ่มต้น 3)
-- รันใน Supabase SQL Editor (รันซ้ำได้ ไม่พัง)

alter table vote_sessions add column if not exists need int not null default 3;

create or replace function cast_vote(p_room uuid, p_session uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_song uuid; v_vs vote_sessions; v_votes int; v_passed boolean := false;
        v_need constant int := 3;   -- <<< คะแนนโหวตที่ต้องการเพื่อข้ามเพลง
begin
  perform 1 from rooms where id = p_room for update;
  select current_song_id into v_song from player_state where room_id = p_room;
  if v_song is null then raise exception 'NO_SONG'; end if;
  if not exists (select 1 from room_visitors where room_id = p_room and session_id = p_session)
    then raise exception 'NOT_IN_ROOM'; end if;

  update vote_sessions set status = 'expired'
    where room_id = p_room and status = 'active' and expires_at <= now();

  select * into v_vs from vote_sessions where room_id = p_room and status = 'active';
  if not found then
    insert into vote_sessions(room_id, song_id, expires_at, need)
      values (p_room, v_song, now() + interval '2 minutes', v_need) returning * into v_vs;
  end if;

  insert into votes(room_id, song_id, vote_session_id, voter_session_id)
    values (p_room, v_song, v_vs.id, p_session) on conflict do nothing;

  select count(*) into v_votes from votes where vote_session_id = v_vs.id;

  if v_votes >= v_vs.need then
    update vote_sessions set status = 'passed' where id = v_vs.id;
    perform advance_song(p_room, v_song, 'skipped');
    v_passed := true;
  end if;
  return json_build_object('votes', v_votes, 'need', v_vs.need, 'passed', v_passed,
                           'expires_at', v_vs.expires_at);
end $$;

revoke all on function cast_vote(uuid, uuid) from public, anon, authenticated;
grant execute on function cast_vote(uuid, uuid) to service_role;
