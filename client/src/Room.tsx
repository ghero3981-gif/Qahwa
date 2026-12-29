import { useCallback, useEffect, useRef, useState } from 'react';
import type { Choice, ChatMsg, RoomView } from '../../shared/protocol.ts';
import { sideOf, seatCount, type End, type Pile } from '../../shared/engine.ts';
import { req, storage } from './net.ts';
import { TableScene, type HandMode, type Label } from './three/TableScene.ts';
import { AudioSettings, Modal } from './ui.tsx';
import { useFriends } from './Home.tsx';
import { CAFE_NAMES, LIGHTS, MODES, say } from './text.ts';
import { DRINKS, MENU, WAITER_LINE, WALK_MS } from '../../shared/menu.ts';
import { sfx, startAmbience, voice } from './audio.ts';

const EMOJIS = ['😂', '😎', '🔥', '👏', '😡', '😭', '🤔', '☕', '💪', '🙈', '👀', '❤️'];

export function Room({ view, chats, connected, toast }: { view: RoomView; chats: ChatMsg[]; connected: boolean; toast(m: string): void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [handMode, setHandMode] = useState<HandMode>((storage.get('qm.hand') as HandMode) || 'hold');
  const [flipped, setFlipped] = useState(new Set<string>());
  const [raz3, setRaz3] = useState(false);
  const [labels, setLabels] = useState<Label[]>([]);
  const [panel, setPanel] = useState<'chat' | 'audio' | 'people' | null>(null);
  const [seen, setSeen] = useState(chats.length);
  const [banner, setBanner] = useState<{ title: string; domina: boolean } | null>(null);
  const [showScore, setShowScore] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<TableScene | null>(null);
  const bar = useRef<HTMLElement>(null);
  const latest = useRef({ view, raz3, busy: false });
  latest.current.view = view; latest.current.raz3 = raz3;

  const g = view.game;
  const you = view.you;
  const spectator = you.seat === null;
  const shuffle = view.shuffle;
  const inLobby = !g && !shuffle;
  const waiter = view.waiter;

  const act = useCallback(async (ev: string, data: object = {}) => {
    if (latest.current.busy) return;
    latest.current.busy = true;
    const r = await req(ev, data);
    latest.current.busy = false;
    if (!r.ok) toast(say(r.error));
  }, [toast]);

  const placeAt = useCallback((tileId: string, end: End) => {
    const { view: v, raz3: slam } = latest.current;
    if (!v.you.playable.find((p) => p.id === tileId)?.ends.includes(end)) return toast(say(v.game?.turn === v.you.seat ? 'illegal_move' : 'not_your_turn'));
    void act('game:play', { tileId, end, raz3: slam, version: v.game!.version });
    setSelected(null); setRaz3(false);                       // RAZ3 is chosen again for every move
  }, [act, toast]);

  // before the first draw a tap only looks at the tile; once a side is locked it draws from it
  const draw = useCallback((end: Pile) => {
    const v = latest.current.view;
    const side = v.game!.drawSide;
    if (side && side !== end) return toast(say('side_locked'));
    void act(side ? 'game:draw' : 'game:peek', { end, version: v.game!.version });
  }, [act, toast]);
  const take = (end: Pile) => act('game:draw', { end, version: latest.current.view.game!.version });

  useEffect(() => {
    scene.current = new TableScene(host.current!, { select: setSelected, placeAt, draw }, setLabels);
    (window as any).__scene = scene.current;
    return () => { scene.current?.dispose(); scene.current = null; };
  }, [placeAt, draw]);

  useEffect(() => { scene.current?.update(view, selected, handMode, flipped); }, [view, selected, handMode, flipped]);
  // tell the scene how tall the controls are so held tiles sit above them
  useEffect(() => {
    const measure = () => scene.current?.setBottomInset(bar.current?.offsetHeight ?? 0);
    measure();
    if (!bar.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(bar.current);
    return () => ro.disconnect();
  }, [view]);
  useEffect(() => { startAmbience(view.settings.cafe); }, [view.settings.cafe]);
  useEffect(() => { if (selected && !you.hand.some((t) => t.id === selected)) setSelected(null); }, [you.hand, selected]);
  useEffect(() => { if (panel === 'chat') setSeen(chats.length); }, [panel, chats.length]);

  // announcements follow confirmed server actions only
  const lastN = useRef(g?.lastAction?.n ?? -1);
  useEffect(() => {
    const a = g?.lastAction;
    if (!a || a.n === lastN.current) return;
    lastN.current = a.n;
    const who = view.seats[a.seat]?.name ?? '';
    const flash = (title: string, domina = false) => { setBanner({ title, domina }); setTimeout(() => setBanner(null), domina ? 2600 : 1500); };
    if (a.type === 'start') { setShowScore(false); setBanner(null); sfx('start'); voice('yalla'); }
    if (a.type === 'draw') sfx('draw');
    if (a.type === 'pass') { const m = view.settings.rules.magalli; sfx(m ? 'magalli' : 'pass'); flash(`${who}: ${m ? 'مِجَلّي!' : 'باس'}`); }
    if (a.type === 'play' && a.raz3) setTimeout(() => flash(`${who} رزع!`), 320);
    if (g!.result) {
      const r = g!.result;
      const won = you.seat !== null && r.winnerSide === sideOf(view.settings.mode, you.seat);
      setTimeout(() => {
        if (a.domina) { flash('دومنة!', true); voice('domina'); }
        else { flash(r.winnerSide === null ? 'القفلة تعادل' : 'اللعبة قفلت', true); voice('afalet'); }
      }, 600);
      setTimeout(() => { setShowScore(true); if (you.seat !== null && r.winnerSide !== null) sfx(won ? 'win' : 'lose'); if (r.matchOver) voice('mabrook'); }, 2900);
    } else if (g!.turn === you.seat && a.seat !== you.seat) { sfx('turn'); voice('dorak'); }
  }, [g, view, you.seat]);

  // the waiter greets once when he reaches the table
  const greeted = useRef(0);
  useEffect(() => {
    if (waiter?.phase !== 'ordering' || greeted.current === waiter.id) return;
    greeted.current = waiter.id;
    voice(`waiter-${view.settings.cafe}`);
  }, [waiter?.id, waiter?.phase, view.settings.cafe]);

  const chooseHand = (m: HandMode) => { setHandMode(m); storage.set('qm.hand', m); sfx('slide'); };
  const rotate = () => { if (!selected) return; const n = new Set(flipped); n.has(selected) ? n.delete(selected) : n.add(selected); setFlipped(n); sfx('rotate'); };
  const invite = async () => {
    const url = `${location.origin}/?room=${view.code}`;
    try {
      if (navigator.share) await navigator.share({ title: 'قهوة ماشي', text: `تعالى العب معانا، كود الروم ${view.code}`, url });
      else { await navigator.clipboard.writeText(url); toast('اللينك اتنسخ'); }
    } catch { toast(`ابعت الكود ده: ${view.code}`); }
  };

  const sel = you.playable.find((p) => p.id === selected);
  const myTurn = !!g && !g.result && g.turn === you.seat;
  const sideName = (side: number) => view.settings.mode === '2v2'
    ? view.seats.filter((_, i) => i % 2 === side).map((s) => s?.name ?? '—').join(' و ')
    : view.seats[side]?.name ?? '—';
  const full = view.seats.every(Boolean);
  const playingNow = !!shuffle || (!!g && !g.result?.matchOver);
  const shuffler = shuffle?.seat != null ? view.seats[shuffle.seat] : null;
  const orderText = (seat: number) => (waiter && (waiter.phase === 'ordering' || waiter.phase === 'coming')
    ? { pending: '⏳ لسه مطلبش', ordered: '✅ طلب', none: '🚫 مش عايز' }[waiter.status[seat]] : null);
  const unread = panel === 'chat' ? 0 : Math.max(0, chats.length - seen);

  return (
    <div className="room">
      <div className="table3d" ref={host} />

      <header className="bar">
        <button className="icon" aria-label="اخرج من الروم" onClick={() => { if (spectator || !playingNow || confirm('لو خرجت العشرة هتتلغي. متأكد؟')) void act('room:leave'); }}>🚪</button>
        <div className="title"><b>{view.settings.name}{view.fawra > 0 && <em className="fawra">فورة {view.fawra}</em>}</b><small>{CAFE_NAMES[view.settings.cafe].name} · {LIGHTS[view.settings.lighting]} · {MODES[view.settings.mode]} · <span dir="ltr">{view.code}</span>{spectator ? ' · بتتفرج' : ''}</small></div>
        <span className={connected ? 'dot on' : 'dot'} title={connected ? 'متصل' : 'مفصول'} />
        <button className="icon" aria-label="الناس" onClick={() => setPanel(panel === 'people' ? null : 'people')}>👥{view.spectators.length > 0 && <em>{view.spectators.length}</em>}</button>
        <button className="icon" aria-label="الشات" onClick={() => setPanel(panel === 'chat' ? null : 'chat')}>💬{unread > 0 && <em>{unread}</em>}</button>
        <button className="icon" aria-label="الصوت" onClick={() => setPanel('audio')}>🔊</button>
      </header>

      {g && (
        <div className="scores">
          {g.scores.map((s, i) => <span key={i} className={you.seat !== null && sideOf(view.settings.mode, you.seat) === i ? 'mine' : ''}>{view.settings.mode === '2v2' ? `فريق ${i + 1}: ` : ''}{sideName(i)} <b>{s}</b></span>)}
          {!shuffle && g.boneyard > 0 && <span>المسحب <b>{g.boneyard}</b></span>}
          <span>{view.settings.rules.system === 'rafa' ? 'رفع' : view.settings.rules.targetScore ? '' : 'بنط'}{view.settings.rules.targetScore ? ` على ${view.settings.rules.targetScore} بنط` : ''}</span>
        </div>
      )}

      {!inLobby && labels.map((l) => {
        const s = view.seats[l.seat];
        if (!s) return null;
        const order = orderText(l.seat);
        const shown = you.revealed.some((r) => r.seat === l.seat);
        return (
          <div key={l.seat} className={`plate${!!g && !shuffle && g.turn === l.seat && !g.result ? ' turn' : ''}`} style={{ left: l.x, top: l.y }}>
            <span>{s.avatar} <b>{s.name}</b> <i className={s.online ? 'dot on' : 'dot'} /></span>
            <small>{shuffle ? '' : `${s.tiles} بلاطة`}{view.settings.mode === '2v2' ? ` · فريق ${(l.seat % 2) + 1}` : ''}</small>
            {order && <small>{order}</small>}
            {spectator && view.settings.allowTileRequests && playingNow && (
              shown ? <small>👁 شايف بلاطه</small>
                : you.requested.includes(l.seat) ? <small>مستني رده…</small>
                  : <button onClick={() => act('reveal:request', { seat: l.seat })}>اطلب تشوف بلاطه</button>
            )}
          </div>
        );
      })}

      {you.incoming.length > 0 && (
        <div className="notice">
          <p>👁 <b>{you.incoming[0].name}</b> عايز يشوف بلاطك</p>
          <div className="row">
            <button className="primary" onClick={() => act('reveal:answer', { userId: you.incoming[0].userId, accept: true })}>موافق</button>
            <button onClick={() => act('reveal:answer', { userId: you.incoming[0].userId, accept: false })}>لأ</button>
          </div>
        </div>
      )}
      {you.watching.length > 0 && (
        <div className="watching">{you.watching.map((w) => <button key={w.userId} onClick={() => act('reveal:revoke', { userId: w.userId })}>👁 {w.name} شايف بلاطك · اقفل</button>)}</div>
      )}

      {inLobby && (
        <section className="lobby">
          <h2>{full ? 'الترابيزة كملت' : 'مستنيين اللعيبة…'}</h2>
          <p>كود الروم <b className="code" dir="ltr">{view.code}</b></p>
          <div className="seats">
            {Array.from({ length: seatCount(view.settings.mode) }, (_, i) => {
              const s = view.seats[i];
              return (
                <div key={i} className="seat">
                  <small>{view.settings.mode === '2v2' ? `فريق ${(i % 2) + 1}` : `كرسي ${i + 1}`}</small>
                  {s ? <b>{s.avatar} {s.name} <i className={s.online ? 'dot on' : 'dot'} /></b>
                    : <button onClick={() => (spectator ? act('room:join', { code: view.code, as: 'player', seat: i }) : act('room:seat', { seat: i }))}>اقعد هنا</button>}
                  {s && view.hostId === you.userId && s.userId !== you.userId && <button className="small" onClick={() => act('room:kick', { userId: s.userId })}>شيل</button>}
                </div>
              );
            })}
          </div>
          <p><small>متفرجين: {view.spectators.length}/{view.settings.maxSpectators}</small></p>
          <div className="row">
            <button onClick={invite}>ابعت دعوة</button>
            {view.hostId === you.userId
              ? <button className="primary" disabled={!full} onClick={() => act('game:start')}>ابدأ اللعب</button>
              : <span>صاحب الروم هيبدأ</span>}
          </div>
        </section>
      )}

      {shuffle && (
        <div className="shuffle">
          {shuffle.state === 'waiting' ? (
            spectator ? <p>مستنيين حد من اللعيبة يسيّق…</p>
              : <button className="primary" onClick={() => act('game:shuffle', { id: shuffle.id })}>سيّق البلاطات</button>
          ) : (
            <p><span className="avatar">{shuffler?.avatar}</span> <b>{shuffler?.name ?? ''}</b> بيسيّق البلاط…</p>
          )}
        </div>
      )}

      {view.vote && !shuffle && <VotePanel view={view} act={act} />}

      {waiter && <WaiterPanel key={waiter.id} view={view} act={act} />}

      {!spectator && g && !shuffle && !g.result && (
        <footer className="actions" ref={bar}>
          <p className={myTurn ? 'status mine' : 'status'} aria-live="polite">
            {!myTurn ? `دور ${view.seats[g.turn]?.name ?? ''}${view.seats[g.turn]?.online ? '' : ' (النت فصل، مستنيينه)'}`
              : you.can.draw ? g.drawSide ? `معندكش، اسحب من ${g.drawSide === 'top' ? 'فوق' : 'تحت'}` : you.peek ? 'خدها، أو بص على الناحية التانية' : 'معندكش، بص على بلاطة فوق أو تحت'
                : you.can.pass ? (view.settings.rules.magalli ? 'مفيش حاجة تركب' : 'مفيش حاجة تركب، قول باس')
                  : sel ? 'اضغط على المكان البرتقالي أو اسحب البلاطة' : 'دورك، اختار بلاطة'}
          </p>
          {you.can.draw && (g.drawSide
            ? <button className="primary" onClick={() => take(g.drawSide!)}>اسحب من {g.drawSide === 'top' ? 'فوق' : 'تحت'}</button>
            : <div className="row">
                <div className="segmented">{(['top', 'bottom'] as const).map((p) => <button key={p} aria-pressed={you.peek?.side === p} onClick={() => draw(p)}>شوف {p === 'top' ? 'فوق' : 'تحت'}</button>)}</div>
                {you.peek && <><span className="peek" dir="ltr">{you.peek.tile.a} | {you.peek.tile.b}</span><button className="primary" onClick={() => take(you.peek!.side)}>خد دي</button></>}
              </div>)}
          {you.can.pass && <button className="magalli" onClick={() => act('game:pass', { version: g.version })}>{view.settings.rules.magalli ? '✋ مِجَلّي' : 'باس'}</button>}
          {myTurn && you.can.play && (
            <div className="row">
              <div className="segmented">
                <button aria-pressed={!raz3} onClick={() => setRaz3(false)}>عادي</button>
                <button aria-pressed={raz3} className="raz3" onClick={() => setRaz3(true)}>💥 رزع</button>
              </div>
              {sel?.ends.map((e) => <button key={e} className="primary" onClick={() => placeAt(sel.id, e)}>{g.chain.length ? (e === 'left' ? 'حط شمال' : 'حط يمين') : 'حط البلاطة'}</button>)}
              {selected && <button className="icon" aria-label="لف البلاطة" onClick={rotate}>⟳</button>}
            </div>
          )}
          <div className="segmented small">
            <button aria-pressed={handMode === 'hold'} onClick={() => chooseHand('hold')}>في إيدي</button>
            <button aria-pressed={handMode === 'table'} onClick={() => chooseHand('table')}>على الترابيزة</button>
          </div>
        </footer>
      )}

      {banner && <div className={banner.domina ? 'banner domina' : 'banner'} role="status">{banner.title}</div>}

      {g?.result && !shuffle && showScore && (
        <div className="scorecard">
          <h2>{g.result.winnerSide === null ? 'تعادل، محدش خد بنط' : `${g.result.matchOver ? 'مبروك العشرة' : 'الدور لـ'} ${sideName(g.result.winnerSide)}`}</h2>
          {g.result.stoppedWithPile && <p>مفيش في المسحب ولا بلاطة تركب، فالدور وقف.</p>}
          {g.result.lows && (
            <p>أقل بنط: {[0, 1].map((t) => <span key={t}> فريق {t + 1} ({sideName(t)}): <b>{g.result!.lows![t]}</b>{t === 0 ? ' ·' : ''}</span>)}</p>
          )}
          {g.result.winnerSide !== null && (
            <p>+<b>{g.result.points}</b> بنط{view.settings.rules.system === 'rafa' ? ` (الحقيقي ${g.result.raw})` : ''}
              <small>المحسوب: بلاط {g.result.counted.map((i) => view.seats[i]?.name).join(' + ')}</small></p>
          )}
          <ul>{view.seats.map((s, i) => <li key={i}><span>{s?.name ?? '—'}</span><span dir="ltr">{g.result!.hands[i].map((t) => `${t.a}|${t.b}`).join('  ') || '✓'}</span><b className={g.result!.counted.includes(i) ? 'counted' : 'skipped'}>{g.result!.pips[i]}</b></li>)}</ul>
          <details><summary>سجل الأدوار ({g.history.length})</summary>
            <table><thead><tr><th>الدور</th><th>الكسبان</th><th>أقل بنط</th><th>الحقيقي</th><th>المحسوب</th><th>المجموع</th></tr></thead>
              <tbody>{g.history.map((h) => <tr key={h.round}><td>{h.round}</td><td>{h.winnerSide === null ? 'تعادل' : sideName(h.winnerSide)}</td><td dir="ltr">{h.lows ? h.lows.join(' - ') : '—'}</td><td>{h.raw}</td><td>{h.points}</td><td dir="ltr">{h.totals.join(' - ')}</td></tr>)}</tbody></table>
          </details>
          <div className="row">
            <button onClick={() => setShowScore(false)}>شوف الترابيزة</button>
            {!spectator && !g.result.matchOver && !view.vote?.open && <button className="primary" onClick={() => act('game:next', { version: g.version })}>الدور اللي بعده</button>}
            {g.result.matchOver && view.hostId === you.userId && !view.vote?.open && <button className="primary" onClick={() => act('game:start')}>عشرة تانية</button>}
          </div>
        </div>
      )}
      {g?.result && !shuffle && !showScore && !banner && <button className="reopen primary" onClick={() => setShowScore(true)}>الحساب</button>}

      {panel === 'chat' && <Chat chats={chats} spectator={spectator} onClose={() => setPanel(null)} act={act} />}
      {panel === 'audio' && <Modal title="الصوت" onClose={() => setPanel(null)}><AudioSettings /></Modal>}
      {panel === 'people' && <People view={view} onClose={() => setPanel(null)} act={act} invite={invite} toast={toast} />}
    </div>
  );
}

function Chat({ chats, spectator, onClose, act }: { chats: ChatMsg[]; spectator: boolean; onClose(): void; act(ev: string, d: object): void }) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [chats.length]);
  return (
    <aside className="drawer" aria-label="الشات">
      <header><h3>{spectator ? 'شات المتفرجين' : 'شات الترابيزة'}</h3><button className="icon" aria-label="اقفل" onClick={onClose}>✕</button></header>
      {spectator && <p><small>اللعيبة مش شايفين كلامكم.</small></p>}
      <div className="msgs">
        {chats.map((m) => <p key={m.id} className={m.emoji ? 'emoji' : ''}><b>{m.avatar} {m.from}{m.channel === 'spectators' && !spectator ? ' (متفرج)' : ''}:</b> <span>{m.text}</span></p>)}
        <div ref={end} />
      </div>
      <div className="emojis">{EMOJIS.map((e) => <button key={e} onClick={() => act('chat:send', { text: e, emoji: true })}>{e}</button>)}</div>
      <form className="row" onSubmit={(ev) => { ev.preventDefault(); if (text.trim()) act('chat:send', { text }); setText(''); }}>
        <input value={text} maxLength={200} placeholder="اكتب حاجة…" onChange={(e) => setText(e.target.value)} /><button>ابعت</button>
      </form>
    </aside>
  );
}

