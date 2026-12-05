import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ResponseAnnotation } from '../core/messageText';
import type { TranscriptItem } from '../store/types';
import { useT, type Msg } from '../i18n';
import { CheckIcon, CompactIcon, ErrorIcon } from './icons';
import type { Directive } from './directiveSyntax';
import './directives.css';

export const AnnotationContext = createContext<readonly ResponseAnnotation[] | undefined>(undefined);

export function annotationsByTurn(items: readonly TranscriptItem[]): Map<string, ResponseAnnotation[]> {
  const byTurn = new Map<string, ResponseAnnotation[]>();
  for (const item of items) {
    if (item.kind !== 'user' || !Array.isArray(item.meta?.annotations)) continue;
    const older = byTurn.get(item.turnId) ?? [];
    byTurn.set(item.turnId, [...older, ...item.meta.annotations]);
  }
  return byTurn;
}

function Citation({ directive, inLink }: { directive: Directive; inLink: boolean }) {
  const annotations = useContext(AnnotationContext);
  const t = useT();
  const index = /^[1-9]\d*$/.test(directive.attrs.index ?? '') ? Number(directive.attrs.index) : 0;
  const id = directive.attrs.id || undefined;
  const annotation = id ? annotations?.findLast(ref => ref.id === id) : annotations?.[index - 1];
  const detail = [annotation?.text, annotation?.comment].filter(Boolean).join('\n\n');
  const label = index ? t('Annotation {n}', { n: index }) : t('Annotation');
  const unavailable = t('{label} · source unavailable', { label });
  const target = `oc-annotation-${(id ?? String(index)).replace(/[^a-zA-Z0-9_-]/g, '-')}-${useId()}`;
  const [point, setPoint] = useState<{ x: number; y: number; above: boolean }>();
  const visible = point != null;
  useEffect(() => {
    if (!visible) return;
    const hide = () => setPoint(undefined);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [visible]);
  function show(el: HTMLAnchorElement) {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const width = Math.min(288, window.innerWidth - 24);
    const x = Math.max(12, Math.min(window.innerWidth - width - 12, (left + right - width) / 2));
    setPoint({ x, y: top > 150 ? top - 6 : bottom + 6, above: top > 150 });
  }
  return (
    <sup className="oc-citation" data-annotation-id={id}>
      {detail && !inLink ? <>
        <a href={`#${target}`} aria-label={label} aria-describedby={point ? target : undefined}
          onPointerEnter={e => show(e.currentTarget)} onPointerLeave={e => { if (document.activeElement !== e.currentTarget) setPoint(undefined); }}
          onFocus={e => show(e.currentTarget)} onBlur={() => setPoint(undefined)}
          onKeyDown={e => { if (e.key === 'Escape') setPoint(undefined); }}
          onClick={e => { e.preventDefault(); show(e.currentTarget); }}>{index || '•'}</a>
        {point && createPortal(<span id={target} role="tooltip" className="oc-citation-tip"
          style={{ left: point.x, top: point.y, translate: point.above ? '0 -100%' : undefined }}>{detail}</span>, document.body)}
      </> : <span aria-label={detail ? label : unavailable} title={detail || unavailable}>{index || '•'}</span>}
    </sup>
  );
}

// English msgids; the chip shows them in the interface language (ToolChip). `kind` is compared as the msgid.
const resultLabels = new Map<string, Msg>([
  ['browser-complete', 'Browser task completed'],
  ['inbox-item', 'Automation result'],
  ['appshot', 'Application snapshot'],
  ['code-comment', 'Code review comment'],
  ['codex-inline-vis', 'Visualization'],
  ['codex-live-vis', 'Visualization'],
]);

export function isKnownDirective({ name }: Directive): boolean {
  return name === 'codex-annotation' || name === 'codex-file-citation' || resultLabels.has(name);
}

function ToolChip({ title, kind, detail, failed }: { title?: string; kind: Msg; detail?: string; failed?: boolean }) {
  const t = useT();
  const Icon = failed ? ErrorIcon : kind === 'Browser task completed' ? CheckIcon : CompactIcon;
  const label = t(kind);
  title ||= label;
  return <span className="oc-directive-chip" role="group" aria-label={label} title={detail || label}>
    <span className={`oc-directive-ic${failed ? ' failed' : kind === 'Browser task completed' ? ' ok' : ''}`}><Icon /></span>
    <span className="oc-directive-title">{title}</span>
  </span>;
}

export function DirectiveValue({ value, inLink = false }: { value: Directive; inLink?: boolean }): ReactNode {
  const t = useT();
  const { name, attrs, label } = value;
  if (name === 'codex-annotation') return <Citation directive={value} inLink={inLink} />;
  if (name === 'codex-file-citation') {
    const file = attrs.path?.split(/[\\/]/).filter(Boolean).at(-1);
    const range = [attrs.sheet, attrs.range].filter(Boolean).join(' · ');
    return <ToolChip kind="File reference" title={[file || t('File reference'), range].filter(Boolean).join(' · ')}
      detail={[attrs.path, range].filter(Boolean).join('\n')} />;
  }
  const kind = resultLabels.get(name);
  return kind ? <ToolChip kind={kind} title={attrs.title?.trim() || label} detail={attrs.summary}
    failed={attrs.status === 'failed' || attrs.status === 'error'} /> : null;
}

export function DirectiveDetails({ values }: { values: Directive[] }): ReactNode {
  const t = useT();
  const unknown = values.filter(value => value.name && !isKnownDirective(value));
  if (!unknown.length) return null;
  const counts = new Map<string, number>();
  for (const value of unknown) counts.set(value.name, (counts.get(value.name) ?? 0) + 1);
  return (
    <details className="oc-directive-details">
      <summary data-no-switch>{unknown.length === 1 ? t('Directive details') : t('Directive details ({n})', { n: unknown.length })}</summary>
      <ul>{Array.from(counts, ([name, count]) => <li key={name}>{name}{count > 1 && ` × ${count}`}</li>)}</ul>
    </details>
  );
}

/** The same markers and chips alongside a compact surface's existing summary. */
/** `citations: false`: a brief or Peek body leaves the numbered citation markers out (W5-18: no 1–6 chips, nothing
 *  that needs hover); results and the details disclosure stay. */
export function DirectiveExtras({ values, annotations, citations: withCitations = true }: {
  values: Directive[]; annotations?: ResponseAnnotation[]; citations?: boolean;
}) {
  if (!values.length) return null;
  const citations = withCitations ? values.filter(value => value.name === 'codex-annotation') : [];
  const results = values.filter(value => value.name !== 'codex-annotation' && isKnownDirective(value));
  return (
    <AnnotationContext.Provider value={annotations}>
      {citations.map((value, i) => <DirectiveValue key={i} value={value} />)}
      {results.length > 0 && <div className="oc-directive-results">
        {results.map((value, i) => <DirectiveValue key={i} value={value} />)}
      </div>}
      <DirectiveDetails values={values} />
    </AnnotationContext.Provider>
  );
}
