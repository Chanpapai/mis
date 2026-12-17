import { useEffect } from 'react'; import { joinRoom } from './lib'; import { useRoom, NowPlaying, Queue, VoteBox, AddPanel, ThemeToggle } from './ui';
export default function Guest() {
  const { d, load } = useRoom(); useEffect(() => { joinRoom().then(load); }, []);
  return <div className="max-w-xl mx-auto p-4 space-y-4"><div className="relative text-center"><ThemeToggle className="absolute right-0 top-0" />
    <div className="text-2xl font-extrabold bg-gradient-to-r from-aqua to-iris bg-clip-text text-transparent">🎧 MUSIC QUEUE PARTY</div>
    <div className="text-sm opacity-70">{d.name}</div></div>
    <NowPlaying d={d} /><VoteBox d={d} load={load} /><AddPanel load={load} /><Queue d={d} className="max-h-80" /></div>;
}
