// Settings > General > Send messages with: the one place that says whether a keydown in a composer sends.
// Return (default), ⌘/Ctrl+Return, or a recorded combo. When Return is not the send key it keeps its plain meaning
// (a new line in a text area); Shift+Return stays a new line in every mode.
import { oc } from '../store';
import { comboOf } from './shortcuts';
import { isMac } from '../shell/keys';
import { t } from '../i18n';

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

export function isSendKey(e: KeyLike): boolean {
  if (e.key !== 'Enter' && e.code !== 'NumpadEnter') {
    // A custom combo may use another key (Ctrl+S); every other mode sends on Enter only.
    const { sendKey, sendKeyCustom } = oc().settings;
    return sendKey === 'custom' && !!sendKeyCustom && comboOf(e as KeyboardEvent) === sendKeyCustom;
  }
  const { sendKey, sendKeyCustom } = oc().settings;
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  if (sendKey === 'mod') return (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;
  if (sendKey === 'custom' && sendKeyCustom) return comboOf(e as KeyboardEvent) === sendKeyCustom;
  return plain;
}

/** The composer's placeholder / aria hint for the current send key (translated: the caller subscribes to the
 *  language with useT() / useLang()). */
export function sendHint(): string {
  const { sendKey, sendKeyCustom } = oc().settings;
  const key = sendKey === 'mod' ? (isMac ? '⌘Return' : 'Ctrl+Return')
    : sendKey === 'custom' && sendKeyCustom ? sendKeyCustom : 'Return';
  return t('{key} sends', { key });
}
