import { useEffect, useState } from 'react';

// แขกบนมือถือต้องเปิดจากไอคอนบนหน้าจอหลักเท่านั้น (คอมพิวเตอร์และหน้า /host ไม่ถูกบังคับ)
const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const mobile = ios || /Android/.test(ua);
const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
const inApp = /Line\/|FBAN|FBAV|Instagram|TikTok|; wv\)/i.test(ua);

export default function InstallGate({ children }: { children: any }) {
  const [prompt, setPrompt] = useState<any>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const on = (e: any) => { e.preventDefault(); setPrompt(e); };
    window.addEventListener('beforeinstallprompt', on);
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);
  if (!mobile || installed) return children;
  const copy = () => navigator.clipboard?.writeText(location.href).then(() => setCopied(true)).catch(() => {});
  const steps = inApp
    ? ['กดปุ่มคัดลอกลิงก์ด้านล่าง', ios ? 'เปิดแอป Safari แล้ววางลิงก์' : 'เปิดแอป Chrome แล้ววางลิงก์', 'ทำตามขั้นตอนติดตั้งที่ขึ้นมา']
    : ios
      ? ['กดปุ่มแชร์ (สี่เหลี่ยมมีลูกศรขึ้น) ถ้าไม่เห็นให้กด ••• ก่อน', 'เลือก “เพิ่มไปยังหน้าจอโฮม”', 'กด “เพิ่ม” แล้วเปิดจากไอคอน “คิวเพลง”']
      : ['กดเมนู ⋮ ของเบราว์เซอร์', 'เลือก “ติดตั้งแอป” หรือ “เพิ่มลงในหน้าจอหลัก”', 'เปิดจากไอคอน “คิวเพลง”'];
  return <div className="min-h-screen flex items-center justify-center p-4">
    <div className="card w-full max-w-sm text-center">
      <div className="brand text-2xl">MUSIC QUEUE PARTY</div>
      <div className="font-bold mt-3">ติดตั้งลงหน้าจอหลักก่อนใช้งาน</div>
      <ol className="text-left list-decimal pl-5 mt-3 space-y-2">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
      {prompt && <button className="w-full mt-4 rounded-full bg-primary/30 py-3 font-bold" onClick={() => prompt.prompt()}>ติดตั้งเลย</button>}
      <button className="w-full mt-3 rounded-full border border-primary py-3 font-bold" onClick={copy}>{copied ? '✓ คัดลอกแล้ว' : 'คัดลอกลิงก์'}</button>
    </div></div>;
}
