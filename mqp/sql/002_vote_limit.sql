-- โหวตได้ 3 รอบต่อเพลง และ 1 เครื่องเริ่มโหวตได้ 1 ครั้งต่อเพลง (รันใน Supabase SQL Editor หลัง 000/001)
drop table if exists vote_starts;
create table vote_starts (
  room_id uuid not null references rooms(id) on delete cascade,
  song_id uuid not null references songs(id) on delete cascade,
  session_id uuid not null,
  primary key (room_id, song_id, session_id));
alter table vote_starts enable row level security;
revoke all on vote_starts from anon, authenticated;

create or replace function cast_vote(p_room uuid, p_session uuid, p_choice text) returns json
language plpgsql security definer set search_path = public as $$
declare v_song uuid; v_vs vote_sessions; v_skip int; v_keep int; v_started boolean := false;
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
    if (select count(*) from vote_sessions where room_id = p_room and song_id = v_song) >= 3 then raise exception 'VOTE_LIMIT'; end if;
    if exists (select 1 from vote_starts where room_id = p_room and song_id = v_song and session_id = p_session) then raise exception 'ALREADY_STARTED'; end if;
    insert into vote_starts values (p_room, v_song, p_session);
    insert into vote_sessions (room_id, song_id, expires_at) values (p_room, v_song, now() + interval '30 seconds') returning * into v_vs;
    v_started := true;
  end if;
  insert into votes (vote_session_id, voter_session_id, choice) values (v_vs.id, p_session, p_choice)
    on conflict (vote_session_id, voter_session_id) do update set choice = excluded.choice;
  select count(*) filter (where choice = 'skip'), count(*) filter (where choice = 'keep') into v_skip, v_keep
    from votes where vote_session_id = v_vs.id;
  update vote_sessions set skip_count = v_skip, keep_count = v_keep where id = v_vs.id;
  return json_build_object('vote_id', v_vs.id, 'skip', v_skip, 'keep', v_keep, 'expires_at', v_vs.expires_at, 'started', v_started);
end $$;
