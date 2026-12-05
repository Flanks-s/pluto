// Where a link in a chat goes (S3002-09c). A file path opens in the app chosen under Settings > General > Open files
// in; a web address goes to the browser orb or the system's default browser, as Settings > Browser says (local
// addresses have their own choice). The orb exists in the mock build only, so with the live Core everything outside
// goes to the default browser.
import { oc } from '../store';
import { browser } from '../organic/dock/browser';
import { ask } from './system';

export type Target =
  | { kind: 'file'; path: string }
  | { kind: 'local' | 'web'; url: string };

const LOCAL_HOST = /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|[^.]+\.localhost)$/i;

/** What a markdown href is: an absolute file path, a local or a web address, or nothing the app opens. */
export function classify(href: string): Target | null {
  const h = href.trim();
  if (/^https?:\/\//i.test(h)) {
    try {
      const u = new URL(h);
      return { kind: LOCAL_HOST.test(u.hostname) ? 'local' : 'web', url: u.href };
    } catch { return null; }
  }
  let path = h.replace(/^file:\/\//i, '');
  path = path.replace(/(?:#L|:)\d+(?:[-:]\d+)?$/, '');
  try { path = decodeURIComponent(path); } catch { /* keep the literal path */ }
  return /^(?:\/(?!\/)|[a-z]:[\\/])/i.test(path) ? { kind: 'file', path } : null;
}

/** Open a link as the settings say. Returns where it went (for the step checks) or null when it is not openable. */
export function openHref(href: string): 'file' | 'browser-orb' | 'default-browser' | null {
  const t = classify(href);
  if (!t) return null;
  const s = oc().settings;
  if (t.kind === 'file') { void ask(sys => sys.openFile(t.path, s.openFilesIn)); return 'file'; }
  const want = t.kind === 'local' ? s.localUrlsIn : s.webLinksIn;
  if (want === 'app' && s.browserOn && oc().source === 'mock') { browser.openUrl(t.url); return 'browser-orb'; }
  void ask(sys => sys.openExternal(t.url));
  return 'default-browser';
}
