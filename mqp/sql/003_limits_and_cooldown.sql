-- แขกเพลงละไม่เกิน 10 นาที, โฮสต์ไม่จำกัด, คูลดาวน์ไม่หายเมื่อสแกนใหม่ (รันใน Supabase SQL Editor หลัง 002)
create table if not exists device_cooldown (
  room_id uuid not null references rooms(id) on delete cascade,
  device text not null,
  last_added_at timestamptz not null,
  primary key (room_id, device));
alter table device_cooldown enable row level security;
revoke all on device_cooldown from anon, authenticated;

drop function if exists add_song(uuid, uuid, text, text, text, int, text);
drop function if exists add_song(uuid, uuid, text, text, text, int, text, text);
create function add_song(p_room uuid, p_session uuid, p_video_id text, p_title text, p_artist text, p_duration int, p_token text default null, p_device text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_host boolean; v_last timestamptz; v_id uuid; v_cur uuid; v_wait int; v_key text; v_dlast timestamptz;
begin
  if p_video_id is null or p_video_id !~ '^[A-Za-z0-9_-]{11}$' then raise exception 'BAD_VIDEO'; end if;
  if p_duration is null or p_duration < 1 then raise exception 'BAD_DURATION'; end if;
  perform 1 from rooms where id = p_room for update;
  if not found then raise exception 'NO_ROOM'; end if;
  v_host := _check_host(p_room, p_token);
  if not v_host and p_duration > 600 then raise exception 'BAD_DURATION'; end if;
  v_key := md5(coalesce(split_part(nullif(current_setting('request.headers', true), '')::json->>'x-forwarded-for', ',', 1), '') || '|' || coalesce(p_device, ''));
  insert into room_visitors (room_id, session_id) values (p_room, p_session)
    on conflict (room_id, session_id) do update set last_seen_at = now();
  if not v_host then
    select last_added_at into v_last from room_visitors where room_id = p_room and session_id = p_session;
    select last_added_at into v_dlast from device_cooldown where room_id = p_room and device = v_key;
    v_last := greatest(v_last, v_dlast);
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
  if not v_host then
    insert into device_cooldown values (p_room, v_key, now()) on conflict (room_id, device) do update set last_added_at = now();
  end if;
  select current_song_id into v_cur from player_state where room_id = p_room;
  if v_cur is null then perform _advance(p_room, 'played'); end if;
  return json_build_object('id', v_id);
end $$;

revoke execute on function add_song(uuid, uuid, text, text, text, int, text, text) from public;
grant execute on function add_song(uuid, uuid, text, text, text, int, text, text) to anon, authenticated;
notify pgrst, 'reload schema';
