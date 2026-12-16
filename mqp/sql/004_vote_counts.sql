-- นับคะแนนโหวตแบบไม่ติดสิทธิ์ (RLS) ของตาราง votes -> ทุกเครื่อง (รวมโฮสต์และคนที่กดเปลี่ยน) เห็นตัวเลขตรงกัน
-- รันใน Supabase SQL Editor ครั้งเดียว (รันซ้ำได้ ไม่พัง)
create or replace function vote_counts(p_vote uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'keep', count(*) filter (where choice = 'keep'),
    'skip', count(*) filter (where choice = 'skip'))
  from votes where vote_session_id = p_vote
$$;
revoke all on function vote_counts(uuid) from public;
grant execute on function vote_counts(uuid) to anon, authenticated, service_role;