function People({ view, onClose, act, invite, toast }: { view: RoomView; onClose(): void; act(ev: string, d: object): void; invite(): void; toast(m: string): void }) {
  const [data] = useFriends();
  const isHost = view.hostId === view.you.userId;
  return (
    <aside className="drawer" aria-label="الناس">
      <header><h3>الناس</h3><button className="icon" aria-label="اقفل" onClick={onClose}>✕</button></header>
      <h4>المتفرجين ({view.spectators.length})</h4>
      <ul className="list">{view.spectators.map((s) => <li key={s.userId}><span>{s.avatar} {s.name}</span>{isHost && s.userId !== view.you.userId && <button onClick={() => act('room:kick', { userId: s.userId })}>شيل</button>}</li>)}</ul>
      <h4>اعزم صاحبك</h4>
      <ul className="list">{data.friends.filter((f) => f.online).map((f) => <li key={f.id}><span>{f.avatar} {f.name}</span><button onClick={() => { act('friends:invite', { id: f.id }); toast('الدعوة اتبعتت'); }}>اعزم</button></li>)}</ul>
      <button onClick={invite}>ابعت لينك الروم</button>
    </aside>
  );
}

function WaiterPanel({ view, act }: { view: RoomView; act(ev: string, d: object): void }) {
  const w = view.waiter!;
  const [choice, setChoice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);            // never pops over the tiles by itself
  const [note, setNote] = useState(true);
  const seat = view.you.seat;
  useEffect(() => { setNote(true); const t = setTimeout(() => setNote(false), WALK_MS + 2000); return () => clearTimeout(t); }, [w.phase]);
  const ordering = w.phase === 'ordering';
  const pending = seat !== null && w.status[seat] === 'pending';
  const list = w.drinks.map((d) => `${view.seats[d.seat]?.name}: ${DRINKS[d.drink]}`).join(' · ');
  return (
    <>
      {ordering && <div className="bubble" role="status">🤵 «{WAITER_LINE}»</div>}
      {note && w.phase === 'leaving' && <div className="bubble">الطلبات اتاخدت{list ? ` · ${list}` : ''}</div>}
      {note && w.phase === 'serving' && <div className="bubble">المشاريب وصلت · {list}</div>}
      {note && w.phase === 'collecting' && <div className="bubble">القهوجي بيلم الكوبايات</div>}
      {ordering && pending && open && (
        <div className="menu" role="dialog" aria-label="المنيو">
          <header><h3>المنيو</h3><button className="small" onClick={() => setOpen(false)}>بعدين</button></header>
          {MENU.map((group) => (
            <div key={group.title}>
              <h4>{group.title}</h4>
              <div className="drinks">{group.items.map(([id, name]) => <button key={id} aria-pressed={choice === id} onClick={() => setChoice(id)}>{name}</button>)}</div>
            </div>
          ))}
          <div className="row">
            <button className="primary" disabled={!choice} onClick={() => act('waiter:order', { id: w.id, drink: choice })}>أكّد الطلب</button>
            <button onClick={() => act('waiter:order', { id: w.id, drink: null })}>مش عايز حاجة</button>
          </div>
        </div>
      )}
      {ordering && pending && !open && <button className="reopen-menu primary" onClick={() => setOpen(true)}>☕ اطلب مشروبك</button>}
      {ordering && seat !== null && !pending && <div className="ordered">{w.mine ? `طلبك: ${DRINKS[w.mine]}` : 'مش عايز حاجة'}</div>}
    </>
  );
}

