// Debug-only notice injectors (owner L4), on window.__oc.actions as 'l4.demo'. They change conversations through
// the store's own actions, exactly as L3's mock engine will, so Pulse / Tide react through the real path.
// Never throws (ARCHITECTURE rule 12: __oc.register wraps every call).
import { removeFromOrganic } from '../drag/remove';
import { oc } from '../../store';
import { organicRoom } from '../../celestial/planetStore';
import type { ConvId } from '../../store/types';

let n = 0;

export function notifyDemo(kind: string, conv: ConvId) {
  const s = oc();
  const c = s.conversations[conv];
  if (!c) return `no conversation ${conv}`;
  const id = `${conv}-demo-${++n}`;
  const turnId = `${conv}-demo-t${n}`;
  switch (kind) {
    case 'command':
      if (c.run !== 'running') s.patchConversation(conv, { run: 'running' });
      s.appendItem(conv, { id, turnId, kind: 'command', text: 'rg -n "rowInsets" native/', status: 'running' });
      break;
    case 'step': {
      const last = [...oc().conversations[conv].items].reverse().find(i => i.kind === 'command' && i.status === 'running');
      if (last) s.patchConversation(conv, { items: oc().conversations[conv].items.map(i => (i === last ? { ...i, status: 'ok' } : i)) });
      else s.appendItem(conv, { id, turnId, kind: 'edit', text: 'native/SidebarView.swift', status: 'ok', meta: { added: 1, removed: 1 } });
      break;
    }
    case 'approval':
      s.appendItem(conv, { id, turnId, kind: 'command', text: 'git push origin main', status: 'waiting' });
      s.patchConversation(conv, { run: 'waiting', pending: { ...oc().conversations[conv].pending, approval: { id: `ap-${n}`, title: 'Run this command?', command: 'git push origin main', reason: 'Pushes 3 commits to origin.' } } });
      break;
    case 'question':
      s.patchConversation(conv, {
        run: 'waiting',
        pending: { ...c.pending, question: { id: `q-${n}`, prompt: 'Mention the ditched New Chat sheet?', options: [{ label: 'Mention' }, { label: 'Leave out' }] } },
      });
      break;
    case 'question3':
      // Not exactly two options: the island offers one "Answer question" (macOS ConversationNotice 246-248; R15).
      s.patchConversation(conv, {
        run: 'waiting',
        pending: { ...c.pending, question: { id: `q-${n}`, prompt: 'Which of these should I tackle first?', options: [{ label: 'Rows' }, { label: 'Capsule' }, { label: 'Both' }] } },
      });
      break;
    case 'retry':
      s.appendItem(conv, { id, turnId, kind: 'error', text: 'SidebarView.swift:88 does not compile yet', meta: { stillRunning: true } });
      break;
    case 'stopped':
      s.appendItem(conv, { id, turnId, kind: 'error', text: 'disk quota exceeded on /srv/index', meta: { title: 'Run stopped' } });
      s.patchConversation(conv, { run: 'failed' });
      break;
    case 'done':
      if (c.run !== 'running') { s.patchConversation(conv, { run: 'running' }); }
      s.appendItem(conv, { id, turnId, kind: 'edit', text: 'native/Approvals.strings', status: 'ok', meta: { added: 2, removed: 2 } });
      s.patchConversation(conv, { run: 'done' });
      break;
    case 'spawn':
      s.patchConversation(conv, { run: 'running', subAgents: [...c.subAgents, { id: `${conv}-sa${n}`, title: `Helper ${n}`, run: 'running' }] });
      break;
    case 'tests': {
      const it = [...c.items].reverse().find(i => i.meta?.tests);
      const t = (it?.meta?.tests as { done: number; total: number } | undefined) ?? { done: 0, total: 200 };
      const next = { done: Math.min(t.total, t.done + 64), total: t.total };
      if (it) s.patchConversation(conv, { items: c.items.map(i => (i === it ? { ...i, meta: { ...i.meta, tests: next } } : i)) });
      else s.appendItem(conv, { id, turnId, kind: 'command', text: 'swift test', status: 'running', meta: { tests: next } });
      break;
    }
    case 'context':
      s.patchConversation(conv, { contextUsed: c.contextUsed < 0.8 ? 0.84 : 0.92 });
      break;
    default:
      return `unknown kind ${kind}`;
  }
  return 'ok';
}

export function installNotifyDemo(): () => void {
  const api = window.__oc;
  api?.register('l4.demo', (kind, conv) => notifyDemo(String(kind), String(conv)));
  // W5-28 (S3002-06, Q12): over Organic's cap the new one is only in the Organic Drawer's list.
  api?.register('l4.newConversation', (toColumn) => oc().newConversation({ toColumn: toColumn === true,
    outside: !organicRoom(undefined, toColumn === true) }));
  api?.register('l4.focus', (id) => { oc().focusColumn(String(id)); return oc().layout.full; });
  api?.register('l4.arrange', (a) => { oc().setArrangement(String(a) as 'auto' | 'focused' | 'split'); return oc().layout; });
  api?.register('removeFromOrganic', (id) => removeFromOrganic(String(id)));
  api?.register('l4.notifyLevel', (v) => { oc().setSetting('notifications', String(v) as 'all' | 'important' | 'off'); return oc().settings.notifications; });
  return () => {};
}
