// Mock model catalog for the composer's model picker. Owner: L6 (was L1).
// Names and reasoning levels from macOS Core/ModelSettings.swift `ModelCatalog.mockModels` (newest first here, the
// way the official Codex picker lists them). The same seven models, levels and Daybreak set as the Canopy prototype
// (design/canopy/Prototype.dc.html:758-772), which the picker (R20) reuses.

import { create } from 'zustand';
import { coreMode } from '../../shell/coreMode';
import { array, modelLabel, record, setModelNames, str } from '../../core/normalize';
import type { ComposerDefaults } from '../../settings/coreSettings';
import type { ModelChoice } from '../../store/types';
import { t, type Msg } from '../../i18n';

export interface ModelDef {
  name: string;
  efforts: string[];
  id?: string;
  wireModel?: string;
  wireEfforts?: Record<string, string>;
  defaultEffort?: string;
  speeds?: Speed[];
  daybreak?: boolean;
  isDefault?: boolean;
  capabilities?: Record<string, unknown>;
}

export const EFFORTS = ['Low', 'Medium', 'High', 'Extra High', 'Ultra'] as const;

export const MODELS: ModelDef[] = [
  { name: 'GPT-6.1 Sol', efforts: ['Low', 'Medium', 'High', 'Extra High', 'Ultra'] },
  { name: 'GPT-6 Astra', efforts: ['Medium', 'High', 'Extra High', 'Ultra'] },
  { name: 'GPT-6 Sol', efforts: ['Low', 'Medium', 'High', 'Extra High'] },
  { name: 'GPT-6 Luna', efforts: ['Low', 'Medium', 'High'] },
  { name: 'GPT-5.6 Sol', efforts: ['Low', 'Medium', 'High', 'Extra High'] },
  { name: 'GPT-5.6 Terra', efforts: ['Low', 'Medium', 'High', 'Extra High'] },
  { name: 'GPT-5.6 Luna', efforts: ['Low', 'Medium', 'High'] },
];

export const modelDef = (name: string) => catalogOf().find(m => m.id === name) ?? catalogOf().find(m => m.name === name);

/** The level a model starts at: the one wanted if it has it, else High, else its top level (ModelCatalog.defaultEffort). */
export function effortFor(model: ModelDef, wanted: string): string {
  if (model.efforts.includes(wanted)) return wanted;
  if (model.defaultEffort && model.efforts.includes(model.defaultEffort)) return model.defaultEffort;
  return model.efforts.includes('High') ? 'High' : (model.efforts.at(-1) ?? '');
}

/** The picker's lyric order (Canopy MODELS, "the confirmed order (5.6 Luna → 6 Astra, top to bottom)",
 *  bundle.css:1109). Lines keep this DOM order and are placed by y, so every change glides. */
export const LYRIC_ORDER: ModelDef[] = [
  'GPT-5.6 Luna', 'GPT-5.6 Terra', 'GPT-5.6 Sol', 'GPT-6 Luna', 'GPT-6 Sol', 'GPT-6.1 Sol', 'GPT-6 Astra',
].map(n => MODELS.find(m => m.name === n)!);

export function generationOf(name: string) {
  return /^GPT-(\d+)(?:\.\d+)*(?:[\s-]|$)/i.exec(name)?.[1] ?? '';
}

/** "GPT-6.1 Sol" -> version "GPT-6.1", name "Sol", major "6" (a wider gap marks a new generation). The picker's lyric
 *  line draws the version and the name as two spans (Canopy: version lighter). S0102-08 (director, real-data acceptance
 *  12-02, shot runs/261202-124500-accept-s0102-real-b1/04-model-picker.png): Core names most models with a dash
 *  ("GPT-6.2-Sol") and one with a space ("GPT-6.1 Terra"); only the spaced one split, so its row alone had the light
 *  version and sat 6 px left of the rows whose empty version span still took the 6 px flex gap. Both separators split
 *  the same way now (as the composer chip's chipName already did). */
export function splitName(name: string) {
  const m = /^(GPT-([\d.]+))[\s-]+(\S.*)$/i.exec(name);
  return m ? { ver: m[1], name: m[3], major: m[2].split('.')[0] } : { ver: '', name, major: '' };
}

/** Daybreak Blue runs on a limited set of models (Canopy DAYBREAK_MODELS, "from the Codex desktop picker"). */
export const DAYBREAK_MODELS = ['GPT-5.6 Terra', 'GPT-6 Sol', 'GPT-6 Luna'];
/** What Daybreak switches to when the current model can't run it (Canopy toggleDaybreakNow: g6sol). */
export const DAYBREAK_FALLBACK = 'GPT-6 Sol';
export const worksWithDaybreak = (name: string) => coreMode === 'live-core' ? modelDef(name)?.daybreak === true : DAYBREAK_MODELS.includes(name);

