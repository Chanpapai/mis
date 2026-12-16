import { useEffect } from 'react'; import { api } from './lib'; import { useRoom, NowPlaying, Queue, VoteBox, AddPanel } from './ui';
export default function Guest() {
  const { d, load } = useRoom(); useEffect(() => { api('join').then(load); }, []);
  return <div className="max-w-xl mx-auto p-4 space-y-4"><div className="text-center"><div className="text-2xl font-extrabold">🎧 MUSIC QUEUE PARTY</div>
    <div className="text-sm opacity-70">{d.name} · เคยเข้าห้อง {d.visitors} คน</div></div>
    <NowPlaying d={d} /><VoteBox d={d} load={load} /><AddPanel load={load} /><Queue d={d} /></div>;
}
