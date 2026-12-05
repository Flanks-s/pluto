import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useOC } from '../store';
import type { ConvId, TranscriptItem } from '../store/types';
import { workedDuration } from '../core/duration';
import { isRequestRecord } from '../store/requestRecords';
import { useLang, useT } from '../i18n';
import type { Work, WorkEntry } from './units';
import { groupLabel, liveText, memberLines, memberPieces, type GroupIcon, type LiveAct } from './activity';
import { MarkdownBlock } from './markdown';
import { DiffPanel, ErrorCard, NoteRow, ShellPanel } from './rows';
import { RequestRecordRow } from './RequestRecordRow';
import { Shimmer } from './Shimmer';
import { useRise } from './rise';
import { blocksOf } from './markdown';

/** Board `.worked .ch`: a 10 px chevron, stroke 1.4, turned 90° when open (.32 s, cubic-bezier(.32,.72,0,1)). */
const Chev = () => (
  <span className="oc-worked-ch" aria-hidden>
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M3.5 2l3 3-3 3" /></svg>
  </span>
);

/** Board `.group svg`: 15 px, stroke 1.4. File for reads, folder for listings, magnifier for searches; the command,
 *  pencil and plug glyphs for execution, edits and tool calls (SOL-ANSWER §3: icon of the leading category). */
const ICON_PATHS: Record<GroupIcon, ReactNode> = {
  read: <><path d="M3 2.5h7l3 3v8H3z" /><path d="M10 2.5v3h3" /></>,
  list: <path d="M2 4.5h4l1.5 1.5H14v6.5H2z" />,
  search: <><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5" /></>,
  web: <><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5" /></>,
  command: <><path d="M3.5 4.5l3 3-3 3" /><path d="M8 11.5h4.5" /></>,
  edit: <><path d="M10.5 2.8l2.7 2.7-7.2 7.2H3.3V10z" /><path d="M9 4.3l2.7 2.7" /></>,
  tool: <><path d="M9.8 2.6a3.2 3.2 0 0 0-3.9 4.1L2.6 10a1.5 1.5 0 0 0 2.1 2.1L8 8.8a3.2 3.2 0 0 0 4.1-3.9l-2 2-1.8-.4-.4-1.8z" /></>,
};
const GroupGlyph = ({ icon }: { icon: GroupIcon }) => <svg viewBox="0 0 16 16" aria-hidden>{ICON_PATHS[icon]}</svg>;

function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const el = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const f = el.current;
    if (first.current) {
      first.current = false;
      if (f && open) f.classList.add('open');
      return;
    }
    if (open && !mounted) { setMounted(true); return; }
    if (!f) return;
    if (open) {
      void f.offsetHeight; // the closed state is laid out first, so the opening transitions
      f.classList.add('open');
      return;
    }
    f.classList.remove('open');
    const done = () => setMounted(false);
    const t = window.setTimeout(done, 380);
    return () => window.clearTimeout(t);
  }, [open, mounted]);
  if (!mounted) return null;
  return <div ref={el} className="oc-fold"><div><div className="oc-fold-in">{children}</div></div></div>;
}

/** The live status line: "Working" for the first second, then "Working for 12s · Reading 3 files", once a second
 *  (native `localConversation.working` / `workingFor`, 1 Hz from the start time; SOL-ANSWER §3). The shimmer runs only
 *  while the line is mounted, i.e. while the turn runs (ARCHITECTURE rule 8). */
