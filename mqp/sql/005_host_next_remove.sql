-- รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้)
create table if not exists room_host_secret (room_id uuid primary key, token text not null);
alter table room_host_secret enable row level security;   -- ไม่มี policy = หน้าเว็บอ่านไม่ได้

create or replace function host_next(p_room uuid, p_token text, p_expected uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_song uuid;
begin
  if not exists (select 1 from room_host_secret where room_id = p_room and token = p_token) then raise exception 'FORBIDDEN'; end if;
  perform 1 from rooms where id = p_room for update;
  select current_song_id into v_song from player_state where room_id = p_room;
  if v_song is distinct from p_expected then return; end if;
  if p_status = 'skipped' then perform advance_song(p_room, v_song, 'skipped');
  elsif p_status = 'failed' then perform advance_song(p_room, v_song, 'failed');
  else perform advance_song(p_room, v_song, 'played'); end if;
end $$;

create or replace function host_remove_song(p_room uuid, p_token text, p_song uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from room_host_secret where room_id = p_room and token = p_token) then raise exception 'FORBIDDEN'; end if;
  delete from songs where id = p_song and room_id = p_room and status = 'queued';
end $$;

grant execute on function host_next(uuid, text, uuid, text) to anon, authenticated;
grant execute on function host_remove_song(uuid, text, uuid) to anon, authenticated;

-- *** แก้ 2 ค่านี้ก่อนรัน: room id (ค่า VITE_ROOM_ID) และ host token ***
insert into room_host_secret values ('ใส่-ROOM-ID', 'ใส่-HOST-TOKEN')
on conflict (room_id) do update set token = excluded.token;
