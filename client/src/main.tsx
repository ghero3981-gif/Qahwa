import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/cairo/arabic-400.css';
import '@fontsource/cairo/arabic-700.css';
import '@fontsource/cairo/arabic-900.css';
import '@fontsource/cairo/latin-400.css';
import '@fontsource/cairo/latin-700.css';
import './styles.css';
import type { ChatMsg, Profile, RoomView } from '../../shared/protocol.ts';
import { req, socket, storage } from './net.ts';
import { Home } from './Home.tsx';
import { Room } from './Room.tsx';
import { Logo } from './ui.tsx';
import { played, sfx, unlock } from './audio.ts';

const linkCode = new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 6) ?? '';
(window as any).__sounds = played;
addEventListener('pointerdown', unlock);

function App() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [chats, setChats] = useState<ChatMsg[]>([]);
  const [connected, setConnected] = useState(false);
  const [needName, setNeedName] = useState(false);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [inviteFrom, setInvite] = useState<{ code: string; from: string; room: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const toast = useCallback((m: string) => { setMsg(m); clearTimeout(timer.current); timer.current = window.setTimeout(() => setMsg(''), 2600); }, []);

  useEffect(() => {
    const signIn = async () => {
      setConnected(true);
      setChats([]);
      const token = storage.get('qm.token');
      if (!token) return setNeedName(true);
      const r: any = await req('auth:token', { token });
      if (r.ok) setProfile(r.profile);
      else if (r.error === 'bad_token') { setProfile(null); setRoom(null); setNeedName(true); }
    };
    socket.on('connect', signIn);
    socket.on('disconnect', () => setConnected(false));
    socket.on('room', (v: RoomView | null) => { setRoom(v); if (!v) setChats([]); });
    socket.on('chat', (m: ChatMsg) => setChats((c) => (c.some((x) => x.id === m.id) ? c : [...c.slice(-80), m])));
    socket.on('profile', setProfile);
    socket.on('presence', (p: { type: 'join' | 'leave'; name: string }) => { sfx(p.type); toast(`${p.name} ${p.type === 'join' ? 'دخل القعدة' : 'مشي'}`); });
    socket.on('invite', (i) => { sfx('invite'); setInvite(i); });
    socket.on('notice', (n: string) => {
      const text: Record<string, string> = { match_abandoned: 'لاعب قام، العشرة اتلغت', reveal_accepted: 'وافق، تقدر تشوف بلاطه', reveal_rejected: 'رفض يوريك بلاطه', friend_request: 'جالك طلب صحوبية' };
      if (text[n]) toast(text[n]);
      if (n === 'reveal_request') sfx('turn');
    });
    if (socket.connected) void signIn();
    return () => { socket.removeAllListeners(); };
  }, [toast]);

  const guest = async () => {
    unlock();
    const r: any = await req('auth:guest', { name });
    if (!r.ok) return toast('مش قادر أوصل للسيرفر');
    storage.set('qm.token', r.token); setProfile(r.profile); setNeedName(false);
  };

  return (
    <>
      {room && profile ? <Room view={room} chats={chats} connected={connected} toast={toast} />
        : profile ? <Home profile={profile} onProfile={setProfile} toast={toast} initialCode={linkCode} />
          : (
            <main className="welcome">
              <Logo big />
              <h1>قهوة ماشي</h1>
              <p dir="ltr">QAHWT MASHI</p>
              {needName ? (
                <form className="stack" onSubmit={(e) => { e.preventDefault(); void guest(); }}>
                  <input value={name} maxLength={20} placeholder="اسمك إيه؟" aria-label="اسمك" onChange={(e) => setName(e.target.value)} />
                  <button className="primary">ادخل القهوة</button>
                </form>
              ) : <p>بنفتح القهوة…</p>}
            </main>
          )}
      {!connected && profile && <div className="offline">النت فصل، بنحاول نرجّعك…</div>}
      {msg && <div className="toast" role="status">{msg}</div>}
      {inviteFrom && (
        <div className="notice">
          <p><b>{inviteFrom.from}</b> عازمك على «{inviteFrom.room}»</p>
          <div className="row">
            <button className="primary" onClick={async () => { const r = await req('room:join', { code: inviteFrom.code, as: 'player' }); if (!r.ok) await req('room:join', { code: inviteFrom.code, as: 'spectator' }); setInvite(null); }}>يلا بينا</button>
            <button onClick={() => setInvite(null)}>بعدين</button>
          </div>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
