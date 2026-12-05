// Typed access to the Electron shell's system requests (electron/shell-system.cjs through preload's ocSystem).
// Absent in a plain browser (dev server, step files): every call then does nothing and says so, so a driver may
// install its own `window.ocSystem` to observe what the app asked for.
export interface OcSystem {
  setPower(reason: 'running' | 'awake', on: boolean): Promise<{ running: boolean; awake: boolean }>;
  notify(input: { kind: 'done' | 'approval' | 'error'; title: string; body: string; sound: boolean; conv?: string }): Promise<boolean>;
  setBadge(count: number): Promise<number>;
  bounce(): Promise<boolean>;
  chooseFolder(): Promise<string | null>;
  openFile(file: string, app: string): Promise<string>;
  openExternal(url: string): Promise<boolean>;
  permissions(): Promise<{ supported: boolean; accessibility?: boolean; screen?: boolean }>;
  openPrivacy(which: 'accessibility' | 'screen' | 'notifications'): Promise<boolean>;
  onNotifyClick?(fn: (conv: string) => void): () => void;
}

export const system = (): OcSystem | undefined => (window as unknown as { ocSystem?: OcSystem }).ocSystem;

/** Run a request, never throwing: a refused or failed one is a console line, not a broken page. */
export function ask<T>(run: (s: OcSystem) => Promise<T>): Promise<T | undefined> {
  const s = system();
  if (!s) return Promise.resolve(undefined);
  return run(s).catch(error => { console.warn('[shell] request failed', error); return undefined; });
}