export const LiveStatus = memo(function LiveStatus({ conv, act = null, from }: { conv: ConvId; act?: LiveAct | null; from?: number }) {
  const t = useT();
  const lang = useLang();
  const run = useOC(s => s.conversations[conv]?.runStartedAt ?? s.conversations[conv]?.items.findLast(i => i.kind === 'user' && !i.meta?.steer)?.meta?.at as number | undefined);
  // From the work's own start when it has one (it is what "Worked for" then reports), else the run's.
  const since = from ?? run;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Tick on the second boundaries of the run, so "1s" shows one second after the start, not up to two.
    let t = 0;
    const tick = () => {
      setNow(Date.now());
      const phase = since ? (Date.now() - since) % 1000 : 0;
      t = window.setTimeout(tick, 1000 - phase + 5);
    };
    t = window.setTimeout(tick, since ? 1000 - ((Date.now() - since) % 1000) + 5 : 1000);
    return () => window.clearTimeout(t);
  }, [since]);
  const ms = since ? now - since : 0;
  const head = ms < 1000 ? t('Working') : t('Working for {time}', { time: workedDuration(ms, lang) });
  const doing = liveText(act, lang);
  const text = doing ? `${head} · ${doing}` : head;
  return <div className="oc-live" role="status" data-live-status><Shimmer text={text} /></div>;
});

function Member({ item, open, onToggle, conv }: { item: TranscriptItem; open: boolean; onToggle: (id: string) => void; conv: ConvId }) {
  const t = useT();
  const lang = useLang();
  if (isRequestRecord(item)) return <RequestRecordRow record={item} />;
  const lines = memberLines(item);
  const exit = item.meta?.exitCode;
  const failed = item.status === 'failed';
  const added = item.kind === 'edit' ? Number(item.meta?.added ?? 0) : 0;
  const removed = item.kind === 'edit' ? Number(item.meta?.removed ?? 0) : 0;
  const output = item.kind === 'note' ? String(item.meta?.toolError || item.meta?.output || '') : '';
  const expandable = item.kind === 'command' || item.kind === 'edit' || !!output;
  const body = lines.map((l, i) => (
    <span key={i} className="oc-member-line">
      {memberPieces(l, lang).map((p, j) => p.kind === 'v' ? <span key={j} className="oc-member-verb">{p.text}</span>
        : p.kind === 'c' ? <code key={j} className="oc-member-code" title={p.title}>{p.text}</code>
        : <span key={j} className="oc-member-obj" title={p.title}>{p.text}</span>)}
      {i === 0 && failed && <span className="oc-act-bad">{typeof exit === 'number' ? t('Exit {code}', { code: exit }) : t('Failed')}</span>}
      {i === 0 && added > 0 && <span className="oc-plus">{`+${added}`}</span>}
      {i === 0 && removed > 0 && <span className="oc-minus">{`−${removed}`}</span>}
    </span>
  ));
  const more = Array.isArray(item.meta?.more) ? item.meta.more as { file: string; diff?: { k: '+' | '-' | ' '; t: string }[] }[] : [];
  return (
    <div className="oc-member" data-member={item.id}>
      {expandable ? <button type="button" className="oc-member-row" aria-expanded={open} onClick={() => onToggle(item.id)}>{body}</button>
        : <div className="oc-member-row">{body}</div>}
      {open && item.kind === 'command' && <ShellPanel item={item} />}
      {open && item.kind === 'edit' && [{ file: item.text, diff: item.meta?.diff as { k: '+' | '-' | ' '; t: string }[] | undefined }, ...more]
        .map(f => (f.diff ? <DiffPanel key={f.file} file={f.file} diff={f.diff} /> : <div key={f.file} className="oc-diff-none">{f.file}</div>))}
      {open && output && <pre className="oc-shell oc-shell-body">{output}</pre>}
      {open && item.kind === 'note' && !output && <NoteRow item={item} conv={conv} />}
    </div>
  );
}

function Group({ entry, openKeys, onToggle, conv }: {
  entry: Extract<WorkEntry, { kind: 'group' }>; openKeys: ReadonlySet<string>; onToggle: (id: string) => void; conv: ConvId;
}) {
  const lang = useLang();
  const open = openKeys.has(entry.key);
  // A group with no category (only resolved approvals) shows its rows as they are.
  if (!entry.label.length) return <div className="oc-members bare">{entry.items.map(it => <Member key={it.id} item={it} open={openKeys.has(it.id)} onToggle={onToggle} conv={conv} />)}</div>;
  return (
    <div className="oc-group-wrap">
      <button type="button" className="oc-group" aria-expanded={open} data-group={entry.key} onClick={() => onToggle(entry.key)}>
        <GroupGlyph icon={entry.icon} /><span className="oc-group-label">{groupLabel(entry.label, lang)}</span>
      </button>
      {open && <div className="oc-members">{entry.items.map(it => <Member key={it.id} item={it} open={openKeys.has(it.id)} onToggle={onToggle} conv={conv} />)}</div>}
    </div>
  );
}

