import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { sb, api, fmt, ROOM, SESSION } from './lib';

export function useNow(ms = 1000) { const [n, setN] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t); }, [ms]); return n; }

// นับคะแนน: ใช้ RPC vote_counts (sql/004) ก่อน เพราะไม่ติดสิทธิ์อ่านตาราง votes ถ้า RPC ใช้ไม่ได้ค่อยอ่านตรง
async function countVotes(id: string) {
  try { const r = await sb.rpc('vote_counts', { p_vote: id });
    if (!r.error && r.data) return { keep: Number(r.data.keep) || 0, skip: Number(r.data.skip) || 0 }; } catch { /* fallback */ }
  const out = { keep: 0, skip: 0 };
  try { const c = await sb.from('votes').select('choice').eq('vote_session_id', id);
    (c.data ?? []).forEach((r: any) => { if (r.choice === 'keep') out.keep++; else out.skip++; }); } catch { /* ignore */ }
  return out;
}

export function useRoom() {
  const [d, setD] = useState<any>({ queue: [], cur: null, ps: null, vote: null, votes: { keep: 0, skip: 0 }, lastVotes: null, last: null, hostAt: null, name: '' });
  const load = useCallback(async () => {
    try {
      const [q, ps, vs, lv, rm] = await Promise.all([
        sb.from('songs').select('*').eq('room_id', ROOM).in('status', ['queued', 'playing']).order('queue_position', { ascending: true, nullsFirst: true }),
        sb.from('player_state').select('*').eq('room_id', ROOM).maybeSingle(),
        sb.from('vote_sessions').select('*').eq('room_id', ROOM).eq('status', 'active').maybeSingle(),
        sb.from('vote_sessions').select('*').eq('room_id', ROOM).in('status', ['passed', 'expired']).order('expires_at', { ascending: false }).limit(1).maybeSingle(),
        sb.from('rooms').select('host_last_seen_at,room_name').eq('id', ROOM).maybeSingle()]);
      const [votes, lastVotes] = await Promise.all([
        vs.data ? countVotes(vs.data.id) : Promise.resolve({ keep: 0, skip: 0 }),
        lv.data && Date.now() - Date.parse(lv.data.expires_at) < 12000 ? countVotes(lv.data.id) : Promise.resolve(null)]);
      const rows = q.data ?? [];
      setD({ queue: rows.filter((r: any) => r.status === 'queued' && r.id !== ps.data?.current_song_id), cur: rows.find((r: any) => r.id === ps.data?.current_song_id) ?? rows.find((r: any) => r.status === 'playing') ?? null,
        ps: ps.data, vote: vs.data, votes, lastVotes, last: lv.data, hostAt: rm.data?.host_last_seen_at ?? null, name: rm.data?.room_name ?? '' });
    } catch { /* keep last state */ }
  }, []);
  useEffect(() => {
    load();
    const ch = sb.channel('room');
    ['songs', 'vote_sessions', 'votes', 'player_state'].forEach((t) =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => load()));
    ch.subscribe((s) => { if (s === 'SUBSCRIBED') load(); });   // refetch after reconnect
    const iv = setInterval(load, 5000); const on = () => { api('join'); load(); };
    window.addEventListener('online', on);
    return () => { sb.removeChannel(ch); clearInterval(iv); window.removeEventListener('online', on); };
  }, [load]);
  const active = !!d.vote;
  useEffect(() => { if (!active) return; const t = setInterval(load, 800); return () => clearInterval(t); }, [active, load]);
  return { d, load };
}

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

export function useTheme() {
  const [t, setT] = useState<string>(() => document.documentElement.dataset.theme || 'dark');
  const toggle = () => { const n = t === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; lsSet('mqp_theme', n); setT(n); };
  return [t, toggle] as const;
}
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [t, toggle] = useTheme();
  return <button className={`btn2 !px-3 !py-1 text-sm shrink-0 ${className}`} onClick={toggle} title="สลับธีม">{t === 'dark' ? '☀️ สว่าง' : '🌙 มืด'}</button>;
}

export function Modal({ onClose, children, className = '' }: { onClose: () => void; children: any; className?: string }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return <div className="fixed inset-0 z-40 grid place-items-center p-4 bg-black/60 backdrop-blur-sm" onClick={onClose}>
    <div className={`relative w-full max-w-lg ${className}`} onClick={(e) => e.stopPropagation()}>
      <button className="absolute right-3 top-3 z-10 opacity-60 hover:opacity-100 text-lg leading-none" onClick={onClose} aria-label="ปิด">✕</button>{children}</div></div>;
}

