import type { MouseEventHandler } from 'react';
import type { ConvId, ModelChoice } from '../../store/types';
import { measureText } from '../columns/measure';
import { register } from '../../debug/api';
import { coreModelDef, effortText, levelDots, modelDef, useCoreModels, type Speed } from './models';
import { t as translate, useT, type Msg } from '../../i18n';
import type { useModelMarks } from './pickerStore';
import { Bolt, chipName, familyOf } from './marks';
import './modelChip.css';

/** The chip's level dots for this conversation's model: one per level of the model (W5-03, models.ts levelDots). */
const chipDots = (model: ModelChoice) => levelDots(modelDef(model.id ?? model.name), model.effort);
/** Dots are 4 px with 3 px gaps (modelChip.css .oc-model-dots). */
const dotsWidth = (n: number) => (n > 0 ? 4 * n + 3 * (n - 1) : 0);

// S3002-QF check (W5-03): the dots one live `model/list` entry gives at a level, read through the same parse the live
// catalog uses (no live Core needed). Effort is the level's label ("Max"), as the conversation's model holds it.
register('modelDots', (entry, effort) => {
  const def = entry && typeof entry === 'object' ? coreModelDef(entry as Record<string, unknown>) : undefined;
  return { ...levelDots(def, typeof effort === 'string' ? effort : ''), levels: def?.efforts ?? [] };
});

/** Reserve room for either chip state when fitting the Organic composer (OrbitChip.dc.html, modelChip.css). S3002-04:
 *  the Fast tail and bolt (W5-02) and the "changed this time" ring (W5-17), board 3 at the chip's 0.8 of its 1.4x. */
export function modelChipWidths(model: ModelChoice, speed: Speed, daybreak: boolean, compact: boolean,
  changed = false) {
  const { family, version } = chipName(model.name);
  const gap = compact ? 3 : 8, size = compact ? 10.5 : 12, planet = compact ? 14 : 16;
  const name = measureText(family, `500 ${size}px`) + (version ? gap + measureText(version, `400 ${size}px`) : 0);
  const body = planet + (speed === 3 ? planet : speed === 2 ? planet / 2 : 0);
  const leading = compact || speed > 1 ? 4 : 6;
  const bolt = speed > 1 ? Math.ceil(planet * 0.65) : 0;
  const fixed = 2 + leading + (daybreak ? 12 + gap : 0) + (changed ? 7 + 6 : 0) + body + 2 * gap;
  const rest = fixed + name + dotsWidth(chipDots(model).n) + (bolt ? bolt + 6 : 0) + (compact ? 4 : 10);
  const effortW = model.effort ? measureText(`· ${effortText(model.effort)}`, `400 ${size}px`) + gap : 0;
  const detail = effortW + measureText('⌄', '400 10px') + (bolt ? bolt + gap : 0);
  const hover = fixed + 2 + name + detail + (compact ? 4 : 12);
  return { rest, hover };
}

/** The chip's spoken speed, lower case in English as before ("fast"). */
const CHIP_SPEED: Record<Speed, Msg> = { 1: 'chip|standard', 2: 'chip|fast', 3: 'chip|ultrafast' };

/** The chip's accessible name: a list of its facts, each one translated whole, joined by the language's list comma
 *  (English stays "Model GPT-6 Sol, effort High, fast, Daybreak, …" as before). */
function chipLabel(model: ModelChoice, speed: Speed, daybreak: boolean, changed: boolean, pending: boolean) {
  return [
    model.name ? translate('Model {name}', { name: model.name }) : translate('Choose a model'),
    model.effort ? translate('effort {effort}', { effort: effortText(model.effort) }) : '',
    translate(CHIP_SPEED[speed]),
    daybreak ? 'Daybreak' : '',
    changed ? translate('model changed for the next message') : pending ? translate('next message override') : '',
  ].filter(Boolean).join(translate('list|, '));
}

export function ModelChip({ id, model, marks, surface, open, compact, maxWidth, onMouseDown, onClick }: {
  id: ConvId; model: ModelChoice; marks: ReturnType<typeof useModelMarks>; surface: 'organic' | 'normie';
  open: boolean; compact?: boolean; maxWidth?: number;
  onMouseDown?: MouseEventHandler<HTMLButtonElement>; onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  const t = useT();
  const { speed, daybreak, changed } = marks;
  // The old next-message cue (accent name, dot) stays for a change of level, speed or Daybreak; a changed model shows
  // the board's ring instead and keeps the name white (board 3 chip).
  const pending = marks.pending && !changed;
  const { family, version } = chipName(model.name);
  const body = familyOf(family);
  useCoreModels(s => s.models); // a live catalog that arrives later changes the levels
  const dots = chipDots(model);
  const boltH = compact ? 13 : 15;
  const cls = [surface === 'organic' ? 'oc-model' : 'nm-model', 'oc-model-chip', open && 'open', compact && 'compact',
    pending && 'pending', changed && 'changed', daybreak && 'db'].filter(Boolean).join(' ');
  const label = chipLabel(model, speed, !!daybreak, !!changed, !!pending);
  return (
    <button type="button" className={cls}
      data-model-label={id} data-family={body} data-speed={speed} style={{ maxWidth }}
      aria-haspopup="dialog" aria-expanded={open}
      aria-label={label}
      onMouseDown={onMouseDown} onClick={onClick}>
      {changed && (
        <i className="oc-model-changed" data-model-changed={id} title={t('Model changed for your next message')}
          aria-hidden />
      )}
      {daybreak && <i className="oc-model-dawn" aria-hidden />}
      <span className="oc-model-body" aria-hidden>
        {speed > 1 && <span className="oc-model-tail" />}
        <span className="oc-model-planet" />
        {pending && <span className="oc-model-pending" />}
      </span>
      {family && <span className="oc-model-family" aria-hidden>{family}</span>}
      {version && <span className="oc-model-version" aria-hidden>{version}</span>}
      <span className="oc-model-state oc-model-rest" aria-hidden>
        <span>
          <span className="oc-model-dots" data-levels={dots.n} data-level={dots.lit}>
            {Array.from({ length: dots.n }, (_, i) => <span key={i} className={i < dots.lit ? 'filled' : undefined} />)}
          </span>
          {speed > 1 && <Bolt speed={speed} className="oc-model-bolt" height={boltH} />}
        </span>
      </span>
      <span className="oc-model-state oc-model-detail" aria-hidden>
        <span>
          {model.effort && <span className="oc-model-effort">· {effortText(model.effort)}</span>}
          {speed > 1 && <Bolt speed={speed} className="oc-model-bolt" height={boltH} />}
          <span className="oc-model-chevron">⌄</span>
        </span>
      </span>
    </button>
  );
}
