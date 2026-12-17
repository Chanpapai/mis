import { createClient } from '@supabase/supabase-js';
const E = import.meta.env;
export const ROOM = E.VITE_ROOM_ID as string;
export const sb = createClient(E.VITE_SUPABASE_URL as string, E.VITE_SUPABASE_ANON_KEY as string);
export const SESSION = (() => { let s = localStorage.getItem('mqp_session');
  if (!s) { s = crypto.randomUUID(); localStorage.setItem('mqp_session', s); } return s; })();
// ลายเซ็นเครื่อง: ยังเหมือนเดิมแม้ข้อมูลเว็บถูกล้าง (ฝั่ง SQL เอาไปรวมกับ IP ก่อนใช้กันโกงคูลดาวน์)
export const DEVICE = [navigator.userAgent, screen.width, screen.height, window.devicePixelRatio, navigator.language,
  Intl.DateTimeFormat().resolvedOptions().timeZone].join('|');
export const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------- เรียกฟังก์ชันใน Supabase (sql/000_reset_and_setup.sql) ----------
const MSG: Record<string, string> = {
  FORBIDDEN: 'รหัสโฮสต์ไม่ถูกต้อง', NO_ROOM: 'ไม่พบห้อง ตรวจสอบค่า VITE_ROOM_ID', NOT_IN_ROOM: 'ยังไม่ได้เข้าห้อง กรุณารีเฟรชหน้า',
  DUPLICATE: 'เพลงนี้อยู่ในคิวแล้ว', QUEUE_FULL: 'คิวเต็มแล้ว (สูงสุด 50 เพลง)', BAD_VIDEO: 'ลิงก์วิดีโอไม่ถูกต้อง', BAD_DURATION: 'ความยาวเพลงไม่รองรับ',
  NO_SONG: 'ยังไม่มีเพลงที่กำลังเล่น', NO_ACTIVE_VOTE: 'การโหวตจบแล้ว', COOLDOWN: 'ส่งเพลงถี่เกินไป',
  ALREADY_STARTED: 'เครื่องนี้เริ่มโหวตเพลงนี้ไปแล้ว', VOTE_LIMIT: 'เพลงนี้โหวตครบ 3 รอบแล้ว' };
export async function rpc(name: string, args: Record<string, any> = {}): Promise<any> {
  try {
    const { data, error } = await sb.rpc(name, args);
    if (error) { const code = Object.keys(MSG).find((k) => error.message?.includes(k)); const sec = /COOLDOWN:(\d+)/.exec(error.message || '');
      return { error: code || 'ERROR', message: code ? MSG[code] : error.message || 'เกิดข้อผิดพลาด', seconds: sec ? Number(sec[1]) : 0 }; }
    return { data };
  } catch { return { error: 'NETWORK', message: 'เชื่อมต่อไม่ได้ กรุณาลองใหม่' }; }
}
export const joinRoom = () => rpc('join_room', { p_room: ROOM, p_session: SESSION });

// ---------- ค้นหา YouTube (YouTube Data API v3) ----------
export const MAX_SECONDS = 600;   // เฉพาะแขก (โฮสต์ไม่จำกัด) ต้องตรงกับเลข 600 ใน add_song (SQL)
const KEY = E.VITE_YOUTUBE_API_KEY as string;
const secs = (iso: string) => { const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso || ''); if (!m) return 0;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+(m[3] || 0)) * 60 + (+(m[4] || 0)); };
async function yt(path: string, params: Record<string, string>) {
  if (!KEY) throw new Error('ยังไม่ได้ตั้งค่า VITE_YOUTUBE_API_KEY');
  const u = new URL('https://www.googleapis.com/youtube/v3/' + path); Object.entries({ ...params, key: KEY }).forEach(([k, v]) => u.searchParams.set(k, v));
  let j: any; try { j = await (await fetch(u)).json(); } catch { throw new Error('เชื่อมต่อ YouTube ไม่ได้ กรุณาลองใหม่'); }
  if (j.error) throw new Error(/quota/i.test(j.error.message || '') ? 'โควตาค้นหา YouTube วันนี้หมดแล้ว ลองวางลิงก์เพลงแทน' : 'YouTube: ' + (j.error.message || 'ผิดพลาด'));
  return j;
}
async function details(ids: string[]) {
  if (!ids.length) return [];
  const j = await yt('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') });
  const byId: Record<string, any> = {}; (j.items ?? []).forEach((it: any) => { byId[it.id] = it; });
  return ids.filter((id) => byId[id]).map((id) => { const it = byId[id]; const sec = secs(it.contentDetails?.duration); let ok = true, reason = '';
    if (!it.status?.embeddable) { ok = false; reason = 'เจ้าของวิดีโอไม่อนุญาตให้เล่นบนเว็บอื่น'; }
    else if (it.snippet?.liveBroadcastContent !== 'none' || sec === 0) { ok = false; reason = 'ไม่รองรับไลฟ์สด'; }
    const long = ok && it.snippet?.liveBroadcastContent === 'none' && sec > MAX_SECONDS;
    if (long) { ok = false; reason = `ยาวเกิน ${MAX_SECONDS / 60} นาที`; }
    return { video_id: id, title: it.snippet?.title ?? '', artist: it.snippet?.channelTitle ?? '', thumbnail: it.snippet?.thumbnails?.medium?.url ?? `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, duration_seconds: sec, ok, reason, long }; });
}
// จำผลค้นหาไว้ 1 ชม. (คำเดิม/ลิงก์เดิม ไม่เสียโควตาซ้ำ)
const CACHE = new Map<string, { t: number; v: any }>(); const TTL = 3600_000;
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const h = CACHE.get(key); if (h && Date.now() - h.t < TTL) return h.v as T;
  const v = await fn(); CACHE.set(key, { t: Date.now(), v }); return v;
}
export const isYtLink = (s: string) => /(?:youtu\.be\/|youtube\.com\/)/i.test(s) && /[A-Za-z0-9_-]{11}/.test(s);
export function ytSearch(q: string) { return cached('s:' + q.trim().toLowerCase().replace(/\s+/g, ' '), () => ytSearchRaw(q)); }
async function ytSearchRaw(q: string) {
  const j = await yt('search', { part: 'snippet', type: 'video', maxResults: '8', videoEmbeddable: 'true', q });
  const out = await details((j.items ?? []).map((i: any) => i.id?.videoId).filter(Boolean));
  if (!out.length) throw new Error('ไม่พบเพลง ลองคำค้นอื่น'); return out;
}
export function ytPreview(input: string) {
  const m0 = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/.exec(input);
  return m0 ? cached('v:' + m0[1], () => ytPreviewRaw(input)) : ytPreviewRaw(input);
}
async function ytPreviewRaw(input: string) {
  const m = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/.exec(input);
  if (!m) throw new Error('ลิงก์ YouTube ไม่ถูกต้อง');
  const out = await details([m[1]]); if (!out.length) throw new Error('ไม่พบวิดีโอนี้ (อาจถูกลบหรือเป็นส่วนตัว)'); return out[0];
}