export function Confirm({ text, title, onYes, onNo }: { text: string; title: string; onYes: () => void; onNo: () => void }) {
  return createPortal(<div className="fixed inset-0 z-[60] grid place-items-center p-4 bg-black/60" onClick={(e) => { e.stopPropagation(); onNo(); }}>
    <div className="card w-full max-w-xs text-center" onClick={(e) => e.stopPropagation()}><div className="font-bold">{text}</div><div className="text-sm opacity-70 my-2 line-clamp-2">{title}</div>
      <div className="flex gap-2 justify-center"><button className="btn2" onClick={onNo}>ไม่ใช่</button><button className="btn" onClick={onYes}>ใช่</button></div></div></div>, document.body);
}

export function NowPlaying({ d, compact = false }: { d: any; compact?: boolean }) {
  const c = d.cur; const sz = compact ? 'w-11 h-11' : 'w-24 h-24';
  return <div className={`${compact ? '' : 'card'} flex gap-4 items-center`}>
    {c ? <img src={c.thumbnail} className={`${sz} rounded-2xl object-cover`} /> : <div className={`${sz} rounded-2xl bg-secondary/40 grid place-items-center text-3xl`}>🎵</div>}
    <div className="min-w-0"><div className="text-xs opacity-70">{d.ps?.playback_status === 'paused' ? '⏸ หยุดชั่วคราว' : c ? '▶️ กำลังเล่น' : 'ยังไม่มีเพลง'}</div>
      <div className="font-bold truncate">{c?.title ?? 'เพิ่มเพลงเข้าคิวได้เลย'}</div><div className="text-sm opacity-70 truncate">{c?.artist}</div></div></div>;
}

export function Queue({ d, className = '', onRemove }: { d: any; className?: string; onRemove?: (s: any) => void }) {
  return <div className={`card flex flex-col min-h-0 ${className}`}><div className="font-bold mb-2">คิวเพลง ({d.queue.length})</div>
    <div className="overflow-y-auto min-h-0 flex-1">
    {d.queue.length === 0 && <div className="text-sm opacity-60">คิวว่าง</div>}
    {d.queue.map((s: any, i: number) => <div key={s.id} className="flex gap-3 items-center py-2">
      <div className="w-6 text-center opacity-60">{i + 1}</div><img src={s.thumbnail} className="w-12 h-12 rounded-xl object-cover" />
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{s.title}</div><div className="truncate text-xs opacity-60">{s.artist}</div></div>
      <div className="text-xs opacity-70">{fmt(s.duration_seconds)}</div>
      {onRemove && <button className="btn2 !px-2 !py-0.5 text-sm" onClick={() => onRemove(s)} aria-label="เอาเพลงออก" title="เอาเพลงออก">✕</button>}</div>)}</div></div>;
}

