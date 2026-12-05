import { useOC } from '../../store';
import { effortLabel } from '../../organic/composer/models';
import { Popup, Row, Section, Sym } from '../controls';
import { settingsCall, type ConfigKey } from '../coreSettings';
import { tr, useT, type Msg } from '../../i18n';
import { ActionError, Footnote, LoadStatus, LocalDevice, useResource } from './CoreControls';
import { useConfig } from './useConfig';

// English msgids; translated where drawn (configRow takes text, since model names and effort labels are not msgids).
const rows: { key: ConfigKey; label: Msg; choices: [string, Msg][] }[] = [
  { key: 'approval_policy', label: 'Approval policy', choices: [['on-request', 'When Needed'], ['never', 'Never Ask']] },
  { key: 'sandbox_mode', label: 'Sandbox', choices: [['read-only', 'Read Only'], ['workspace-write', 'Workspace Write'], ['danger-full-access', 'Full Access']] },
  { key: 'web_search', label: 'Web search', choices: [['disabled', 'Off'], ['cached', 'Cached'], ['live', 'Live']] },
  { key: 'model_verbosity', label: 'Output detail', choices: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] },
  { key: 'model_reasoning_summary', label: 'Reasoning summary',
    choices: [['auto', 'summary|Auto'], ['concise', 'Concise'], ['detailed', 'Detailed'], ['none', 'None']] },
];

const readModels = () => settingsCall(bridge => bridge.readModels());

export function ConfigurationPane() {
  const t = useT();
  const config = useConfig();
  const catalog = useResource(readModels);
  const selectedEfforts = useOC(s => s.settings.composerEfforts);
  const setSetting = useOC(s => s.setSetting);
  const snapshot = config.data;
  const models = catalog.data ?? [];
  const picked = snapshot?.values.model;
  const defaultModel = picked ? models.find(m => m.model === picked) : models.find(m => m.isDefault) ?? models[0];
  const efforts = [...new Set(models.flatMap(model => model.efforts))];
  const selected = selectedEfforts?.filter(effort => efforts.includes(effort)) ?? efforts;
  const allSelected = selected.length ? selected : efforts;

  function configRow(key: ConfigKey, label: string, choices: [string, string][]) {
    const value = snapshot?.values[key];
    const current = typeof value === 'string' ? value : '';
    const lock = snapshot?.locks[key];
    const limits = snapshot?.limits[key];
    const detail = lock != null ? tr(lock) : (limits ? t('Choices are limited by managed requirements.') :
      snapshot && !snapshot.writable ? t('Core is read-only.') : undefined);
    const implied = key === 'model' ? defaultModel?.name :
      key === 'model_reasoning_effort' && defaultModel?.defaultEffort ? tr(effortLabel(defaultModel.defaultEffort)) : undefined;
    const caption = choices.some(([id]) => id === current) ? undefined :
      current === 'granular' ? t('Granular') : current || (implied ? t('{name} (default)', { name: implied }) : t('Core default'));
    return <Row key={key} title={label} detail={detail}>
      <Popup label={label} value={current} summary={caption} disabled={!snapshot?.writable || config.busy || !!lock || !choices.length}
        options={choices.map(([id, name]) => ({ id, label: name, disabled: limits && !limits.includes(id) }))}
        onChange={next => void config.change(key, next)} />
    </Row>;
  }
  return <>
    <LocalDevice />
    <LoadStatus {...config} />
    <ActionError error={config.writeError} reload={config.retry} />
    {snapshot && <>
      <Section title="Codex" actions={<button className="ocs-btn" type="button" disabled={config.busy}
        onClick={() => void config.run(() => settingsCall(bridge => bridge.openConfig()))}>
        {t('Open config.toml')}<Sym name="square.and.arrow.up" /></button>}>
        {rows.map(row => configRow(row.key, t(row.label), row.choices.map(([id, name]) => [id, t(name)])))}
      </Section>
      <LoadStatus {...catalog} />
      <Section title={t('Models')}>
        {configRow('model', t('Default model'), models.map(m => [m.model, m.name]))}
        {configRow('model_reasoning_effort', t('Default reasoning'), (defaultModel?.efforts ?? []).map(id => [id, tr(effortLabel(id))]))}
        <Row title={t('Reasoning levels in the composer')}>
          <Popup label={t('Reasoning levels in the composer')} checked={allSelected}
            summary={t('{n} selected', { n: allSelected.length })}
            disabled={!efforts.length}
            options={efforts.map(id => ({ id, label: tr(effortLabel(id)), disabled: allSelected.length === 1 && allSelected.includes(id) }))}
            onChange={id => {
              const next = allSelected.includes(id) ? allSelected.filter(item => item !== id) : [...allSelected, id];
              setSetting('composerEfforts', next.length === efforts.length ? null : next);
            }} />
        </Row>
      </Section>
    </>}
    <Footnote>{t('Codex has no general dependency-install setting and no longer supports Untrusted Commands.')}</Footnote>
  </>;
}
