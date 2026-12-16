import { useEffect, useRef, useState } from 'react'; import QRCode from 'qrcode'; import { api, fmt } from './lib';
import { useRoom, NowPlaying, Queue, VoteBox, AddPanel, ThemeToggle, Modal } from './ui';
export default function Host() {
  const [token, setToken] = useState(localStorage.getItem('mqp_host') || ''); const [inp, setInp] = useState('');
  if (!token) return <div className="max-w-sm mx-auto p-6 card mt-20 space-y-3"><div className="font-bold">เครื่องหลัก</div>
    <input value={inp} onChange={(e) => setInp(e.target.value.trim())} placeholder="วาง host token" className="w-full rounded-full border border-secondary px-4 py-2" />
    <button className="btn w-full" onClick={() => { localStorage.setItem('mqp_host', inp); setToken(inp); }}>เข้าสู่เครื่องหลัก</button></div>;
  return <Main token={token} onBad={() => { localStorage.removeItem('mqp_host'); setToken(''); }} />;
}
function Main({ token, onBad }: { token: string; onBad: () => void }) {
  const { d, load } = useRoom(); const pl = useRef<any>(null); const curId = useRef<string | null>(null); const qLen = useRef(0);
  const endedFor = useRef<string | null>(null); const erroredFor = useRef<string | null>(null); const loadedAt = useRef(0);
  const lastAuto = useRef(0); const lastManual = useRef(0);
  const area = useRef<HTMLDivElement>(null); const extra = useRef<HTMLDivElement>(null); const [vw, setVw] = useState(0);
  const [ready, setReady] = useState(false); const [playing, setPlaying] = useState(false); const [pos, setPos] = useState(0); const [qr, setQr] = useState(''); const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false); const [showQr, setShowQr] = useState(false);
  const [vol, setVol] = useState(() => { const n = Number(localStorage.getItem('mqp_vol')); return localStorage.getItem('mqp_vol') && n >= 0 && n <= 100 ? n : 80; });
  const resumed = useRef(false);
  const url = location.origin; const cur = d.cur; curId.current = cur?.id ?? null; qLen.current = d.queue.length;

  // ไปเพลงถัดไป. manual = กดปุ่มเอง (ผ่านเสมอ), อัตโนมัติ = กันยิงถี่ 3 วิ. server เช็ค expected อยู่แล้ว ยิงซ้ำไม่ทำให้ข้ามเพลงเกิน
  const advance = (status: string, manual = false) => {
    const ref = manual ? lastManual : lastAuto; const t = Date.now();
    if (t - ref.current < (manual ? 700 : 3000)) return; ref.current = t;
    api('advance', { expected: curId.current, status }, token).then(() => load());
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

  // ขนาดวิดีโอ: ใหญ่สุดเท่าที่พื้นที่ให้ (16:9) แล้วให้การ์ด/หลอดเวลา/ปุ่ม กว้างเท่าวิดีโอพอดี ไม่มีช่องว่างเกิน
  useEffect(() => {
    const calc = () => { const a = area.current, e = extra.current; if (!a || !e) return;
      const W = a.clientWidth - 26, H = a.clientHeight - 34 - e.offsetHeight;
      const w = Math.max(200, Math.floor(Math.min(W, (H * 16) / 9))); setVw((p) => (Math.abs(p - w) > 1 ? w : p)); };
    calc(); const ro = new ResizeObserver(calc); if (area.current) ro.observe(area.current); if (extra.current) ro.observe(extra.current);
    window.addEventListener('resize', calc); return () => { ro.disconnect(); window.removeEventListener('resize', calc); }; }, []);
  useEffect(() => { QRCode.toDataURL(url, { width: 512, margin: 1, color: { dark: "#2B2F8A" } }).then(setQr); api('join'); }, []);
  useEffect(() => {
    const hb = async () => { const r = await api('heartbeat', {}, token); if (r.error === 'FORBIDDEN') onBad(); }; hb(); const t = setInterval(hb, 10000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const W = window as any;
    const init = () => { pl.current = new W.YT.Player('yt', { width: '100%', height: '100%', playerVars: { controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1 },
      events: { onReady: () => { try { pl.current.setVolume(Number(localStorage.getItem('mqp_vol') ?? 80)); } catch {} setReady(true); },
        onStateChange: (e: any) => {
          const s = e.data;
          if (s === 1) { setPlaying(true); api('playback', { status: 'playing' }, token); }
          else if (s === 2) { setPlaying(false); api('playback', { status: 'paused' }, token); }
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
        if (sv?.id === cur.id && sv.t > 2 && sv.t < cur.duration_seconds - 3) start = sv.t; } catch {} }
      pl.current.loadVideoById({ videoId: cur.youtube_video_id, startSeconds: start });
    } else { resumed.current = true; pl.current.stopVideo?.(); setPlaying(false); } }, [ready, cur?.id]);
  useEffect(() => { const t = setInterval(() => { try {
    const t = pl.current?.getCurrentTime?.() || 0; setPos(t);
    if (curId.current && pl.current?.getPlayerState?.() === 1 && t > 0) localStorage.setItem('mqp_pos', JSON.stringify({ id: curId.current, t }));
    autoCheck();   // กันกรณี event ไม่ถูกส่งมา + ทำให้เพลงเริ่มเองเมื่อมีคนเพิ่มเพลงหลังคิวว่าง
  } catch {} }, 500); return () => clearInterval(t); }, []);
  const changeVol = (dv: number) => { const n = Math.max(0, Math.min(100, vol + dv)); setVol(n); localStorage.setItem('mqp_vol', String(n)); try { pl.current?.setVolume(n); if (n > 0) pl.current?.unMute?.(); } catch {} };
  const toggle = () => { if (!pl.current) return;
    // เพลงจบแล้วแต่ยังมีคิว: Play = ไปเพลงถัดไป (ไม่ใช่เล่นเพลงเก่าซ้ำ)
    if (pl.current.getPlayerState?.() === 0 && qLen.current > 0) { advance('played', true); return; }
    if (!cur) return; if (playing) pl.current.pauseVideo(); else pl.current.playVideo(); };
  const qrBlock = (size: string) => <>
    <div className="text-sm font-bold">SCAN TO JOIN</div><div className="text-xs opacity-70">สแกนเพื่อร่วมส่งเพลง</div>
    {qr && <img src={qr} style={{ width: size }} className="mx-auto my-2 bg-white rounded-2xl p-2 aspect-square" />}
    <div className="flex gap-2 justify-center flex-wrap"><button className="btn2 !px-3 !py-1 text-sm" onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</button>
      <a className="btn2 !px-3 !py-1 text-sm" href={qr} download="music-queue-party-qr.png">ดาวน์โหลด QR</a></div></>;
  return <div className="fixed inset-0 overflow-hidden flex flex-col lg:flex-row gap-3 p-3">
    <div ref={area} className="flex-1 min-h-0 min-w-0 flex items-center justify-center">
      <div className="card !p-3 flex flex-col gap-2 shrink-0 max-w-full" style={{ width: vw ? vw + 26 : '100%' }}>
        <div id="yt-wrap" className="w-full aspect-video rounded-2xl overflow-hidden bg-black"><div id="yt" /></div>
        <div ref={extra} className="flex flex-col gap-2">
          <NowPlaying d={d} compact />
          <div><div className="h-1.5 rounded-full bg-secondary/40 overflow-hidden"><div className="h-full bg-gradient-to-r from-aqua to-iris" style={{ width: `${cur ? Math.min(100, (pos / cur.duration_seconds) * 100) : 0}%` }} /></div>
            <div className="flex justify-between text-xs mt-1"><span>{fmt(pos)}</span><span>{cur ? fmt(cur.duration_seconds) : '0:00'}</span></div></div>
          <div className="flex gap-2 justify-center items-center flex-wrap">
            <button className="btn !py-1.5" onClick={toggle} disabled={!cur}>{playing ? '⏸ Pause' : '▶️ Play'}</button>
            <button className="btn2 !py-1.5" onClick={() => advance('skipped', true)} disabled={!cur && d.queue.length === 0}>⏭ เพลงถัดไป</button>
            <div className="flex items-center gap-1"><button className="btn2 !px-3 !py-1.5" onClick={() => changeVol(-10)} disabled={vol <= 0} aria-label="ลดเสียง">🔉 −</button>
              <span className="w-12 text-center text-sm font-semibold">{vol}%</span>
              <button className="btn2 !px-3 !py-1.5" onClick={() => changeVol(10)} disabled={vol >= 100} aria-label="เพิ่มเสียง">🔊 +</button></div></div>
          <div className="text-[11px] opacity-60 text-center">หากเพลงไม่เริ่มเอง ให้กด Play หนึ่งครั้ง (เบราว์เซอร์บล็อกเสียงอัตโนมัติ)</div></div></div></div>
    <aside className="lg:w-[300px] shrink-0 h-[32dvh] lg:h-auto flex flex-col gap-3 min-h-0">
      <div className="card !p-3 flex items-center justify-between gap-2 shrink-0">
        <div className="text-base font-extrabold bg-gradient-to-r from-aqua to-iris bg-clip-text text-transparent leading-tight">🎧 MUSIC<br />QUEUE PARTY</div>
        <div className="flex gap-1.5 items-center">
          <button className="btn2 !px-3 !py-1 text-sm" onClick={() => setAdding(true)} title="เพิ่มเพลง" aria-label="เพิ่มเพลง">🔍</button>
          <button className="btn2 !px-3 !py-1 text-sm lg:hidden" onClick={() => setShowQr(true)}>QR</button>
          <ThemeToggle /></div></div>
      <div className="card !p-3 text-center hidden lg:block shrink-0">{qrBlock('min(170px, 20dvh)')}</div>
      <Queue d={d} className="flex-1 min-h-0 !p-3" /></aside>
    {adding && <Modal onClose={() => setAdding(false)}><AddPanel token={token} load={load} focus /></Modal>}
    {showQr && <Modal onClose={() => setShowQr(false)} className="max-w-xs"><div className="card text-center">{qrBlock('min(260px, 50dvh)')}</div></Modal>}
    <VoteBox d={d} load={load} isHost /></div>;
}