function VotePanel({ view, act }: { view: RoomView; act(ev: string, d: object): void }) {
  const v = view.vote!;
  const [min, setMin] = useState(false);
  useEffect(() => setMin(false), [v.id, v.open]);
  const two = v.losers.length === 2;
  const cast = (choice: Choice, target?: string) => act('vote:cast', { id: v.id, choice, target });
  const text = { one: 'يطلعوا لاعب من الخسرانين', two: 'يطلعوا الاتنين الخسرانين', stay: 'يكملوا فرجة' } as const;
  if (min) return <button className="vote-tab primary" onClick={() => setMin(false)}>🗳 التصويت {v.voted}/{v.total}</button>;
  return (
    <section className="vote" aria-label="تصويت المتفرجين">
      <header><b>تصويت فورة {v.fawra}</b><small>{v.open ? `صوّت ${v.voted} من ${v.total}` : 'خلص'}</small><button className="small" onClick={() => setMin(true)}>صغّر</button></header>
      {v.result && <p><b>{text[v.result.choice]}</b>{v.result.removed.length > 0 && ` · طلع: ${v.result.removed.join(' و ')}`}</p>}
      <div className="choices">
        {two || v.losers.length === 1
          ? v.losers.map((l) => <button key={l.userId} disabled={!v.canVote} onClick={() => cast('one', l.userId)}>يطلعوا {l.name}<span className="count">{v.targets[l.userId]}</span></button>)
          : null}
        {two && <button disabled={!v.canVote} onClick={() => cast('two')}>{text.two}<span className="count">{v.counts.two}</span></button>}
        <button disabled={!v.canVote} onClick={() => cast('stay')}>{text.stay}<span className="count">{v.counts.stay}</span></button>
      </div>
      {two && <small>«لاعب من الخسرانين»: {v.counts.one} صوت</small>}
      {v.mine && <small>صوتك اتسجل</small>}
    </section>
  );
}
