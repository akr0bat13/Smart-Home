import { Component, useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useT } from '../i18n';
import { pushBackLayer } from '../lib/back';

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

export function Card({ title, action, children, className, tone }: {
  title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; tone?: 'muted' | 'accent';
}) {
  return (
    <section className={cx('card', tone && `card-${tone}`, className)}>
      {(title || action) && (
        <header className="card-head">{title && <h2>{title}</h2>}{action}</header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <header className="page-head">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      {action}
    </header>
  );
}

export function Toggle({ checked, onChange, label, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      className="toggle" onClick={() => onChange(!checked)}><span /></button>
  );
}

/** A switch always comes with a visible name and, when useful, a one-line explanation. */
export function ToggleRow({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <div className="toggle-row">
      <div><strong>{label}</strong>{hint && <p className="field-hint">{hint}</p>}</div>
      <Toggle label={label} checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, disabled }: {
  value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string; disabled?: boolean;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          disabled={disabled || o.disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Stepper({ value, min, max, step = 1, unit, onChange, label, disabled }: {
  value: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void; label: string; disabled?: boolean;
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label="−" disabled={disabled || value <= min} onClick={() => onChange(value - step)}>−</button>
      <output>{value}<small>{unit}</small></output>
      <button type="button" aria-label="+" disabled={disabled || value >= max} onClick={() => onChange(value + step)}>+</button>
    </div>
  );
}

/** Editable numeric stepper: [−] value unit [+]. The value is a string so it can be empty while typing; `valid` tells the caller if it is in range. */
export const isValidInt = (v: string, min: number, max: number) => /^-?\d+$/.test(v) && Number(v) >= min && Number(v) <= max;
export function NumberField({ value, min, max, step = 1, unit, onChange, label, disabled }: {
  value: string; min: number; max: number; step?: number; unit: string; onChange: (v: string) => void; label: string; disabled?: boolean;
}) {
  const n = /^-?\d+$/.test(value) ? Number(value) : null;
  const bad = value !== '' && !isValidInt(value, min, max);
  return (
    <div className="numfield" data-invalid={bad} data-disabled={!!disabled} role="group" aria-label={label}>
      <button type="button" aria-label="−" disabled={disabled || (n !== null && n <= min)} onClick={() => onChange(String(Math.max(min, (n ?? min) - step)))}>−</button>
      <span className="numfield-mid">
        <input inputMode="numeric" pattern="[0-9]*" value={value} disabled={disabled} aria-label={label} aria-invalid={bad}
          onChange={(e) => onChange(e.target.value.replace(min < 0 ? /[^\d-]/g : /\D/g, '').slice(0, 4))} />
        <span className="unit">{unit}</span>
      </span>
      <button type="button" aria-label="+" disabled={disabled || (n !== null && n >= max)} onClick={() => onChange(String(Math.min(max, (n ?? min - step) + step)))}>+</button>
    </div>
  );
}

export function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'off' }) {
  return <span className={cx('pill', `pill-${tone}`)}>{children}</span>;
}

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <span style={{ width: `${value}%` }} />
    </div>
  );
}

export const Stat = ({ label, value, unit, hint }: { label: string; value: ReactNode; unit?: string; hint?: string }) => (
  <div className="stat">
    <span className="stat-label">{label}</span>
    <span className="stat-value">{value}{unit && <small>{unit}</small>}</span>
    {hint && <span className="stat-hint">{hint}</span>}
  </div>
);

/** Shown when the server withholds a section from this account. */
export function NoAccess({ title }: { title: string }) {
  const { t } = useT();
  return (
    <>
      <PageHeader title={title} />
      <Card><p className="muted">{t('access.denied')}</p></Card>
    </>
  );
}

/** A crash in one page must not blank the whole app: show a message and let navigation recover (keyed by route). */
export class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <div className="card" role="alert"><p>Ошибка отображения страницы. Обновите страницу. / Page failed to render. Reload.</p></div> : this.props.children;
  }
}

export const SectionHeader = ({ title, action }: { title: string; action?: ReactNode }) => (
  <div className="section-head"><h2>{title}</h2>{action}</div>
);

export const EmptyState = ({ text, action }: { text: string; action?: ReactNode }) => (
  <div className="empty"><p className="muted">{text}</p>{action}</div>
);

/**
 * One sheet for every "details / confirm" interaction: bottom on phones, side panel on wide screens.
 * Sticky header with a 48 px close button (and drag-down on the header), scrolling body, Android Back and Esc close the top one.
 */
export function BottomSheet({ title, onClose, children, side }: { title: string; onClose: () => void; children: ReactNode; side?: boolean }) {
  const { t } = useT();
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const drag = useRef<number | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    addEventListener('keydown', key);
    const off = pushBackLayer(() => closeRef.current()); // registered once, so stacking order is the opening order
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => { removeEventListener('keydown', key); off(); before?.focus?.({ preventScroll: true }); };
  }, []);
  // Dragging works on the header only, so scrolling the content or typing never closes the sheet.
  const down = (e: React.PointerEvent) => { if (side || (e.target as HTMLElement).closest('button')) return; drag.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: React.PointerEvent) => { if (drag.current !== null && box.current) box.current.style.transform = `translateY(${Math.max(0, e.clientY - drag.current)}px)`; };
  const up = (e: React.PointerEvent) => {
    if (drag.current === null || !box.current) return;
    const dy = e.clientY - drag.current; drag.current = null; box.current.style.transform = '';
    if (dy > 90) closeRef.current();
  };
  return (
    <div className="sheet-wrap">
      <button type="button" className="sheet-backdrop" aria-label={t('sheet.close')} tabIndex={-1} onClick={onClose} />
      <div ref={box} className={`sheet ${side ? 'side' : ''}`} role="dialog" aria-modal={!side} aria-label={title} tabIndex={-1}>
        <div className="sheet-head" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          {!side && <span className="sheet-grip" aria-hidden />}
          <h2>{title}</h2>
          <button type="button" className="sheet-close" aria-label={t('sheet.close')} onClick={onClose}><X size={22} strokeWidth={2} aria-hidden /></button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
