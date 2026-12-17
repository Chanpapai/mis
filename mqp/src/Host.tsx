import { useEffect, useRef, useState } from 'react'; import QRCode from 'qrcode'; import { rpc, joinRoom, fmt, ROOM } from './lib';
import { useRoom, NowPlaying, Queue, VoteBox, AddPanel, ThemeToggle, Modal, Confirm } from './ui';
export default function Host() {
  const [token, setToken] = useState(localStorage.getItem('mqp_host') || ''); const [inp, setInp] = useState(''); const [msg, setMsg] = useState(ROOM ? '' : 'ยังไม่ได้ตั้งค่า VITE_ROOM_ID'); const [busy, setBusy] = useState(false);
  const login = async () => { if (busy || !inp) return; setBusy(true); setMsg('');
    const r = await rpc('host_login', { p_room: ROOM, p_token: inp }); setBusy(false);
    if (r.error) return setMsg(r.message); if (!r.data) return setMsg('host token ไม่ถูกต้อง ตรวจสอบอีกครั้ง');
    localStorage.setItem('mqp_host', inp); setToken(inp); };
  if (!token) return <div className="max-w-sm mx-auto p-6 card mt-20 space-y-3"><div className="font-bold">เครื่องหลัก</div>
    <input value={inp} onChange={(e) => setInp(e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && login()} placeholder="วาง host token" className="w-full rounded-full border border-secondary px-4 py-2" />
    {msg && <div className="text-sm text-red-400">{msg}</div>}
    <button className="btn w-full" onClick={login} disabled={busy}>{busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่เครื่องหลัก'}</button></div>;
  return <Main token={token} onBad={() => { localStorage.removeItem('mqp_host'); setToken(''); setMsg('host token ใช้ไม่ได้แล้ว กรุณาเข้าใหม่'); }} />;
}
function Main({ token, onBad }: { token: string; onBad: () => void }) {
  const { d, load } = useRoom(); const pl = useRef<any>(null); const curId = useRef<string | null>(null); const qLen = useRef(0);
  const endedFor = useRef<string | null>(null); const erroredFor = useRef<string | null>(null); const loadedAt = useRef(0);
  const lastAuto = useRef(0); const lastManual = useRef(0);
  const [err, setErr] = useState(''); const [del, setDel] = useState<any>(null);
  const [ready, setReady] = useState(false); const [playing, setPlaying] = useState(false); const [pos, setPos] = useState(0); const [qr, setQr] = useState(''); const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false); const [showQr, setShowQr] = useState(false);
  const [vol, setVol] = useState(() => { const n = Number(localStorage.getItem('mqp_vol')); return localStorage.getItem('mqp_vol') && n >= 0 && n <= 100 ? n : 80; });
  const resumed = useRef(false);
  const url = location.origin; const cur = d.cur; curId.current = cur?.id ?? null; qLen.current = d.queue.length;

  // ไปเพลงถัดไป. manual = กดปุ่มเอง (ผ่านเสมอ), อัตโนมัติ = กันยิงถี่ 3 วิ. server เช็ค expected อยู่แล้ว ยิงซ้ำไม่ทำให้ข้ามเพลงเกิน
  const advance = (status: string, manual = false) => {
    const ref = manual ? lastManual : lastAuto; const t = Date.now();
    if (t - ref.current < (manual ? 700 : 3000)) return; ref.current = t;
    next(status);
  };
  // สั่งไปเพลงถัดไปที่ server (host_next) ถ้าไม่สำเร็จจะโชว์สาเหตุใต้ปุ่ม
  const next = async (status: string) => {
    const r = await rpc('host_next', { p_room: ROOM, p_token: token, p_expected: curId.current, p_status: status });
    if (r.error === 'FORBIDDEN') { onBad(); return; }
    setErr(r.error ? `เปลี่ยนเพลงไม่สำเร็จ: ${r.message}` : ''); load();
  };
  // เช็คว่าต้องเปลี่ยนเพลงเองไหม (เรียกจาก event + ทุก 500ms)
  //  - เพลงจบ/error แล้วมีคิว -> ลองไปเพลงถัดไปเรื่อยๆ (ทุก 3 วิ) จนกว่าจะเปลี่ยนได้ จึงไม่ค้างถาวร
  //  - เพลงจบแต่คิวว่าง -> แจ้ง server ครั้งเดียว แล้วรอ พอมีคนเพิ่มเพลง (คิว > 0) จะไปต่อเองอัตโนมัติ
  //  - ไม่มีเพลงที่เล่นอยู่แต่มีคิว -> เริ่มเพลงแรกให้
  const autoCheck = () => {
    const id = curId.current; const st = pl.current?.getPlayerState?.();
    if (id) {
      const failed = erroredFor.current === id; const over = failed || (st === 0 && Date.now() - loadedAt.current > 2500);
      if (over && (qLen.current > 0 || endedFor.current !== id)) { endedFor.current = id; advance(failed ? 'failed' : 'played'); }
    } else if (qLen.current > 0) advance('played');
  };

  useEffect(() => { QRCode.toDataURL(url, { width: 512, margin: 1, color: { dark: "#2B2F8A" } }).then(setQr); joinRoom(); }, []);
  useEffect(() => {
    const hb = async () => { const r = await rpc('host_heartbeat', { p_room: ROOM, p_token: token }); if (!r.error && r.data === false) onBad(); }; hb(); const t = setInterval(hb, 10000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const W = window as any;
    const init = () => { pl.current = new W.YT.Player('yt', { width: '100%', height: '100%', playerVars: { controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1 },
      events: { onReady: () => { try { pl.current.setVolume(Number(localStorage.getItem('mqp_vol') ?? 80)); } catch {} setReady(true); },
        onStateChange: (e: any) => {
          const s = e.data;
          if (s === 1) { setPlaying(true); rpc('host_playback', { p_room: ROOM, p_token: token, p_status: 'playing' }); }
          else if (s === 2) { setPlaying(false); rpc('host_playback', { p_room: ROOM, p_token: token, p_status: 'paused' }); }
          else if (s === 0) { setPlaying(false); autoCheck(); }
          else if (s === 5 || s === -1) setPlaying(false);
        },
        onError: () => { erroredFor.current = curId.current; autoCheck(); } } }); };
    if (W.YT?.Player) init(); else { W.onYouTubeIframeAPIReady = init; const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s); } }, []);
  useEffect(() => { if (!ready) return;
    erroredFor.current = null; loadedAt.current = Date.now();
    if (cur) {   // รีเฟรชหน้า: เล่นต่อจากตำแหน่งเดิมของเพลงเดิม ไม่เริ่มใหม่ตั้งแต่ต้น
      let start = 0;
      if (!resumed.current) { resumed.current = true; try { const sv = JSON.parse(localStorage.getItem('mqp_pos') || 'null');
        if (sv?.id === cur.id && sv.t > 2) start = Math.min(sv.t, cur.duration_seconds - 1); } catch {} }
      pl.current.loadVideoById({ videoId: cur.youtube_video_id, startSeconds: start });
    } else { if (d.ps) resumed.current = true; pl.current.stopVideo?.(); setPlaying(false); } }, [ready, cur?.id]);
  useEffect(() => { const t = setInterval(() => { try {
    const t = pl.current?.getCurrentTime?.() || 0; setPos(t);
    if (curId.current && pl.current?.getPlayerState?.() === 1 && t > 0) localStorage.setItem('mqp_pos', JSON.stringify({ id: curId.current, t }));
    autoCheck();   // กันกรณี event ไม่ถูกส่งมา + ทำให้เพลงเริ่มเองเมื่อมีคนเพิ่มเพลงหลังคิวว่าง
  } catch {} }, 500); return () => clearInterval(t); }, []);
  // เกิน 10 ปรับทีละ 5, ตั้งแต่ 10 ลงมาปรับทีละ 1
  const changeVol = (dir: 1 | -1) => { const n = dir > 0 ? Math.min(100, vol < 10 ? vol + 1 : vol + 5) : Math.max(0, vol > 10 ? Math.max(10, vol - 5) : vol - 1); setVol(n); localStorage.setItem('mqp_vol', String(n)); try { pl.current?.setVolume(n); if (n > 0) pl.current?.unMute?.(); } catch {} };
  const toggle = () => { if (!pl.current) return;
    // เพลงจบแล้วแต่ยังมีคิว: Play = ไปเพลงถัดไป (ไม่ใช่เล่นเพลงเก่าซ้ำ)
    if (pl.current.getPlayerState?.() === 0) { advance('played', true); return; }
    if (!cur) return; if (playing) pl.current.pauseVideo(); else pl.current.playVideo(); };
  const qrBlock = (size: string) => <>
    <div className="text-sm font-bold">SCAN TO JOIN</div><div className="text-xs opacity-70">สแกนเพื่อร่วมส่งเพลง</div>
    {qr && <img src={qr} style={{ width: size }} className="mx-auto my-2 bg-white rounded-2xl aspect-square" />}
    <div className="flex gap-2 justify-center flex-wrap"><button className="btn2 !px-3 !py-1 text-sm" onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</button>
      <a className="btn2 !px-3 !py-1 text-sm" href={qr} download="music-queue-party-qr.png">ดาวน์โหลด QR</a></div></>;
  return <div className="fixed inset-0 overflow-hidden flex flex-col lg:flex-row gap-3 p-3">
    <div className="flex-1 min-h-0 min-w-0 flex">
      <div className="card !p-3 flex flex-col gap-3 w-full min-h-0">
        <div id="yt-wrap" className="w-full flex-1 min-h-0 overflow-hidden rounded-2xl bg-black"><div id="yt" /></div>
        <div className="flex flex-col gap-2 px-1 pb-1">
          <NowPlaying d={d} compact />
          <div><div className="h-1.5 rounded-full bg-secondary/40 overflow-hidden"><div className="h-full bg-gradient-to-r from-aqua to-iris" style={{ width: `${cur ? Math.min(100, (pos / cur.duration_seconds) * 100) : 0}%` }} /></div>
            <div className="flex justify-between text-xs mt-1"><span>{fmt(pos)}</span><span>{cur ? fmt(cur.duration_seconds) : '0:00'}</span></div></div>
          <div className="flex gap-2 justify-center items-center flex-wrap">
            <button className="btn !py-1.5" onClick={toggle} disabled={!cur}>{playing ? '⏸ Pause' : '▶️ Play'}</button>
            <button className="btn2 !py-1.5" onClick={() => advance('skipped', true)} disabled={!cur && d.queue.length === 0}>⏭ เพลงถัดไป</button>
            <div className="flex items-center gap-1"><button className="btn2 !px-3 !py-1.5" onClick={() => changeVol(-1)} disabled={vol <= 0} aria-label="ลดเสียง">🔉 −</button>
              <span className="w-12 text-center text-sm font-semibold">{vol}%</span>
              <button className="btn2 !px-3 !py-1.5" onClick={() => changeVol(1)} disabled={vol >= 100} aria-label="เพิ่มเสียง">🔊 +</button></div></div>
          {err && <div className="text-xs text-red-400 text-center">{err}</div>}</div></div></div>
    <aside className="lg:w-[320px] shrink-0 h-[32dvh] lg:h-auto flex flex-col gap-3 min-h-0">
      <div className="card !p-3 flex items-center justify-between gap-2 shrink-0">
        <div className="text-base font-extrabold bg-gradient-to-r from-aqua to-iris bg-clip-text text-transparent leading-tight">🎧 MUSIC<br />QUEUE PARTY</div>
        <div className="flex gap-1.5 items-center">
          <button className="btn2 !px-3 !py-1 text-sm" onClick={() => setAdding(true)} title="เพิ่มเพลง" aria-label="เพิ่มเพลง">🔍</button>
          <button className="btn2 !px-3 !py-1 text-sm lg:hidden" onClick={() => setShowQr(true)}>QR</button>
          <ThemeToggle /></div></div>
      <div className="card !p-3 text-center hidden lg:block shrink-0">{qrBlock('min(100%, 40dvh)')}</div>
      <Queue d={d} className="flex-1 min-h-0 !p-3" onRemove={setDel} /></aside>
    {adding && <Modal onClose={() => setAdding(false)}><AddPanel token={token} load={load} focus /></Modal>}
    {showQr && <Modal onClose={() => setShowQr(false)} className="max-w-xs"><div className="card text-center">{qrBlock('min(260px, 50dvh)')}</div></Modal>}
    {del && <Confirm text="จะเอาเพลงนี้ออกใช่ไหม" title={del.title} onNo={() => setDel(null)} onYes={async () => { const id = del.id; setDel(null);
      const r = await rpc('host_remove_song', { p_room: ROOM, p_token: token, p_song: id }); setErr(r.error ? 'เอาเพลงออกไม่สำเร็จ: ' + r.message : ''); load(); }} />}
    <VoteBox d={d} load={load} isHost /></div>;
}
