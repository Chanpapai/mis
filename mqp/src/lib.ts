import { createClient } from '@supabase/supabase-js';
const E = import.meta.env;
export const ROOM = E.VITE_ROOM_ID as string;
export const sb = createClient(E.VITE_SUPABASE_URL as string, E.VITE_SUPABASE_ANON_KEY as string);
export const SESSION = (() => { let s = localStorage.getItem('mqp_session');
  if (!s) { s = crypto.randomUUID(); localStorage.setItem('mqp_session', s); } return s; })();
export const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export async function api(action: string, body: any = {}, hostToken?: string): Promise<any> {
  try {
    const r = await fetch(`${E.VITE_SUPABASE_URL}/functions/v1/api`, { method: 'POST',
      headers: { 'content-type': 'application/json', ...(hostToken ? { 'x-host-token': hostToken } : {}) },
      body: JSON.stringify({ action, room: ROOM, session: SESSION, ...body }) });
    return await r.json();
  } catch { return { error: 'NETWORK', message: 'เชื่อมต่อไม่ได้ กรุณาลองใหม่' }; }
}