export type Speed = 1 | 2 | 3;
export const SPEED_NAMES: Record<Speed, string> = { 1: 'Standard', 2: 'Fast', 3: 'Ultrafast' };
const SPEED_TEXT: Record<Speed, Msg> = { 1: 'speed|Standard', 2: 'speed|Fast', 3: 'speed|Ultrafast' };
/** A speed as shown (SPEED_NAMES stay English: they are values and `data-bolt` ids). Callers subscribe (useT). */
export const speedText = (speed: Speed) => t(SPEED_TEXT[speed]);

const effortLabels: Record<string, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium',
  high: 'High', xhigh: 'Extra High', max: 'Max', ultra: 'Ultra' };

/** One `model/list` entry as the picker and the model chip read it (levels in Core's order, speeds from its tiers). */
export function coreModelDef(value: Record<string, unknown>): ModelDef | undefined {
  const id = str(value.id);
  if (!id) return undefined;
  const wireModel = str(value.model) ?? id;
  const wireEfforts = Object.fromEntries(array(value.supportedReasoningEfforts)
    .map(v => str(record(v).reasoningEffort) ?? str(v)).filter((v): v is string => !!v)
    .map(v => [effortLabels[v] ?? v, v]));
  const tiers = [...array(value.serviceTiers), ...array(value.additionalSpeedTiers)]
    .map(v => str(record(v).id) ?? str(v));
  const speeds: Speed[] = [1];
  if (tiers.includes('priority') || tiers.includes('fast')) speeds.push(2);
  if (tiers.includes('ultrafast')) speeds.push(3);
  const desired = str(value.defaultReasoningEffort);
  return { id, wireModel, name: str(value.displayName) || id, efforts: Object.keys(wireEfforts), wireEfforts,
    defaultEffort: desired ? effortLabels[desired] ?? desired : undefined, speeds,
    daybreak: array(record(value.availableAccessPrograms).cyber).includes('daybreakBlue'),
    isDefault: value.isDefault === true, capabilities: value };
}

export const effortLabel = (effort: string) => effortLabels[effort] ?? effort;

/** S0201-14: a level as shown. Levels stay their English labels everywhere they are values (the store's ModelChoice,
 *  `efforts`, wire maps); this is only for the screen. A level the table does not know shows as it came. */
const EFFORT_TEXT: Record<string, Msg> = { None: 'reasoning|None', Minimal: 'reasoning|Minimal', Low: 'reasoning|Low',
  Medium: 'reasoning|Medium', High: 'reasoning|High', 'Extra High': 'reasoning|Extra High', Max: 'reasoning|Max',
  Ultra: 'reasoning|Ultra' };
export const effortText = (effort: string) => (Object.hasOwn(EFFORT_TEXT, effort) ? t(EFFORT_TEXT[effort]) : effort);

export function setCoreModels(values: Record<string, unknown>[]) {
  const models = values.filter(value => value.hidden !== true).flatMap(value => coreModelDef(value) ?? []);
  useCoreModels.setState({ models });
}

export function levelDots(def: ModelDef | undefined, effort: string) {
  if (!def?.efforts.length) return { n: 0, lit: 0 };
  return { n: def.efforts.length, lit: def.efforts.indexOf(effortFor(def, effort)) + 1 };
}

export const useCoreModels = create<{ models: ModelDef[]; defaults?: ComposerDefaults }>()(() => ({ models: [] }));
// S0102-08: "Model changed from … to …" rows name models as the catalog does (core/normalize.ts modelLabel).
setModelNames(id => useCoreModels.getState().models.find(m => m.id === id || m.wireModel === id)?.name);
export const catalogOf = () => coreMode === 'live-core' ? useCoreModels.getState().models : MODELS;

export function coreModelChoice(model: unknown, effort: unknown): ModelChoice {
  const catalog = useCoreModels.getState().models;
  const m = catalog.find(v => v.id === model || v.wireModel === model) ??
    (model ? undefined : catalog.find(v => v.isDefault) ?? catalog[0]);
  const e = typeof effort === 'string' ? effortLabels[effort] ?? effort : undefined;
  // W6-05 (S0102-08): a model the catalog does not list yet is named from its slug; no model at all has no name
  // (the chip draws no text), never "Model unavailable".
  if (!m) return { name: str(model) ? modelLabel(str(model)!) : '', effort: e ?? '', wireModel: str(model), wireEffort: str(effort) };
  const selected = effortFor(m, e ?? '');
  return { id: m.id, wireModel: m.wireModel, name: m.name, effort: selected, wireEffort: m.wireEfforts?.[selected] };
}

export function newCoreModelChoice(fallback?: ModelChoice): ModelChoice {
  const defaults = useCoreModels.getState().defaults;
  if (!defaults?.model && !defaults?.model_reasoning_effort && fallback) return { ...fallback };
  return coreModelChoice(defaults?.model, defaults?.model_reasoning_effort);
}

export function composerModel(model: ModelDef, selection: string[] | null, current?: string): ModelDef {
  if (!model.wireEfforts || !selection?.length) return model;
  const efforts = model.efforts.filter(effort => effort === current || selection.includes(model.wireEfforts![effort]));
  return efforts.length ? { ...model, efforts } : model;
}
