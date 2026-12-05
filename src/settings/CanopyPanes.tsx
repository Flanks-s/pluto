import type { ReactNode } from 'react';
import { Row, Sym } from './controls';

// Canopy's sections are visible even when the WebUI has no service for the controls inside them.
export function Unavailable({ children }: { children: ReactNode }) {
  return <p className="ocs-availability"><Sym name="info.circle" /><span>{children}</span></p>;
}

export function LockedButton({ children, danger, label }: { children: ReactNode; danger?: boolean; label?: string }) {
  return <button type="button" className={`ocs-btn${danger ? ' danger' : ''}`} aria-label={label} disabled>{children}</button>;
}

/** A disabled popup showing a real value. W6-05 (S0102-08): no "Unavailable" default; a row without a value draws none. */
export function LockedPopup({ label, value }: { label: string; value: string }) {
  return (
    <button type="button" className="ocs-pop" aria-label={label} aria-haspopup="menu" disabled>
      <span>{value}</span><Sym name="chevron.up.chevron.down" className="ocs-pop-chev" />
    </button>
  );
}

export function LockedSwitch({ label }: { label: string }) {
  return <button type="button" className="ocs-switch" role="switch" aria-checked="false" aria-label={label} disabled />;
}

export function PopupRows({ rows }: { rows: { label: string; value: string }[] }) {
  return rows.map(({ label, value }) => <Row key={label} title={label}><LockedPopup label={label} value={value} /></Row>);
}

export function Empty({ icon, title, children, actions }: {
  icon: string; title: string; children?: ReactNode; actions?: ReactNode;
}) {
  return (
    <div className="ocs-empty">
      <Sym name={icon} /><b>{title}</b>{children && <p>{children}</p>}
      {actions && <div className="ocs-empty-actions">{actions}</div>}
    </div>
  );
}

export function Navigate({ children, onClick, label }: { children: ReactNode; onClick: () => void; label?: string }) {
  return <button type="button" className="ocs-btn" aria-label={label} onClick={onClick}>
    {children}<Sym name="chevron.right" />
  </button>;
}
