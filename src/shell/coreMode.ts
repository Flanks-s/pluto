export type CoreMode = 'mock' | 'live-core';

export const coreMode: CoreMode =
  (window as Window & { ocShell?: { coreMode?: CoreMode } }).ocShell?.coreMode ?? 'mock';
