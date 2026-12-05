// Settings > Keyboard Shortcuts (S3002-09c): Archive Chat, Pin Chat, Mark as Unread, Attach Files and Undo are real
// commands now (shortcuts.ts COMMANDS), so they are rebindable rows like the rest. Send Message / New Line follow
// General > Send messages with.
import { useEffect, useState } from 'react';
import { oc, useOC } from '../../store';
import { isMac, keyLabel, keys as onMac } from '../../shell/keys';
import {
  COMMANDS, FIXED, comboOf, comboProblem, comboProblemText, effectiveKey, recording, sendRows, type ComboProblem,
} from '../shortcuts';
import { IconButton, Kbd, Popup, Row, Section, Sym } from '../controls';
import { english, useT, type Msg } from '../../i18n';

/** S0201-14: the section titles (the group names are ids). */
const GROUP_TITLE: Record<'Chats' | 'Composer' | 'View' | 'App', Msg> = {
  Chats: 'Chats', Composer: 'Composer', View: 'shortcuts|View', App: 'shortcuts|App',
};

// S0201-14: command names and notes are msgids (shortcuts.ts), translated here; `name` below is the shown name.
function ShortcutRow({ id, name: msg, std, note }: { id: string; name: Msg; std: string; note?: Msg }) {
  const t = useT();
  const name = t(msg);
  const keys = useOC(st => st.settings.keys);
  const setShortcut = useOC(st => st.setShortcut);
  const [rec, setRec] = useState(false);
  const [problem, setProblem] = useState<ComboProblem | null>(null);
  const cur = effectiveKey(id, keys);
  useEffect(() => {
    if (!rec) return;
    recording.active = true;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { setRec(false); return; }
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.ctrlKey && !e.altKey) { setShortcut(id, ''); setProblem(null); setRec(false); return; }
      const combo = comboOf(e);
      if (!combo) return; // modifiers only: keep listening
      const why = comboProblem(id, combo, keys);
      if (why) setProblem(why); else { setShortcut(id, combo); setProblem(null); }
      setRec(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.(`[data-rec="${id}"]`)) setRec(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      recording.active = false;
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [rec, id, keys, setShortcut]);
  const toggle = () => { setProblem(null); setRec(r => !r); };
  return (
    <div className="ocs-row ocs-key-row">
      <div className="ocs-row-text">
        <span className="ocs-row-title">{name}</span>
        {problem ? <span className="ocs-row-detail warn">{comboProblemText(problem, t)}</span>
          : note && <span className="ocs-row-detail">{t(note)}</span>}
      </div>
      <div className="ocs-row-ctl">
        {/* Recording: the chip flashes once, then stays steady until a key arrives (no looping animation). */}
        <button type="button" data-rec={id} className="ocs-keys"
          aria-label={rec ? t('Recording a shortcut for {name}. Press keys, Esc to cancel', { name })
            : t('Change shortcut for {name}', { name })}
          onClick={toggle}>
          {rec ? <span className="ocs-kbd rec">{t('Type Shortcut…')}</span>
            : cur ? <Kbd combo={cur} /> : <span className="ocs-kbd-none">{t('Unassigned')}</span>}
        </button>
        <IconButton symbol="pencil" label={rec ? t('Cancel') : t('Change Shortcut for {name}', { name })} onClick={toggle}
          rec={id} />
        <IconButton symbol="trash" label={t('Remove Shortcut for {name}', { name })} hidden={!cur}
          onClick={() => { setShortcut(id, ''); setProblem(null); setRec(false); }} />
        <IconButton symbol="arrow.uturn.backward" hidden={cur === std}
          label={t('Restore Default for {name} ({key})', { name, key: std ? keyLabel(std) : t('Unassigned') })}
          onClick={() => { setShortcut(id, std); setProblem(null); setRec(false); }} />
      </div>
    </div>
  );
}

export function ShortcutsPane() {
  const t = useT();
  const keys = useOC(st => st.settings.keys);
  const number = useOC(st => st.settings.numberShortcuts);
  const set = useOC(st => st.setSetting);
  const changed = number !== 'off' || COMMANDS.some(c => effectiveKey(c.id, keys) !== c.key);
  const [query, setQuery] = useState('');
  const [byKey, setByKey] = useState(false);
  // Search by keystroke (Canopy's record button in the field): the next shortcut pressed becomes the query.
  useEffect(() => {
    if (!byKey) return;
    recording.active = true;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { setByKey(false); return; }
      const combo = comboOf(e);
      if (!combo) return;
      setQuery(isMac ? keyLabel(combo) : combo);
      setByKey(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => { recording.active = false; window.removeEventListener('keydown', onKey, true); };
  }, [byKey]);
  const q = query.trim().toLowerCase();
  // A name matches in English and in the interface language.
  const shown = (name: Msg, combo: string) => {
    const k = (isMac ? keyLabel(combo) : combo).toLowerCase();
    return !q || english(name).toLowerCase().includes(q) || t(name).toLowerCase().includes(q)
      || (k !== '' && (k === q || k.includes(q)));
  };
  const groups = ['Chats', 'Composer', 'View', 'App'] as const;
  const sections = groups.map(g => ({
    g,
    cmds: COMMANDS.filter(c => c.group === g && shown(c.name, effectiveKey(c.id, keys))),
    fixed: [...sendRows(), ...FIXED].filter(f => f.group === g && shown(f.name, f.key)),
  })).filter(x => x.cmds.length + x.fixed.length > 0);
  return (
    <>
      <Section plain note={t('Click a shortcut or ✎ and press the new keys. Esc cancels, Backspace removes it.')}>
        <label className={`ocs-set-search${byKey ? ' rec' : ''}`}>
          <Sym name="magnifyingglass" />
          <input type="search" placeholder={byKey ? t('Type a shortcut to find it') : t('Search shortcuts')}
            aria-label={t('Search shortcuts')} value={query} spellCheck={false} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }} />
          <button type="button" className={`ocs-ibtn${byKey ? ' on' : ''}`} aria-pressed={byKey}
            aria-label={t('Search by Keystroke')} title={t('Search by keystroke')}
            onClick={() => { setQuery(''); setByKey(v => !v); }}><Sym name="record.circle" /></button>
        </label>
      </Section>
      <Section>
        <Row title={t('Number shortcuts')}
          detail={t('Selects a visible chat by its position. Custom bindings take priority.')}>
          <Popup<'off' | 'chats'> label={t('Number shortcuts')} value={number} onChange={v => set('numberShortcuts', v)}
            options={[{ id: 'chats', label: t('{keys} for Chats', { keys: onMac('Ctrl+1–9', '⌘1–9') }) },
              { id: 'off', label: t('Off') }]} />
        </Row>
      </Section>
      {sections.map(({ g, cmds, fixed }) => (
        <Section key={g} title={t(GROUP_TITLE[g])}>
          {cmds.map(c => <ShortcutRow key={c.id} id={c.id} name={c.name} std={c.key} note={c.note} />)}
          {fixed.map(f => (
            <div key={f.id} className="ocs-row ocs-key-row">
              <div className="ocs-row-text">
                <span className="ocs-row-title">{t(f.name)}</span>
                <span className="ocs-row-detail">{t('Fixed')}</span>
              </div>
              <div className="ocs-row-ctl">
                <span className="ocs-keys"><Kbd combo={f.key} /></span>
                <span className="ocs-lock" title={t('Fixed: handled where it is used, not changeable here')}>
                  <Sym name="lock.fill" />
                </span>
                <span className="ocs-ibtn hide" aria-hidden /><span className="ocs-ibtn hide" aria-hidden />
              </div>
            </div>
          ))}
        </Section>
      ))}
      {sections.length === 0 && (
        <section className="ocs-sec">
          <div className="ocs-empty"><Sym name="keyboard" /><b>{t('No Results')}</b></div>
        </section>
      )}
      <div className="ocs-actions">
        <button type="button" className="ocs-btn" disabled={!changed} onClick={() => oc().resetShortcuts()}>
          {t('Reset All to Defaults')}
        </button>
      </div>
    </>
  );
}

