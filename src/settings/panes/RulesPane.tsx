import { useMemo, useState } from 'react';
import { IconButton, Popup, Row, Section, Sym } from '../controls';
import { settingsCall, type CommandRule } from '../coreSettings';
import { useT, type Msg } from '../../i18n';
import { ActionError, LoadStatus, useResource, useSettingAction } from './CoreControls';

const read = () => settingsCall(bridge => bridge.readRules());
// English msgids; translated where drawn.
const choices = [
  { id: 'allow', label: 'Allow' }, { id: 'prompt', label: 'Ask' }, { id: 'forbidden', label: 'Deny' },
] satisfies { id: CommandRule['decision']; label: Msg }[];
// Thrown as the msgid; ActionError translates it when drawn.
const PREFIX_HINT = 'Enter a command prefix such as git status or ["git", "status"].' satisfies Msg;
interface RuleDraft { id: string; prefix: string; decision: CommandRule['decision'] }
const formRules = (rules: CommandRule[]) => rules.map((rule, index) => ({
  id: String(index), prefix: rule.pattern.some(token => /\s/.test(token)) || rule.pattern[0].startsWith('[')
    ? JSON.stringify(rule.pattern) : rule.pattern.join(' '), decision: rule.decision,
}));
function toRules(rows: RuleDraft[]): CommandRule[] {
  return rows.map(row => {
    const prefix = row.prefix.trim();
    let pattern;
    try { pattern = prefix.startsWith('[') ? JSON.parse(prefix) : prefix.split(/\s+/); }
    catch { throw new Error(PREFIX_HINT); }
    if (!Array.isArray(pattern) || !pattern.length || pattern.some(token => typeof token !== 'string' || !token.trim())) {
      throw new Error(PREFIX_HINT);
    }
    return { pattern, decision: row.decision };
  });
}

export function RulesPane() {
  const t = useT();
  const file = useResource(read);
  const save = useSettingAction();
  const [draft, setDraft] = useState<{ version: string; rows: RuleDraft[] }>();
  const { data } = file;
  const savedRows = useMemo(() => formRules(data?.rules ?? []), [data?.rules]);
  const rows = draft?.rows ?? savedRows;
  const edit = (next: RuleDraft[]) => data && setDraft({ version: draft?.version ?? data.version, rows: next });
  const writable = data?.writable && !save.busy && !file.loading;
  return <>
    <LoadStatus {...file} />
    <ActionError error={save.error} reload={file.retry} />
    {data && <Section title={t('Commands on this device')}
      note={t('Enter a space-separated prefix or a JSON list for arguments containing spaces. Codex loads rules/organic-webui.rules when it restarts.')}>
      {rows.length ? rows.map(row => <Row key={row.id} title={<Sym name={row.decision === 'allow' ? 'checkmark.circle' : row.decision === 'prompt' ?
        'hand.raised.fill' : 'exclamationmark.shield.fill'} />} className="ocs-rule-row">
        <input className="ocs-field ocs-rule-pattern" aria-label={t('Command pattern')} placeholder="git status"
          readOnly={!writable} value={row.prefix} onChange={event =>
            edit(rows.map(item => item.id === row.id ? { ...item, prefix: event.target.value } : item))} />
        <Popup label={t('Command rule')} value={row.decision} disabled={!writable}
          options={choices.map(choice => ({ ...choice, label: t(choice.label) }))}
          onChange={decision => edit(rows.map(item => item.id === row.id ? { ...item, decision } : item))} />
        <IconButton label={t('Remove Rule')} symbol="trash" disabled={!writable} onClick={() => edit(rows.filter(item => item.id !== row.id))} />
      </Row>) : <Row title={t('No rules yet')} detail={t('Add a rule to match a command prefix.')} />}
    </Section>}
    {data && <div className="ocs-actions">
      <button className="ocs-btn" type="button" disabled={!writable}
        onClick={() => edit([...rows, { id: crypto.randomUUID(), prefix: '', decision: 'prompt' }])}>{t('Add Rule')}</button>
      <button className="ocs-btn" type="button" disabled={!draft || save.busy} onClick={() => setDraft(undefined)}>{t('Revert')}</button>
      <button className="ocs-btn prominent" type="button" disabled={!draft || !writable}
        onClick={() => draft && void save.run(async () => {
          const input = { version: draft.version, rules: toRules(draft.rows) };
          file.setData(await settingsCall(bridge => bridge.saveRules(input)));
          setDraft(undefined);
        })}>{t('Save')}</button>
    </div>}
  </>;
}
