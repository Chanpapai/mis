import { useEffect, useRef, useState, useCallback } from 'react';
import { sb, api, fmt, ROOM, SESSION } from './lib';

export function useNow(ms = 1000) { const [n, setN] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t); }, [ms]); return n; }

export function useRoom() {
  const [d, setD] = useState<any>({ queue: [], cur: null, ps: null, vote: null, votes: { keep: 0, skip: 0 }, last: null, hostAt: null, name: '' });
  const load = useCallback(async () => {
    try {
      const [q, ps, vs, lv, rm] = await Promise.all([
        sb.from('songs').select('*').eq('room_id', ROOM).in('status', ['queued', 'playing']).order('queue_position', { ascending: true, nullsFirst: true }),
        sb.from('player_state').select('*').eq('room_id', ROOM).maybeSingle(),
        sb.from('vote_sessions').select('*').eq('room_id', ROOM).eq('status', 'active').maybeSingle(),
        sb.from('vote_sessions').select('*').eq('room_id', ROOM).in('status', ['passed', 'expired']).order('expires_at', { ascending: false }).limit(1).maybeSingle(),
        sb.from('rooms').select('host_last_seen_at,room_name').eq('id', ROOM).maybeSingle()]);
      const votes = { keep: 0, skip: 0 };
      if (vs.data) { const c = await sb.from('votes').select('choice').eq('vote_session_id', vs.data.id);
        (c.data ?? []).forEach((r: any) => { if (r.choice === 'keep') votes.keep++; else votes.skip++; }); }
      const rows = q.data ?? [];
      setD({ queue: rows.filter((r: any) => r.status === 'queued'), cur: rows.find((r: any) => r.status === 'playing') ?? null,
        ps: ps.data, vote: vs.data, votes, last: lv.data, hostAt: rm.data?.host_last_seen_at ?? null, name: rm.data?.room_name ?? '' });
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
  useEffect(() => { if (!active) return; const t = setInterval(load, 1000); return () => clearInterval(t); }, [active, load]);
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
  return <button className={`btn2 !px-3 !py-1 text-sm ${className}`} onClick={toggle} title="สลับธีม">{t === 'dark' ? '☀️ สว่าง' : '🌙 มืด'}</button>;
}

export function NowPlaying({ d, compact = false }: { d: any; compact?: boolean }) {
  const c = d.cur; const sz = compact ? 'w-14 h-14' : 'w-24 h-24';
  return <div className={`${compact ? '' : 'card'} flex gap-4 items-center`}>
    {c ? <img src={c.thumbnail} className={`${sz} rounded-2xl object-cover`} /> : <div className={`${sz} rounded-2xl bg-secondary/40 grid place-items-center text-3xl`}>🎵</div>}
    <div className="min-w-0"><div className="text-xs opacity-70">{d.ps?.playback_status === 'paused' ? '⏸ หยุดชั่วคราว' : c ? '▶️ กำลังเล่น' : 'ยังไม่มีเพลง'}</div>
      <div className="font-bold truncate">{c?.title ?? 'เพิ่มเพลงเข้าคิวได้เลย'}</div><div className="text-sm opacity-70 truncate">{c?.artist}</div></div></div>;
}

export function Queue({ d, className = '' }: { d: any; className?: string }) {
  return <div className={`card flex flex-col min-h-0 ${className}`}><div className="font-bold mb-2">คิวเพลง ({d.queue.length})</div>
    <div className="overflow-y-auto min-h-0 flex-1">
    {d.queue.length === 0 && <div className="text-sm opacity-60">คิวว่าง</div>}
    {d.queue.map((s: any, i: number) => <div key={s.id} className="flex gap-3 items-center py-2">
      <div className="w-6 text-center opacity-60">{i + 1}</div><img src={s.thumbnail} className="w-12 h-12 rounded-xl object-cover" />
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{s.title}</div><div className="truncate text-xs opacity-60">{s.artist}</div></div>
      <div className="text-xs opacity-70">{fmt(s.duration_seconds)}</div></div>)}</div></div>;
}

// โหวต "ฟังต่อ" vs "เปลี่ยนเพลง": มีคนกดเปลี่ยน 1 คน = เริ่มโหวต 30 วินาที (ขึ้นป็อปอัพบังหน้าจอทุกเครื่อง), หมดเวลาฝั่งไหนคะแนนมากกว่าชนะ (เสมอ = ฟังต่อ)
const VOTE_ERR: Record<string, string> = { NOT_IN_ROOM: 'ยังไม่ได้เข้าห้อง กรุณารีเฟรชหน้า', NO_SONG: 'ยังไม่มีเพลงที่กำลังเล่น', NO_ACTIVE_VOTE: 'การโหวตจบแล้ว' };
export function VoteBox({ d, load, isHost = false }: { d: any; load: () => void; isHost?: boolean }) {
  const now = useNow(250); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [, bump] = useState(0); const [closed, setClosed] = useState('');
  const tried = useRef(0);
  const vs = d.vote;
  const stale = !!vs && !!d.cur && vs.song_id !== d.cur.id;
  const expired = !!vs && Date.parse(vs.expires_at) <= now;
  const v = vs && !stale ? vs : null;
  const left = v ? Math.max(0, Math.ceil((Date.parse(v.expires_at) - now) / 1000)) : 0;
  const mine = v ? lsGet('mqp_vote_' + v.id) : null;
  const { keep, skip } = d.votes; const total = keep + skip;
  useEffect(() => {
    if (!vs || !(expired || stale) || now - tried.current < 2500) return; tried.current = now;
    sb.rpc('resolve_vote', { p_room: ROOM }).then(() => { load(); bump((n) => n + 1); });
  }, [vs?.id, expired, stale, now]);
  const cast = async (choice: 'keep' | 'skip') => { if (busy) return; setBusy(true); setMsg('');
    const { data, error } = await sb.rpc('cast_vote2', { p_room: ROOM, p_session: SESSION, p_choice: choice });
    if (error) { const k = Object.keys(VOTE_ERR).find((e) => error.message?.includes(e)); setMsg(k ? VOTE_ERR[k] : 'โหวตไม่สำเร็จ กรุณาลองใหม่'); }
    else { if (data?.vote_id) lsSet('mqp_vote_' + data.vote_id, choice); bump((n) => n + 1); load(); }
    setBusy(false); };
  const l = d.last; const showRes = !v && !!l && now - Date.parse(l.expires_at) < 8000 && (l.status === 'passed' || l.song_id === d.cur?.id);
  const modalId = v ? v.id : showRes ? l.id : ''; const open = !!modalId && closed !== modalId;
  const pk = total ? (keep / total) * 100 : 50;
  return <>
    {!isHost && !!d.cur && !v && <div className="card"><button className="btn2 w-full" onClick={() => cast('skip')} disabled={busy}>⏭ โหวตเปลี่ยนเพลง</button>
      {msg && <div className="text-xs mt-2 text-center">{msg}</div>}</div>}
    {open && <div className="fixed inset-0 z-50 grid place-items-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="card w-full max-w-md ring-2 ring-primary shadow-glow text-center relative">
        <button className="absolute right-3 top-3 opacity-60 hover:opacity-100 text-lg leading-none" onClick={() => setClosed(modalId)} aria-label="ปิด">✕</button>
        {v ? <>
          <div className="text-sm font-semibold opacity-80">🗳 โหวต ฟังต่อ หรือ เปลี่ยนเพลง</div>
          {d.cur && <div className="text-xs opacity-60 truncate mt-1 px-6">{d.cur.title}</div>}
          <div className="my-4 flex items-end justify-center gap-6">
            <div><div className="text-xs opacity-70">🎵 ฟังต่อ</div><div className="text-6xl font-black leading-none text-aqua">{keep}</div></div>
            <div className="text-xl opacity-50 pb-1">VS</div>
            <div><div className="text-xs opacity-70">⏭ เปลี่ยน</div><div className="text-6xl font-black leading-none text-iris">{skip}</div></div></div>
          <div className="h-3 rounded-full bg-secondary/40 overflow-hidden flex">
            <div className="h-full bg-aqua transition-all duration-500" style={{ width: `${pk}%` }} />
            <div className="h-full bg-iris transition-all duration-500" style={{ width: `${100 - pk}%` }} /></div>
          <div className="text-2xl font-bold mt-3">{expired ? '⏳ กำลังสรุปผล…' : `⏳ ${left} วิ`}</div>
          <div className="text-xs opacity-60 mt-1">คะแนนมากกว่าชนะ (เสมอ = ฟังต่อ)</div>
          {!isHost && <div className="grid grid-cols-2 gap-2 mt-4">
            <button className={mine === 'keep' ? 'btn' : 'btn2'} onClick={() => cast('keep')} disabled={busy || expired || mine === 'keep'}>{mine === 'keep' ? '✓ ฟังต่อ' : '🎵 ฟังต่อ'}</button>
            <button className={mine === 'skip' ? 'btn' : 'btn2'} onClick={() => cast('skip')} disabled={busy || expired || mine === 'skip'}>{mine === 'skip' ? '✓ เปลี่ยน' : '⏭ เปลี่ยน'}</button></div>}
          {!isHost && msg && <div className="text-xs mt-2">{msg}</div>}
        </> : <div className="py-4"><div className="text-sm opacity-70">🗳 ผลโหวต</div>
          <div className="text-3xl font-black mt-2">{l.status === 'passed' ? '⏭ เปลี่ยนเพลง' : '🎵 ฟังต่อ'}</div></div>}
      </div></div>}
  </>;
}

export function AddPanel({ token, load, className = '' }: { token?: string; load: () => void; className?: string }) {
  const now = useNow(); const [q, setQ] = useState(''); const [res, setRes] = useState<any[]>([]); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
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
    <div className="flex gap-2"><input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="ชื่อเพลง ศิลปิน หรือวางลิงก์ YouTube"
      className="flex-1 min-w-0 rounded-full border border-secondary px-4 py-2 outline-none focus:border-primary" /><button className="btn" onClick={go} disabled={busy}>ค้นหา</button></div>
    {cd > 0 && <div className="text-sm mt-2">⏳ ส่งเพลงได้อีกครั้งใน {fmt(cd)}</div>}{msg && <div className="text-sm mt-2">{msg}</div>}
    <div className="overflow-y-auto min-h-0 flex-1 max-h-72">{res.map((v) => <div key={v.video_id} className="flex gap-3 items-center py-2"><img src={v.thumbnail} className="w-14 h-14 rounded-xl object-cover" />
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{v.title}</div><div className="truncate text-xs opacity-60">{v.artist} · {v.duration_seconds ? fmt(v.duration_seconds) : '?'}</div>
        {!v.ok && <div className="text-xs text-red-400">{v.reason}</div>}</div>
      <button className="btn !px-3 !py-1" disabled={!v.ok || busy || cd > 0} onClick={() => add(v.video_id)}>เพิ่ม</button></div>)}</div></div>;
}
