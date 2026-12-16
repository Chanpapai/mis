import { useEffect, useRef, useState } from 'react'; import QRCode from 'qrcode'; import { api, fmt } from './lib';
import { useRoom, useNow, NowPlaying, Queue, VoteBox, AddPanel } from './ui';
export default function Host() {
  const [token, setToken] = useState(localStorage.getItem('mqp_host') || ''); const [inp, setInp] = useState('');
  if (!token) return <div className="max-w-sm mx-auto p-6 card mt-20 space-y-3"><div className="font-bold">เครื่องหลัก</div>
    <input value={inp} onChange={(e) => setInp(e.target.value.trim())} placeholder="วาง host token" className="w-full rounded-full border border-secondary px-4 py-2" />
    <button className="btn w-full" onClick={() => { localStorage.setItem('mqp_host', inp); setToken(inp); }}>เข้าสู่เครื่องหลัก</button></div>;
  return <Main token={token} onBad={() => { localStorage.removeItem('mqp_host'); setToken(''); }} />;
}
function Main({ token, onBad }: { token: string; onBad: () => void }) {
  const { d, load } = useRoom(); const pl = useRef<any>(null); const curId = useRef<string | null>(null);
  const [ready, setReady] = useState(false); const [pos, setPos] = useState(0); const [qr, setQr] = useState(''); const [copied, setCopied] = useState(false);
  const url = location.origin; const cur = d.cur; curId.current = cur?.id ?? null;
  const next = async (status: string) => { await api('advance', { expected: curId.current, status }, token); load(); };
  useEffect(() => { QRCode.toDataURL(url, { width: 512, margin: 1, color: { dark: '#315B78' } }).then(setQr); api('join'); }, []);
  useEffect(() => {
    const hb = async () => { const r = await api('heartbeat', {}, token); if (r.error === 'FORBIDDEN') onBad(); }; hb(); const t = setInterval(hb, 10000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const W = window as any;
    const init = () => { pl.current = new W.YT.Player('yt', { width: '320', height: '180', playerVars: { controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1 },
      events: { onReady: () => setReady(true), onStateChange: (e: any) => { if (e.data === 0) next('played'); }, onError: () => next('failed') } }); };
    if (W.YT?.Player) init(); else { W.onYouTubeIframeAPIReady = init; const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s); } }, []);
  useEffect(() => { if (!ready) return; if (cur) pl.current.loadVideoById(cur.youtube_video_id); else pl.current.stopVideo?.(); }, [ready, cur?.id]);
  useEffect(() => { const t = setInterval(() => { try { setPos(pl.current?.getCurrentTime?.() || 0); } catch {} }, 500); return () => clearInterval(t); }, []);
  const paused = d.ps?.playback_status === 'paused';
  const toggle = async () => { if (!pl.current || !cur) return; if (paused) { pl.current.playVideo(); await api('playback', { status: 'playing' }, token); }
    else { pl.current.pauseVideo(); await api('playback', { status: 'paused' }, token); } load(); };
  return <div className="max-w-6xl mx-auto p-4 grid lg:grid-cols-[320px_1fr] gap-4">
    <div className="space-y-4"><div className="card text-center"><div className="text-xl font-extrabold">🎧 MUSIC QUEUE PARTY</div>
      <div className="text-sm font-bold mt-2">SCAN TO JOIN</div><div className="text-xs opacity-70">สแกนเพื่อร่วมส่งเพลง</div>
      {qr && <img src={qr} className="w-full max-w-[260px] mx-auto my-3" />}<div className="text-sm mb-3">เคยเข้าห้องทั้งหมด {d.visitors} คน</div>
      <div className="flex gap-2 justify-center"><button className="btn2" onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</button>
        <a className="btn2" href={qr} download="music-queue-party-qr.png">ดาวน์โหลด QR</a></div></div></div>
    <div className="space-y-4"><div className="card"><div id="yt-wrap" className="rounded-2xl overflow-hidden w-[320px] max-w-full mx-auto"><div id="yt" /></div>
      <div className="mt-3"><NowPlaying d={d} /></div>
      <div className="mt-3"><div className="h-2 rounded-full bg-secondary/40 overflow-hidden"><div className="h-full bg-primary" style={{ width: `${cur ? Math.min(100, (pos / cur.duration_seconds) * 100) : 0}%` }} /></div>
        <div className="flex justify-between text-xs mt-1"><span>{fmt(pos)}</span><span>{cur ? fmt(cur.duration_seconds) : '0:00'}</span></div></div>
      <div className="text-center mt-2"><button className="btn text-lg" onClick={toggle} disabled={!cur}>{paused ? '▶️ Play' : '⏸ Pause'}</button></div>
      <div className="text-xs opacity-60 text-center mt-2">หากเพลงไม่เริ่มเอง ให้กด Play หนึ่งครั้ง (เบราว์เซอร์บล็อกเสียงอัตโนมัติ)</div></div>
      <VoteBox d={d} load={load} /><AddPanel token={token} load={load} /><Queue d={d} /></div></div>;
}
