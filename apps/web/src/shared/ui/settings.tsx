import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import { useT } from '../i18n';
import { PageHeader } from '.';

/** Titled group of rows. Renders nothing when every row was filtered out, so the heading never hangs alone. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode[] | ReactNode }) {
  const rows = (Array.isArray(children) ? children : [children]).filter(Boolean);
  if (rows.length === 0) return null;
  return <section className="sgroup"><h2 className="sgroup-title">{title}</h2><div className="card sgroup-card">{rows}</div></section>;
}

interface RowProps { lead?: ReactNode; icon?: LucideIcon; title: string; sub?: string; value?: string; status?: ReactNode; to?: string; onClick?: () => void; disabled?: boolean; danger?: boolean; testId?: string }

/** The whole row is the target: a link, a button, or plain text when nothing happens on tap. */
export function SettingsRow({ lead, icon: Icon, title, sub, value, status, to, onClick, disabled, danger, testId }: RowProps) {
  const inner = (
    <>
      {lead}
      {Icon && <span className="srow-icon"><Icon size={22} strokeWidth={1.6} aria-hidden /></span>}
      <span className="srow-text"><strong>{title}</strong>{status}{sub && <span className="muted">{sub}</span>}</span>
      {value && <span className="srow-value">{value}</span>}
      {(to || onClick) && !disabled && <ChevronRight size={20} aria-hidden className="srow-go" />}
    </>
  );
  const cls = `srow${danger ? ' srow-danger' : ''}${disabled ? ' is-disabled' : ''}`;
  if (to && !disabled) return <Link to={to} className={cls} data-testid={testId}>{inner}</Link>;
  if (onClick) return <button type="button" className={cls} disabled={disabled} onClick={onClick} data-testid={testId}>{inner}</button>;
  return <div className={cls} aria-disabled={disabled || undefined}>{inner}</div>;
}

/** Nested settings screen: back link to the menu (or `backTo`), title, width-limited body. */
export function SettingsSubpage({ title, sub, backTo = '/settings', backLabel, children }: { title: string; sub?: string; backTo?: string; backLabel?: string; children: ReactNode }) {
  const { t } = useT();
  return (
    <div className="settings-wrap">
      <Link to={backTo} className="back"><ChevronLeft size={18} aria-hidden />{backLabel ?? t('nav.settings')}</Link>
      <PageHeader title={title} sub={sub} />
      {children}
    </div>
  );
}

/** Text plus colour: never a bare dot. */
export function IntegrationStatus({ tone, children }: { tone: 'good' | 'warn' | 'off' | 'neutral'; children: ReactNode }) {
  return <span className={`istatus istatus-${tone}`}><i aria-hidden />{children}</span>;
}
