// The mock engine's own settings, for the debug panel. Not conversation data (that is in the main store).
import { create } from 'zustand';
import type { ConvId } from '../store/types';

export type MockEvent =
  | 'approval' | 'question' | 'errorRunning' | 'errorStopped' | 'complete'
  | 'compaction' | 'addSubAgent' | 'subAgentDone' | 'contextUp' | 'planUpdate';

/** The nine events of macOS MockInjection, in the same order and words, then Plan Update (one more step of the plan
 *  done, or a new plan when it is complete: user 11-27, M01 answer 2, the plan shows in the island when it changes). */
export const MOCK_EVENTS: { id: MockEvent; label: string }[] = [
  { id: 'approval', label: 'Approval Request' },
  { id: 'question', label: 'Question' },
  { id: 'errorRunning', label: 'Error · Still Running' },
  { id: 'errorStopped', label: 'Error · Stopped' },
  { id: 'complete', label: 'Complete' },
  { id: 'compaction', label: 'Compaction' },
  { id: 'addSubAgent', label: 'Add Sub-agent' },
  { id: 'subAgentDone', label: 'Sub-agent Done' },
  { id: 'contextUp', label: 'Context +15%' },
  { id: 'planUpdate', label: 'Plan Update' },
];

export interface MockSettings {
  /** Seconds between autoplay events; 0 = off. */
  autoplaySecs: number;
  /** The interval autoplay uses when switched back on. */
  autoplayLast: number;
  paused: boolean;
  /** Running sub-agents finish and new ones start on their own (macOS "Background sub-agent events"). */
  subAgentTicks: boolean;
  /** Debug override for the C 0.2 file covers. */
  richBrief: boolean;
  /** The debug panel's conversation picker; injections without a target go here. */
  target: ConvId | null;
  panelOpen: boolean;
  panelSide: 'right' | 'left';
  /** Last few things the engine did, newest first (for the panel). */
  log: string[];
}

export const useMock = create<MockSettings>()(() => ({
  autoplaySecs: 8,
  autoplayLast: 8,
  paused: false,
  subAgentTicks: true,
  richBrief: new URLSearchParams(location.search).get('richBrief') !== '0',
  target: null,
  panelOpen: false,
  panelSide: 'right',
  log: [],
}));

export function mockLog(line: string) {
  const t = new Date();
  const stamp = `${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
  useMock.setState(s => ({ log: [`${stamp} ${line}`, ...s.log].slice(0, 8) }));
}
