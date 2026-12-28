import { useEffect, useState } from 'react';
import type { Cafe, Friend, Profile, RoomSummary } from '../../shared/protocol.ts';
import { DEFAULT_RULES, TARGETS, type Mode, type Rules } from '../../shared/engine.ts';
import { req, socket, storage } from './net.ts';
import { AudioSettings, Logo, Modal } from './ui.tsx';
import { CAFE_NAMES, LIGHTS, MODES, say } from './text.ts';
import { sfx, startAmbience } from './audio.ts';

export type Panel = 'quick' | 'create' | 'join' | 'watch' | 'friends' | 'settings' | 'profile' | null;
const AVATARS = ['☕', '🫖', '🎩', '🕶️', '🧔', '👳', '🧕', '👩', '👨', '👴', '🐪', '🦅'];

export function Home({ profile, onProfile, toast, initialCode }: {
  profile: Profile; onProfile(p: Profile): void; toast(m: string): void; initialCode: string;
}) {
  const [panel, setPanel] = useState<Panel>(initialCode ? 'join' : null);
  const [cafe, setCafe] = useState<Cafe>((storage.get('qm.cafe') as Cafe) || 'shams');
  useEffect(() => { startAmbience(cafe); storage.set('qm.cafe', cafe); }, [cafe]);
  const close = () => setPanel(null);
  const go = async (ev: string, data: object) => { const r = await req(ev, data); if (!r.ok) toast(say(r.error)); };

  return (
    <main className={`home cafe-${cafe}`}>
      <Scenery />
      <div className="home-inner">
        <header>
          <button className="me" onClick={() => setPanel('profile')}>
            <span className="avatar">{profile.avatar}</span>
            <span><b>{profile.name}</b><small><i className="dot on" /> أونلاين · {profile.stats.wins} مكسب من {profile.stats.games}</small></span>
          </button>
        </header>
        <div className="brand">
          <Logo big />
          <h1>قهوة ماشي</h1>
          <p dir="ltr">QAHWT MASHI</p>
        </div>
        <nav>
          <button className="primary" onClick={() => setPanel('quick')}>العب دلوقتي</button>
          <button onClick={() => setPanel('create')}>اعمل روم</button>
          <button onClick={() => setPanel('join')}>ادخل روم</button>
          <button onClick={() => setPanel('watch')}>اتفرج على اللعب</button>
          <button onClick={() => setPanel('friends')}>الأصحاب</button>
          <button onClick={() => setPanel('settings')}>الإعدادات</button>
        </nav>
        <div className="cafes" role="radiogroup" aria-label="اختار القهوة">
          {(Object.keys(CAFE_NAMES) as Cafe[]).map((c) => (
            <button key={c} role="radio" aria-checked={c === cafe} className={`swatch cafe-${c}`} onClick={() => setCafe(c)}>
              <b>{CAFE_NAMES[c].name}</b><small>{CAFE_NAMES[c].hint}</small>
            </button>
          ))}
        </div>
      </div>

      {panel === 'quick' && (
        <Modal title="العب دلوقتي" onClose={close}>
          <p>هنقعدك على أول ترابيزة عامة فاضية، أو نفتحلك واحدة.</p>
          <div className="stack">{(Object.keys(MODES) as Mode[]).map((m) => <button key={m} className="primary" onClick={() => go('room:quick', { mode: m })}>{MODES[m]}</button>)}</div>
        </Modal>
      )}
      {panel === 'create' && <CreateRoom cafe={cafe} onClose={close} onCreate={(s) => go('room:create', s)} />}
      {panel === 'join' && <Join initialCode={initialCode} onClose={close} go={go} />}
      {panel === 'watch' && <Join watchOnly initialCode="" onClose={close} go={go} />}
      {panel === 'friends' && <Friends profile={profile} onClose={close} toast={toast} go={go} />}
      {panel === 'settings' && <Modal title="الإعدادات" onClose={close}><AudioSettings /></Modal>}
      {panel === 'profile' && <ProfilePanel profile={profile} onProfile={onProfile} toast={toast} onClose={close} />}
    </main>
  );
}

