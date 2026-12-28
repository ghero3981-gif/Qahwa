import { useState, type ReactNode } from 'react';
import { volumes, applyVolumes, unlock, sfx } from './audio.ts';

export const Logo = ({ big }: { big?: boolean }) => (
  <div className={big ? 'logo big' : 'logo'}><b>ماشي</b></div>
);

export function Modal({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="icon" aria-label="اقفل" onClick={onClose}>✕</button></header>
        {children}
      </div>
    </div>
  );
}

export function AudioSettings() {
  const [, force] = useState(0);
  const rows = [['master', 'الصوت العام'], ['sfx', 'صوت البلاط'], ['voice', 'النداء (دومنة!)'], ['waiter', 'القهوجي والكوبايات'], ['ambience', 'دوشة القهوة'], ['music', 'المزيكا']] as const;
  const change = () => { unlock(); applyVolumes(); force((x) => x + 1); };
  return (
    <div className="stack">
      {rows.map(([k, label]) => (
        <label key={k} className="slider"><span>{label}</span>
          <input type="range" min={0} max={1} step={0.05} value={volumes[k]} onChange={(e) => { volumes[k] = +e.target.value; change(); }} />
        </label>
      ))}
      <div className="row">
        <button onClick={() => { volumes.muted = !volumes.muted; change(); }}>{volumes.muted ? '🔇 شغّل الصوت' : '🔊 اكتم الصوت'}</button>
        <button onClick={() => { unlock(); sfx('raz3'); }}>جرّب الرزعة</button>
      </div>
    </div>
  );
}
