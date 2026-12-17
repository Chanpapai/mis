-- แก้เฉพาะเวลารอส่งเพลง = 2 นาที (ไม่ล้างข้อมูล รันได้เลยใน SQL Editor)
create or replace function add_song(p_room uuid, p_session uuid, p_video_id text, p_title text, p_artist text, p_duration int, p_token text default null)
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
    if v_last is not null and v_last > now() - interval '2 minutes' then
      v_wait := ceil(extract(epoch from (v_last + interval '2 minutes' - now())));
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