/** Drawn coffee shop backdrop: wall, lamps, shutters and a wooden table edge. */
function Scenery() {
  return (
    <div className="scenery" aria-hidden>
      <div className="shutter a" /><div className="shutter b" />
      <div className="lamp a"><i /></div><div className="lamp b"><i /></div>
      <div className="steam a" /><div className="steam b" />
      <div className="tabletop">
        <div className="glass a" /><div className="glass b" />
        <div className="bone r1">⚅<hr />⚂</div><div className="bone r2">⚁<hr />⚀</div>
      </div>
    </div>
  );
}

function CreateRoom({ cafe, onClose, onCreate }: { cafe: Cafe; onClose(): void; onCreate(s: object): void }) {
  const [s, set] = useState({ name: '', mode: '1v1' as Mode, cafe, lighting: 'asri' as 'asri' | 'sahranin', isPublic: true, allowSpectators: true, maxSpectators: 10, allowTileRequests: true });
  const [rules, setRules] = useState<Rules>(DEFAULT_RULES);
  const up = (p: Partial<typeof s>) => set({ ...s, ...p });
  const select = <K extends keyof Rules>(k: K, label: string, opts: [Rules[K], string][]) => (
    <label><span>{label}</span>
      <select value={String(rules[k])} onChange={(e) => setRules({ ...rules, [k]: opts.find(([v]) => String(v) === e.target.value)![0] })}>
        {opts.map(([v, t]) => <option key={String(v)} value={String(v)}>{t}</option>)}
      </select>
    </label>
  );
  return (
    <Modal title="اعمل روم" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); onCreate({ ...s, rules }); }}>
        <label><span>اسم الروم</span><input value={s.name} maxLength={30} placeholder="سهرة الخميس" onChange={(e) => up({ name: e.target.value })} /></label>
        <div className="segmented">{(Object.keys(MODES) as Mode[]).map((m) => <button type="button" key={m} aria-pressed={s.mode === m} onClick={() => up({ mode: m })}>{MODES[m]}</button>)}</div>
        <label><span>القهوة</span><select value={s.cafe} onChange={(e) => up({ cafe: e.target.value as Cafe })}>{Object.entries(CAFE_NAMES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select></label>
        <div className="previews" role="radiogroup" aria-label="الإضاءة">
          {(Object.keys(LIGHTS) as (keyof typeof LIGHTS)[]).map((l) => (
            <button type="button" role="radio" aria-checked={s.lighting === l} key={l} onClick={() => up({ lighting: l })}>
              <img src={`/preview/${s.cafe}-${l}.jpg`} alt="" /><span>{LIGHTS[l]}</span>
            </button>
          ))}
        </div>
        <div className="segmented" aria-label="نظام الحساب">
          {([['points', 'نقطة بنقطة'], ['rafa', 'رفع رفع']] as const).map(([v, t]) => (
            <button type="button" key={v} aria-pressed={rules.system === v} onClick={() => setRules({ ...rules, system: v, targetScore: TARGETS[v][0] })}>{t}</button>
          ))}
        </div>
        <small>{rules.system === 'rafa' ? 'نقط كل دور بتتقرّب: آخر رقم من ٠ لـ ٥ ينزل، ومن ٦ لـ ٩ يطلع.' : 'النقط بتتحسب زي ما هي.'}</small>
        <div className="segmented" aria-label="الدور على كام">
          {TARGETS[rules.system].map((t) => <button type="button" key={t} aria-pressed={rules.targetScore === t} onClick={() => setRules({ ...rules, targetScore: t })}>{t || 'دور واحد'}</button>)}
        </div>
        {s.mode === '2v2' && (
          <fieldset className="stack">
            <legend>حساب الخسارة في ٢ ضد ٢</legend>
            {([['exclude_winner', 'تلات لعيبة', 'اللي دمنن بس هو اللي مش محسوب: بلاط شريكه + الاتنين المنافسين.'], ['losing_team', 'الفريق الخسران بس', 'بلاط اتنين الفريق الخسران، والفريق الكسبان مش محسوب.']] as const).map(([v, t, d]) => (
              <label className="check" key={v}><input type="radio" name="count2v2" checked={rules.count2v2 === v} onChange={() => setRules({ ...rules, count2v2: v })} /><span><b>{t}</b><small>{d}</small></span></label>
            ))}
            <small>في القفلة محدش دمنن، فبيتحسب بلاط الفريق الخسران بس.</small>
          </fieldset>
        )}
        <label className="check"><input type="checkbox" checked={!s.isPublic} onChange={(e) => up({ isPublic: !e.target.checked })} />روم خاصة (بالكود بس)</label>
        <label className="check"><input type="checkbox" checked={s.allowSpectators} onChange={(e) => up({ allowSpectators: e.target.checked })} />المتفرجين مسموح</label>
        {s.allowSpectators && <>
          <label><span>أقصى عدد متفرجين</span><input type="number" min={0} max={50} value={s.maxSpectators} onChange={(e) => up({ maxSpectators: +e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={s.allowTileRequests} onChange={(e) => up({ allowTileRequests: e.target.checked })} />المتفرج يقدر يطلب يشوف بلاط لاعب</label>
        </>}
        <details>
          <summary>قوانين القعدة</summary>
          <div className="stack">
            {select('firstStarter', 'مين يبدأ أول مرة', [['highest_double', 'أكبر دُش'], ['random', 'قرعة'], ['seat1', 'صاحب الكرسي الأول']])}
            {select('nextStarter', 'مين يبدأ بعد كده', [['winner', 'اللي كسب'], ['rotate', 'بالدور'], ['highest_double', 'أكبر دُش']])}
            {select('scoring', 'الحساب', [['losers_total', 'مجموع بلاط الخسرانين'], ['difference', 'الفرق بس']])}
            {select('tie', 'لو القفلة تعادل', [['no_points', 'محدش ياخد'], ['carry', 'النقط تترحّل']])}
            {s.mode === '2v2' && select('blockedCompare', 'القفلة في ٢ ضد ٢', [['team_total', 'مجموع الفريق'], ['lowest_player', 'أقل لاعب']])}
            <label className="check"><input type="checkbox" checked={rules.magalli} onChange={(e) => setRules({ ...rules, magalli: e.target.checked })} />مِجَلّي (لو مقفولة يبقى "باس" عادي)</label>
          </div>
        </details>
        <button className="primary">افتح الروم</button>
      </form>
    </Modal>
  );
}

function Join({ watchOnly, initialCode, onClose, go }: { watchOnly?: boolean; initialCode: string; onClose(): void; go(ev: string, d: object): void }) {
  const [code, setCode] = useState(initialCode);
  const [list, setList] = useState<RoomSummary[] | null>(null);
  useEffect(() => {
    const load = () => void req<{ rooms: RoomSummary[] }>('rooms:list').then((r) => r.ok && setList(r.rooms));
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);
  const join = (c: string, as: 'player' | 'spectator') => go('room:join', { code: c, as });
  const shown = (list ?? []).filter((r) => !watchOnly || r.allowSpectators);
  return (
    <Modal title={watchOnly ? 'اتفرج على اللعب' : 'ادخل روم'} onClose={onClose}>
      <form className="row" onSubmit={(e) => { e.preventDefault(); join(code, watchOnly ? 'spectator' : 'player'); }}>
        <input className="code" dir="ltr" value={code} maxLength={6} placeholder="ABC123" aria-label="كود الروم" onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <button className="primary" disabled={code.length !== 6}>{watchOnly ? 'اتفرج' : 'العب'}</button>
        {!watchOnly && <button type="button" disabled={code.length !== 6} onClick={() => join(code, 'spectator')}>اتفرج</button>}
      </form>
      <h3>الترابيزات العامة</h3>
      {list && !shown.length && <p>مفيش ترابيزات مفتوحة دلوقتي.</p>}
      <ul className="list">
        {shown.map((r) => (
          <li key={r.code}>
            <span><b>{r.name}</b><small>{CAFE_NAMES[r.cafe].name} · {MODES[r.mode]} · لعيبة {r.players}/{r.seats} · متفرجين {r.spectators}/{r.maxSpectators}{r.playing ? ' · شغالة' : ''}</small></span>
            <span className="row">
              {!watchOnly && !r.playing && r.players < r.seats && <button onClick={() => join(r.code, 'player')}>العب</button>}
              {r.allowSpectators && <button onClick={() => join(r.code, 'spectator')}>اتفرج</button>}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function useFriends() {
  const [data, set] = useState<{ friends: Friend[]; requests: Friend[] }>({ friends: [], requests: [] });
  useEffect(() => {
    const load = () => void req('friends:list').then((r: any) => r.ok && set(r));
    load();
    const t = setInterval(load, 4000);
    const n = (x: string) => x === 'friend_request' && load();
    socket.on('notice', n);
    return () => { clearInterval(t); socket.off('notice', n); };
  }, []);
  return [data, set] as const;
}

function Friends({ profile, onClose, toast, go }: { profile: Profile; onClose(): void; toast(m: string): void; go(ev: string, d: object): void }) {
  const [data, set] = useFriends();
  const [code, setCode] = useState('');
  const call = async (ev: string, d: object, done?: string) => {
    const r: any = await req(ev, d);
    if (!r.ok) return toast(say(r.error));
    set(r); if (done) toast(done);
  };
  return (
    <Modal title="الأصحاب" onClose={onClose}>
      <p>كودك: <b className="code" dir="ltr">{profile.friendCode}</b></p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void call('friends:add', { friendCode: code }, 'الطلب اتبعت'); setCode(''); }}>
        <input dir="ltr" value={code} maxLength={8} placeholder="كود صاحبك" onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <button disabled={code.length !== 8}>ضيف</button>
      </form>
      <ul className="list">
        {data.requests.map((f) => (
          <li key={f.id}><span>{f.avatar} <b>{f.name}</b><small>عايز يبقى صاحبك</small></span>
            <span className="row"><button onClick={() => call('friends:answer', { id: f.id, accept: true })}>قبول</button><button onClick={() => call('friends:answer', { id: f.id, accept: false })}>رفض</button></span></li>
        ))}
        {data.friends.map((f) => (
          <li key={f.id}><span>{f.avatar} <b>{f.name}</b><small><i className={f.online ? 'dot on' : 'dot'} /> {f.online ? 'أونلاين' : 'مش موجود'}</small></span>
            {f.room && <span className="row"><button onClick={() => go('room:join', { code: f.room!, as: 'player' })}>العب معاه</button><button onClick={() => go('room:join', { code: f.room!, as: 'spectator' })}>اتفرج</button></span>}</li>
        ))}
      </ul>
    </Modal>
  );
}

function ProfilePanel({ profile, onProfile, toast, onClose }: { profile: Profile; onProfile(p: Profile): void; toast(m: string): void; onClose(): void }) {
  const [name, setName] = useState(profile.name);
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  const save = async (avatar = profile.avatar) => { const r: any = await req('profile:update', { name, avatar }); if (r.ok) { onProfile(r.profile); sfx('handle'); } };
  const auth = async (ev: 'auth:register' | 'auth:login') => {
    const r: any = await req(ev, { username: user, password: pw });
    if (!r.ok) return toast(say(r.error));
    if (r.token) storage.set('qm.token', r.token);
    onProfile(r.profile); toast(ev === 'auth:register' ? 'الحساب اتسجل' : 'أهلاً بيك تاني'); onClose();
  };
  const s = profile.stats;
  return (
    <Modal title="ملفك" onClose={onClose}>
      <div className="stack">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input value={name} maxLength={20} aria-label="اسمك" onChange={(e) => setName(e.target.value)} /><button>احفظ</button>
        </form>
        <div className="avatars">{AVATARS.map((a) => <button key={a} aria-pressed={a === profile.avatar} onClick={() => save(a)}>{a}</button>)}</div>
        <div className="stats">{([['عشرات', s.games], ['مكسب', s.wins], ['دومنة', s.dominos], ['نقط', s.points]] as const).map(([l, v]) => <div key={l}><b>{v}</b><small>{l}</small></div>)}</div>
        {!profile.registered && <p>احفظ حسابك عشان تدخل بيه من أي جهاز.</p>}
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void auth('auth:login'); }}>
          <input dir="ltr" placeholder="اسم المستخدم" autoComplete="username" value={user} onChange={(e) => setUser(e.target.value)} />
          <input dir="ltr" type="password" placeholder="الباسورد" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <div className="row">
            {!profile.registered && <button type="button" className="primary" onClick={() => auth('auth:register')}>سجّل الحساب ده</button>}
            <button>دخول بحساب تاني</button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