// โหวต "ฟังต่อ" vs "เปลี่ยนเพลง": มีคนกดเปลี่ยน 1 คน = เริ่มโหวต 30 วินาที (ขึ้นป็อปอัพบังหน้าจอทุกเครื่อง), หมดเวลาฝั่งไหนคะแนนมากกว่าชนะ (เสมอ = ฟังต่อ)
const VOTE_ERR: Record<string, string> = { NOT_IN_ROOM: 'ยังไม่ได้เข้าห้อง กรุณารีเฟรชหน้า', NO_SONG: 'ยังไม่มีเพลงที่กำลังเล่น', NO_ACTIVE_VOTE: 'การโหวตจบแล้ว' };
export function VoteBox({ d, load, isHost = false }: { d: any; load: () => void; isHost?: boolean }) {
  const now = useNow(250); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [, bump] = useState(0); const [closed, setClosed] = useState('');
  const [local, setLocal] = useState<any>(null);   // คะแนนที่ได้จากการกดของเครื่องนี้ (โชว์ทันที ไม่ต้องรอโหลด)
  const tried = useRef(0);
  const vs = d.vote;
  const stale = !!vs && !!d.cur && vs.song_id !== d.cur.id;
  const expired = !!vs && Date.parse(vs.expires_at) <= now;
  const v = vs && !stale ? vs : null;
  const left = v ? Math.max(0, Math.ceil((Date.parse(v.expires_at) - now) / 1000)) : 0;
  const mine = v ? lsGet('mqp_vote_' + v.id) : null;
  const f = d.votes; const { keep, skip } = local && v && local.id === v.id && local.keep + local.skip > f.keep + f.skip ? local : f; const total = keep + skip;
  useEffect(() => {
    if (!vs || !(expired || stale) || now - tried.current < 2500) return; tried.current = now;
    sb.rpc('resolve_vote', { p_room: ROOM }).then(() => { load(); bump((n) => n + 1); });
  }, [vs?.id, expired, stale, now]);
  const cast = async (choice: 'keep' | 'skip') => { if (busy) return; setBusy(true); setMsg('');
    const { data, error } = await sb.rpc('cast_vote2', { p_room: ROOM, p_session: SESSION, p_choice: choice });
    if (error) { const k = Object.keys(VOTE_ERR).find((e) => error.message?.includes(e)); setMsg(k ? VOTE_ERR[k] : 'โหวตไม่สำเร็จ กรุณาลองใหม่'); }
    else { if (data?.vote_id) { lsSet('mqp_vote_' + data.vote_id, choice); setLocal({ id: data.vote_id, keep: Number(data.keep) || 0, skip: Number(data.skip) || 0 }); } bump((n) => n + 1); load(); }
    setBusy(false); };
  const l = d.last; const showRes = !v && !!l && now - Date.parse(l.expires_at) < 8000 && (l.status === 'passed' || l.song_id === d.cur?.id);
  const modalId = v ? v.id : showRes ? l.id : ''; const open = !!modalId && closed !== modalId;
  const pk = total ? (keep / total) * 100 : 50;
  const lv = d.lastVotes; const passed = l?.status === 'passed';
  const bk = (on: boolean) => `rounded-full px-4 py-2 font-semibold transition active:scale-95 disabled:opacity-100 ${on ? 'bg-green-500 text-white' : 'bg-green-500/20 text-ink border border-green-500/60 disabled:opacity-40'}`;
  const bs = (on: boolean) => `rounded-full px-4 py-2 font-semibold transition active:scale-95 disabled:opacity-100 ${on ? 'bg-red-500 text-white' : 'bg-red-500/20 text-ink border border-red-500/60 disabled:opacity-40'}`;
  return <>
    {!isHost && !!d.cur && !v && <div className="card"><button className="w-full rounded-full px-4 py-2 font-medium transition active:scale-95 disabled:opacity-40 bg-red-500/20 text-ink border border-red-500/60" onClick={() => cast('skip')} disabled={busy}>⏭ โหวตเปลี่ยนเพลง</button>
      {msg && <div className="text-xs mt-2 text-center">{msg}</div>}</div>}
    {open && <div className="fixed inset-0 z-50 grid place-items-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="card w-full max-w-md ring-2 ring-primary shadow-glow text-center relative">
        <button className="absolute right-3 top-3 opacity-60 hover:opacity-100 text-lg leading-none" onClick={() => setClosed(modalId)} aria-label="ปิด">✕</button>
        {v ? <>
          <div className="text-sm font-semibold opacity-80">🗳 โหวต ฟังต่อ หรือ เปลี่ยนเพลง</div>
          {d.cur && <div className="text-xs opacity-60 truncate mt-1 px-6">{d.cur.title}</div>}
          <div className="my-4 flex items-end justify-center gap-6">
            <div><div className="text-xs font-semibold text-green-500">🎵 ฟังต่อ</div><div className="text-6xl font-black leading-none text-green-500">{keep}</div></div>
            <div className="text-xl opacity-50 pb-1">VS</div>
            <div><div className="text-xs font-semibold text-red-500">⏭ เปลี่ยน</div><div className="text-6xl font-black leading-none text-red-500">{skip}</div></div></div>
          <div className="h-3 rounded-full bg-secondary/40 overflow-hidden flex">
            <div className="h-full bg-green-500 transition-all duration-500" style={{ width: `${pk}%` }} />
            <div className="h-full bg-red-500 transition-all duration-500" style={{ width: `${100 - pk}%` }} /></div>
          <div className="text-2xl font-bold mt-3">{expired ? '⏳ กำลังสรุปผล…' : `⏳ ${left} วิ`}</div>
          <div className="text-xs opacity-60 mt-1">คะแนนมากกว่าชนะ (เสมอ = ฟังต่อ)</div>
          {!isHost && <div className="grid grid-cols-2 gap-2 mt-4">
            <button className={bk(mine === 'keep')} onClick={() => cast('keep')} disabled={busy || expired || mine === 'keep'}>{mine === 'keep' ? '✓ ฟังต่อ' : '🎵 ฟังต่อ'}</button>
            <button className={bs(mine === 'skip')} onClick={() => cast('skip')} disabled={busy || expired || mine === 'skip'}>{mine === 'skip' ? '✓ เปลี่ยน' : '⏭ เปลี่ยน'}</button></div>}
          {!isHost && msg && <div className="text-xs mt-2">{msg}</div>}
        </> : <div className="py-4"><div className="text-sm opacity-70">🗳 ผลโหวต</div>
          {lv && <div className="mt-3 flex items-end justify-center gap-6">
            <div className="text-5xl font-black leading-none text-green-500">{lv.keep}</div><div className="text-lg opacity-50 pb-1">VS</div><div className="text-5xl font-black leading-none text-red-500">{lv.skip}</div></div>}
          <div className={`text-3xl font-black mt-3 ${passed ? 'text-red-500' : 'text-green-500'}`}>{passed ? '⏭ เปลี่ยนเพลง' : '🎵 ฟังต่อ'}</div></div>}
      </div></div>}
  </>;
}

