// Dist edition stand-in for src/mock/engine.ts (tools/pack/vite-dist.mjs): the mock engine does nothing. The dist
// edition is packaged, and packaged runs are live only (src/main.tsx starts the live Core). Same exports.
import type { ConvId } from '../store/types';
import type { MockEvent } from './engineStore';

export function inject(_event: MockEvent, _id?: ConvId | null, _quiet = false): boolean {
  return false;
}

export function arrive(): ConvId | undefined {
  return undefined;
}

export function loadLong(): boolean {
  return false;
}

export function resetMock() {}

export function setAutoplay(_secs: number) {}

export function setPaused(_paused: boolean) {}

export function startMockEngine(): { stop: () => void } {
  return { stop() {} };
}