/** Narration inside the fold. The message Core is still writing reads its own text from the store, so the fold does
 *  not re-render per token. */
function Narration({ item, conv, streaming }: { item: TranscriptItem; conv: ConvId; streaming: boolean }) {
  const live = useOC(s => (streaming ? s.conversations[conv]?.items.findLast(x => x.id === item.id)?.text : undefined));
  const text = live ?? item.text;
  return <div className="oc-work-md">{blocksOf(item.id, text).map((b, i) => <MarkdownBlock key={i} src={b} streaming={streaming} />)}</div>;
}

function Entry({ entry, conv, openKeys, onToggle, streamingId, live, fresh }: {
  entry: WorkEntry; conv: ConvId; openKeys: ReadonlySet<string>; onToggle: (id: string) => void; streamingId?: string;
  live: boolean; fresh: boolean;
}) {
  const ref = useRise<HTMLDivElement>(fresh);
  let body: ReactNode;
  switch (entry.kind) {
    case 'md': body = <Narration item={entry.item} conv={conv} streaming={entry.item.id === streamingId} />; break;
    case 'group': body = <Group entry={entry} openKeys={openKeys} onToggle={onToggle} conv={conv} />; break;
    case 'error': body = <ErrorCard item={entry.item} command={entry.command} running={live} conv={conv} />; break;
    case 'note': body = isRequestRecord(entry.item) ? <RequestRecordRow record={entry.item} />
      : <div className="oc-work-note"><NoteRow item={entry.item} conv={conv} /></div>; break;
  }
  // Entries carry their item's id like the list's rows (data-item): drivers, anchors and checks find a narration inside.
  return <div ref={ref} className={`oc-work-entry oc-work-${entry.kind}`} data-entry={entry.key}
    data-item={entry.kind === 'group' ? undefined : entry.item.id}>{body}</div>;
}

export const WorkRow = memo(function WorkRow({ work, conv, open, openKeys, onToggle, onFold, streamingId, born }: {
  work: Work; conv: ConvId; open: boolean; openKeys: string; onToggle: (id: string) => void; onFold: () => void;
  streamingId?: string;
  /** Entry keys that were already shown when this row mounted (they do not rise). */
  born?: ReadonlySet<string>;
}) {
  const t = useT();
  const lang = useLang();
  const keys = new Set(openKeys ? openKeys.split('\n') : []);
  const seen = useRef<Set<string>>(new Set(born ?? work.entries.map(e => e.key)));
  const has = work.entries.length > 0;
  const label = work.durationMs !== undefined && work.durationMs >= 1000
    ? t('Worked for {time}', { time: workedDuration(work.durationMs, lang) }) : t('Worked');
  const entries = work.entries.map(e => {
    const fresh = !seen.current.has(e.key);
    return <Entry key={e.key} entry={e} conv={conv} openKeys={keys} onToggle={onToggle} streamingId={streamingId} live={work.live} fresh={fresh} />;
  });
  useLayoutEffect(() => { for (const e of work.entries) seen.current.add(e.key); });
  return (
    <div className="oc-work" data-work-live={work.live || undefined}>
      {work.live && !work.answered ? <LiveStatus conv={conv} act={work.act} from={work.since} />
        : has ? (
          <button type="button" className={`oc-worked${open ? ' open' : ''}`} aria-expanded={open} onClick={onFold} data-worked>
            {label}<Chev />
          </button>
        ) : <div className="oc-worked static" data-worked>{label}</div>}
      {has && <Fold open={open}>{entries}</Fold>}
    </div>
  );
});