export function AddPanel({ token, load, className = '', focus = false }: { token?: string; load: () => void; className?: string; focus?: boolean }) {
  const now = useNow(); const [q, setQ] = useState(''); const [res, setRes] = useState<any[]>([]); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [pick, setPick] = useState<any>(null);
  const [cdEnd, setCdEnd] = useState<number>(Number(localStorage.getItem('mqp_cd') || 0));
  const cd = token ? 0 : Math.max(0, Math.ceil((cdEnd - now) / 1000));
  const go = async () => { if (busy || q.trim().length < 2) return; setBusy(true); setMsg('');
    const isLink = /youtu/i.test(q); const r = await api(isLink ? 'preview' : 'search', isLink ? { input: q } : { q });
    if (r.error) { setMsg(r.message); setRes([]); } else setRes(isLink ? [r.video] : r.results); setBusy(false); };
  const add = async (id: string) => { if (busy) return; setBusy(true); const r = await api('add', { video_id: id }, token);
    if (r.error) { setMsg(r.message); if (r.error === 'COOLDOWN') { const e = Date.now() + r.seconds * 1000; setCdEnd(e); localStorage.setItem('mqp_cd', String(e)); } }
    else { setMsg('เพิ่มเพลงแล้ว 🎶'); setRes([]); setQ(''); if (!token) { const e = Date.now() + 300000; setCdEnd(e); localStorage.setItem('mqp_cd', String(e)); } load(); }
    setBusy(false); };
  return <div className={`card flex flex-col min-h-0 ${className}`}><div className="font-bold mb-2">เพิ่มเพลง</div>
    <div className="flex gap-2"><input autoFocus={focus} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="ชื่อเพลง ศิลปิน หรือวางลิงก์ YouTube"
      className="flex-1 min-w-0 rounded-full border border-secondary px-4 py-2 outline-none focus:border-primary" /><button className="btn" onClick={go} disabled={busy}>ค้นหา</button></div>
    {cd > 0 && <div className="text-sm mt-2">⏳ ส่งเพลงได้อีกครั้งใน {fmt(cd)}</div>}{msg && <div className="text-sm mt-2">{msg}</div>}
    <div className="overflow-y-auto min-h-0 flex-1 max-h-[min(18rem,40dvh)]">{res.map((v) => <div key={v.video_id} className="flex gap-3 items-center py-2"><img src={v.thumbnail} className="w-14 h-14 rounded-xl object-cover" />
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{v.title}</div><div className="truncate text-xs opacity-60">{v.artist} · {v.duration_seconds ? fmt(v.duration_seconds) : '?'}</div>
        {!v.ok && <div className="text-xs text-red-400">{v.reason}</div>}</div>
      <button className="btn !px-3 !py-1" disabled={!v.ok || busy || cd > 0} onClick={() => setPick(v)}>เพิ่ม</button></div>)}</div>
    {pick && <Confirm text="จะเอาเพลงนี้ใช่ไหม" title={pick.title} onNo={() => setPick(null)} onYes={() => { setPick(null); add(pick.video_id); }} />}</div>;
}
