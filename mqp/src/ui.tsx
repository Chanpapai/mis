import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { sb, rpc, joinRoom, ytSearch, ytPreview, isYtLink, fmt, ROOM, SESSION, DEVICE, MAX_SECONDS } from './lib';

export function useNow(ms = 1000) { const [n, setN] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t); }, [ms]); return n; }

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
      const votes = { keep: vs.data?.keep_count ?? 0, skip: vs.data?.skip_count ?? 0 };   // คะแนนอยู่ในแถว vote_sessions เอง => เรียลไทม์
      const lastVotes = lv.data && Date.now() - Date.parse(lv.data.expires_at) < 12000 ? { keep: lv.data.keep_count ?? 0, skip: lv.data.skip_count ?? 0 } : null;
      const rows = q.data ?? [];
      setD({ queue: rows.filter((r: any) => r.status === 'queued' && r.id !== ps.data?.current_song_id), cur: rows.find((r: any) => r.id === ps.data?.current_song_id) ?? rows.find((r: any) => r.status === 'playing') ?? null,
        ps: ps.data, vote: vs.data, votes, lastVotes, last: lv.data, hostAt: rm.data?.host_last_seen_at ?? null, name: rm.data?.room_name ?? '' });
    } catch { /* keep last state */ }
  }, []);
  useEffect(() => {
    load();
    const ch = sb.channel('room');
    ['songs', 'vote_sessions', 'player_state'].forEach((t) =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => load()));
    ch.subscribe((s) => { if (s === 'SUBSCRIBED') load(); });   // refetch after reconnect
    const iv = setInterval(load, 5000); const on = () => { joinRoom(); load(); };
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
    <div className="min-w-0"><div className="text-xs opacity-70">{!c ? 'ยังไม่มีเพลง' : d.ps?.playback_status === 'paused' ? '⏸ หยุดชั่วคราว' : '▶️ กำลังเล่น'}</div>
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
export function VoteBox({ d, load, isHost = false, children = null }: { d: any; load: () => void; isHost?: boolean; children?: any }) {
  const now = useNow(250); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [, bump] = useState(0); const [rounds, setRounds] = useState(0);
  const [local, setLocal] = useState<any>(null);   // คะแนนที่ได้จากการกดของเครื่องนี้ (โชว์ทันที ไม่ต้องรอโหลด)
  const tried = useRef(0);
  const vs = d.vote;
  const songId = d.cur?.id;
  useEffect(() => { setMsg(''); setRounds(0); if (!songId) return; let on = true;
    sb.from('vote_sessions').select('id', { count: 'exact', head: true }).eq('song_id', songId).then((r: any) => { if (on) setRounds(r.count ?? 0); });
    return () => { on = false; }; }, [songId, vs?.id]);
  const started = !!songId && !!lsGet('mqp_start_' + songId);
  const full = rounds >= 3;
  const stale = !!vs && !!d.cur && vs.song_id !== d.cur.id;
  const expired = !!vs && Date.parse(vs.expires_at) <= now;
  const v = vs && !stale ? vs : null;
  const left = v ? Math.max(0, Math.ceil((Date.parse(v.expires_at) - now) / 1000)) : 0;
  const mine = v ? lsGet('mqp_vote_' + v.id) : null;
  const f = d.votes; const { keep, skip } = local && v && local.id === v.id && local.keep + local.skip > f.keep + f.skip ? local : f; const total = keep + skip;
  useEffect(() => {
    if (!vs || !(expired || stale) || now - tried.current < 2500) return; tried.current = now;
    rpc('resolve_vote', { p_room: ROOM }).then(() => { load(); bump((n) => n + 1); });
  }, [vs?.id, expired, stale, now]);
  const cast = async (choice: 'keep' | 'skip') => { if (busy) return; setBusy(true); setMsg('');
    const r = await rpc('cast_vote', { p_room: ROOM, p_session: SESSION, p_choice: choice });
    const data = r.data;
    if (data?.started && songId) lsSet('mqp_start_' + songId, '1');
    if (r.error) { if (r.error === 'ALREADY_STARTED' && songId) lsSet('mqp_start_' + songId, '1'); setMsg(r.message || 'โหวตไม่สำเร็จ กรุณาลองใหม่'); }
    else { if (data?.vote_id) { lsSet('mqp_vote_' + data.vote_id, choice); setLocal({ id: data.vote_id, keep: Number(data.keep) || 0, skip: Number(data.skip) || 0 }); } bump((n) => n + 1); load(); }
    setBusy(false); };
  const l = d.last; const showRes = !v && !!l && now - Date.parse(l.expires_at) < 8000 && (l.status === 'passed' || l.song_id === d.cur?.id);
  const open = !!v || showRes;
  const pk = total ? (keep / total) * 100 : 50;
  const lv = d.lastVotes; const passed = l?.status === 'passed';
  const bk = (on: boolean) => `vbtn keep ${on ? 'on' : ''}`;
  const bs = (on: boolean) => `vbtn skip ${on ? 'on' : ''}`;
  const side = (cls: string, label: string, n: number) => <div className={`vside ${cls}`}><div className="text-xs font-bold">{label}</div><div className="text-5xl font-black leading-tight tabular-nums">{n}</div></div>;
  const card = v ? <>
      <div className="flex items-center justify-between gap-2"><div className="font-bold">🗳 โหวตเพลงนี้ <span className="text-xs font-medium opacity-70">รอบ {Math.max(1, rounds)}/3</span></div>
        <div className="rounded-full bg-primary/20 px-3 py-0.5 text-sm font-bold tabular-nums">{expired ? 'กำลังสรุป…' : `${left} วิ`}</div></div>
      <div className="h-1.5 mt-2 rounded-full bg-secondary/40 overflow-hidden"><div className="h-full bg-gradient-to-r from-aqua to-iris transition-all duration-300" style={{ width: `${Math.min(100, (left / 30) * 100)}%` }} /></div>
      <div className="grid grid-cols-2 gap-2 mt-3">{side('keep', '🎵 ฟังต่อ', keep)}{side('skip', '⏭ เปลี่ยน', skip)}</div>
      {!isHost && <div className="grid grid-cols-2 gap-2 mt-2">
        <button className={bk(mine === 'keep')} onClick={() => cast('keep')} disabled={busy || expired || mine === 'keep'}>{mine === 'keep' ? '✓ เลือกฟังต่อ' : 'ฟังต่อ'}</button>
        <button className={bs(mine === 'skip')} onClick={() => cast('skip')} disabled={busy || expired || mine === 'skip'}>{mine === 'skip' ? '✓ เลือกเปลี่ยน' : 'เปลี่ยนเพลง'}</button></div>}
      <div className="text-xs opacity-70 mt-2">คะแนนมากกว่าชนะ (เสมอ = ฟังต่อ)</div>
      {!isHost && msg && <div className="text-xs mt-1">{msg}</div>}
    </> : showRes ? <><div className="font-bold">🗳 ผลโหวต</div>
      {lv && <div className="grid grid-cols-2 gap-2 mt-3">{side('keep', '🎵 ฟังต่อ', lv.keep)}{side('skip', '⏭ เปลี่ยน', lv.skip)}</div>}
      <div className="text-2xl font-black mt-3">{passed ? '⏭ เปลี่ยนเพลง' : '🎵 ฟังต่อ'}</div></> : null;
  return <>
    {!isHost && !!d.cur && !open && <div className="card"><button className="vbtn skip w-full" onClick={() => cast('skip')} disabled={busy || started || full}>{full ? 'เพลงนี้โหวตครบ 3 รอบแล้ว' : started ? '✓ คุณเริ่มโหวตเพลงนี้แล้ว' : '⏭ โหวตเปลี่ยนเพลง'}</button>
      <div className="text-xs mt-2 text-center opacity-70">{msg || `เปิดโหวตแล้ว ${Math.min(rounds, 3)}/3 รอบ`}</div></div>}
    {open ? <div className={`card vote-card text-center overflow-y-auto ${isHost ? 'flex-1 min-h-0 !p-3' : ''}`} aria-live="polite">{card}</div> : children}
  </>;
}

export function AddPanel({ token, load, className = '', focus = false }: { token?: string; load: () => void; className?: string; focus?: boolean }) {
  const now = useNow(); const [q, setQ] = useState(''); const [res, setRes] = useState<any[]>([]); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [pick, setPick] = useState<any>(null);
  const [cdEnd, setCdEnd] = useState<number>(Number(localStorage.getItem('mqp_cd') || 0));
  const cd = token ? 0 : Math.max(0, Math.ceil((cdEnd - now) / 1000));
  const lastGo = useRef(0);
  // แขก: วางลิงก์ YouTube เท่านั้น / โฮสต์: ค้นหาด้วยคำได้ + วางลิงก์ได้. กันกดรัว: เว้นอย่างน้อย 3 วิ และคำ/ลิงก์เดิมใช้ผลที่จำไว้ (ไม่เสียโควตา)
  const go = async () => { if (busy || q.trim().length < 2) return; setMsg('');
    const link = isYtLink(q);
    if (!token && !link) { setMsg('วางลิงก์ YouTube ของเพลงที่ต้องการได้เลย (ไม่รองรับการพิมพ์ค้นหา)'); setRes([]); return; }
    const wait = Math.ceil((lastGo.current + 3000 - Date.now()) / 1000);
    if (wait > 0) { setMsg(`กดถี่เกินไป รออีก ${wait} วินาที`); return; }
    lastGo.current = Date.now(); setBusy(true);
    try { setRes(link ? [await ytPreview(q)] : await ytSearch(q.trim())); } catch (e: any) { setMsg(e.message || 'ค้นหาไม่สำเร็จ'); setRes([]); }
    setBusy(false); };
  const add = async (v: any) => { if (busy) return; setBusy(true);
    const r = await rpc('add_song', { p_room: ROOM, p_session: SESSION, p_video_id: v.video_id, p_title: v.title, p_artist: v.artist, p_duration: v.duration_seconds, p_device: DEVICE, p_token: token ?? null });
    if (r.error) { setMsg(r.message); if (r.error === 'COOLDOWN') { const e = Date.now() + r.seconds * 1000; setCdEnd(e); localStorage.setItem('mqp_cd', String(e)); } }
    else { setMsg('เพิ่มเพลงแล้ว 🎶'); setRes([]); setQ(''); if (!token) { const e = Date.now() + 120000; setCdEnd(e); localStorage.setItem('mqp_cd', String(e)); } load(); }
    setBusy(false); };
  return <div className={`card flex flex-col min-h-0 ${className}`}><div className="font-bold mb-2">เพิ่มเพลง</div>
    <div className="flex gap-2"><input autoFocus={focus} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder={token ? 'ชื่อเพลง ศิลปิน หรือวางลิงก์ YouTube' : 'วางลิงก์ YouTube ของเพลง'}
      className="flex-1 min-w-0 rounded-full border border-secondary px-4 py-2 outline-none focus:border-primary" /><button className="btn" onClick={go} disabled={busy}>{token ? 'ค้นหา' : 'ตกลง'}</button></div>
    {cd > 0 && <div className="text-sm mt-2">⏳ ส่งเพลงได้อีกครั้งใน {fmt(cd)}</div>}{msg && <div className="text-sm mt-2">{msg}</div>}
    <div className="overflow-y-auto min-h-0 flex-1 max-h-[min(18rem,40dvh)]">{res.map((x) => token && x.long ? { ...x, ok: true, reason: '' } : x).map((v) => <div key={v.video_id} className="flex gap-3 items-center py-2"><img src={v.thumbnail} className="w-14 h-14 rounded-xl object-cover" />
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{v.title}</div><div className="truncate text-xs opacity-60">{v.artist} · {v.duration_seconds ? fmt(v.duration_seconds) : '?'}</div>
        {!v.ok && <div className="text-xs text-red-400">{v.reason}</div>}</div>
      <button className="btn !px-3 !py-1" disabled={!v.ok || busy || cd > 0} onClick={() => setPick(v)}>เพิ่ม</button></div>)}</div>
    {pick && <Confirm text="จะเอาเพลงนี้ใช่ไหม" title={pick.title} onNo={() => setPick(null)} onYes={() => { const v = pick; setPick(null); add(v); }} />}</div>;
}
