import { useEffect, useRef, useState } from 'react'; import QRCode from 'qrcode'; import { api, fmt } from './lib';
import { useRoom, NowPlaying, Queue, VoteBox, AddPanel, ThemeToggle } from './ui';
export default function Host() {
  const [token, setToken] = useState(localStorage.getItem('mqp_host') || ''); const [inp, setInp] = useState('');
  if (!token) return <div className="max-w-sm mx-auto p-6 card mt-20 space-y-3"><div className="font-bold">เครื่องหลัก</div>
    <input value={inp} onChange={(e) => setInp(e.target.value.trim())} placeholder="วาง host token" className="w-full rounded-full border border-secondary px-4 py-2" />
    <button className="btn w-full" onClick={() => { localStorage.setItem('mqp_host', inp); setToken(inp); }}>เข้าสู่เครื่องหลัก</button></div>;
  return <Main token={token} onBad={() => { localStorage.removeItem('mqp_host'); setToken(''); }} />;
}
function Main({ token, onBad }: { token: string; onBad: () => void }) {
  const { d, load } = useRoom(); const pl = useRef<any>(null); const curId = useRef<string | null>(null); const endedFor = useRef<string | null>(null);
  const [ready, setReady] = useState(false); const [playing, setPlaying] = useState(false); const [pos, setPos] = useState(0); const [qr, setQr] = useState(''); const [copied, setCopied] = useState(false);
  const [vol, setVol] = useState(() => { const n = Number(localStorage.getItem('mqp_vol')); return localStorage.getItem('mqp_vol') && n >= 0 && n <= 100 ? n : 80; });
  const resumed = useRef(false);
  const url = location.origin; const cur = d.cur; curId.current = cur?.id ?? null;
  // จบเพลง/ข้ามเพลง -> ไปเพลงถัดไป (ยิงครั้งเดียวต่อเพลง, ถ้า error จะลองใหม่ใน 3 วินาที)
  const endCur = (status: string) => {
    const id = curId.current; if (!id || endedFor.current === id) return; endedFor.current = id;
    api('advance', { expected: id, status }, token).then((r) => { if (r?.error) setTimeout(() => { if (endedFor.current === id) endedFor.current = null; }, 3000); load(); });
  };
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
          else if (s === 0) { setPlaying(false); endCur('played'); }
          else if (s === 5 || s === -1) setPlaying(false);
        },
        onError: () => endCur('failed') } }); };
    if (W.YT?.Player) init(); else { W.onYouTubeIframeAPIReady = init; const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s); } }, []);
  useEffect(() => { if (!ready) return;
    if (cur) {   // รีเฟรชหน้า: เล่นต่อจากตำแหน่งเดิมของเพลงเดิม ไม่เริ่มใหม่ตั้งแต่ต้น
      let start = 0;
      if (!resumed.current) { resumed.current = true; try { const sv = JSON.parse(localStorage.getItem('mqp_pos') || 'null');
        if (sv?.id === cur.id && sv.t > 2 && sv.t < cur.duration_seconds - 3) start = sv.t; } catch {} }
      pl.current.loadVideoById({ videoId: cur.youtube_video_id, startSeconds: start });
    } else { resumed.current = true; pl.current.stopVideo?.(); setPlaying(false); } }, [ready, cur?.id]);
  useEffect(() => { const t = setInterval(() => { try {
    const t = pl.current?.getCurrentTime?.() || 0; setPos(t);
    if (curId.current && pl.current?.getPlayerState?.() === 1 && t > 0) localStorage.setItem('mqp_pos', JSON.stringify({ id: curId.current, t }));
    if (pl.current?.getPlayerState?.() === 0) endCur('played');   // กันกรณี event จบเพลงไม่ถูกส่งมา
  } catch {} }, 500); return () => clearInterval(t); }, []);
  const changeVol = (dv: number) => { const n = Math.max(0, Math.min(100, vol + dv)); setVol(n); localStorage.setItem('mqp_vol', String(n)); try { pl.current?.setVolume(n); if (n > 0) pl.current?.unMute?.(); } catch {} };
  const toggle = () => { if (!pl.current || !cur) return; if (playing) pl.current.pauseVideo(); else pl.current.playVideo(); };
  return <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col gap-3 p-3">
    <div className="flex-1 min-h-0 grid lg:grid-cols-[minmax(0,1fr)_280px] gap-3">
      <div className="card flex flex-col min-h-0 gap-2">
        <div id="yt-wrap" className="flex-1 min-h-[200px] flex justify-center"><div className="h-full max-w-full aspect-video rounded-2xl overflow-hidden bg-black"><div id="yt" /></div></div>
        <NowPlaying d={d} compact />
        <div><div className="h-2 rounded-full bg-secondary/40 overflow-hidden"><div className="h-full bg-gradient-to-r from-aqua to-iris" style={{ width: `${cur ? Math.min(100, (pos / cur.duration_seconds) * 100) : 0}%` }} /></div>
          <div className="flex justify-between text-xs mt-1"><span>{fmt(pos)}</span><span>{cur ? fmt(cur.duration_seconds) : '0:00'}</span></div></div>
        <div className="flex gap-2 justify-center items-center flex-wrap">
          <button className="btn" onClick={toggle} disabled={!cur}>{playing ? '⏸ Pause' : '▶️ Play'}</button>
          <button className="btn2" onClick={() => endCur('skipped')} disabled={!cur}>⏭ เพลงถัดไป</button>
          <div className="flex items-center gap-1 ml-2"><button className="btn2 !px-3" onClick={() => changeVol(-10)} disabled={vol <= 0} aria-label="ลดเสียง">🔉 −</button>
            <span className="w-12 text-center text-sm font-semibold">{vol}%</span>
            <button className="btn2 !px-3" onClick={() => changeVol(10)} disabled={vol >= 100} aria-label="เพิ่มเสียง">🔊 +</button></div></div>
        <div className="text-xs opacity-60 text-center">หากเพลงไม่เริ่มเอง ให้กด Play หนึ่งครั้ง (เบราว์เซอร์บล็อกเสียงอัตโนมัติ)</div></div>
      <div className="card text-center overflow-y-auto min-h-0">
        <div className="flex justify-between items-center"><div className="text-lg font-extrabold bg-gradient-to-r from-aqua to-iris bg-clip-text text-transparent text-left leading-tight">🎧 MUSIC<br />QUEUE PARTY</div><ThemeToggle /></div>
        <div className="text-sm font-bold mt-3">SCAN TO JOIN</div><div className="text-xs opacity-70">สแกนเพื่อร่วมส่งเพลง</div>
        {qr && <img src={qr} className="w-full max-w-[220px] mx-auto my-3 bg-white rounded-2xl p-2" />}
        <div className="flex gap-2 justify-center flex-wrap"><button className="btn2" onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</button>
          <a className="btn2" href={qr} download="music-queue-party-qr.png">ดาวน์โหลด QR</a></div></div></div>
    <div className="grid md:grid-cols-2 gap-3 lg:h-[30vh] lg:min-h-[190px]"><Queue d={d} className="max-h-72 lg:max-h-none lg:h-full" /><AddPanel token={token} load={load} className="lg:h-full" /></div>
    <VoteBox d={d} load={load} isHost /></div>;
}
