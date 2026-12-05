// New Chat entry points (W13 remainder; owner L5), for both modes: Normie's sidebar button, Ctrl+N (macOS Cmd+N;
// L3's keymap in src/settings/shortcuts.ts) and LL's add-orb satellite (L2 calls startNewChat). The store's newChat()
// places the conversation (slices/newchat.ts);
// this file gives it the caret, or, in Organic Focused / Split where macOS refuses New Chat, shakes the capsule
// (DockNode.refusal keyframes) and tells a screen reader why (AutoScene.refuseNewChat).
import { oc } from '../store';
import type { ConvId } from '../store/types';
import { onReset } from '../debug/api';
import { liveReadOnly } from '../core/controls';
import { withNewChatOrbOrigin } from '../organic/flight/orbSwap';
import { t } from '../i18n';

/** Open the New Chat draft (or take the open one up again) and put the caret in its composer. Null when refused or
 *  mid-flight. The draft is no conversation until its first message (store newChat, L5-09). */
export function startNewChat(origin: Element | null = null): ConvId | null {
  // A mode flight is in the air (its click catch is up): like the board, New Chat waits for it to land.
  if (document.querySelector('.oc-flight-catch')) return null;
  const s = oc();
  if (s.editingDraft) return null;
  // Announcements are spoken once, in the language of the moment (t at call time).
  if (liveReadOnly(s)) { announce(t('New chats are unavailable in read-only mode.')); return null; }
  if (s.source === 'live-core' && (s.core?.status !== 'connected' || !s.coreIndexReady)) {
    announce(t('Wait for Core to connect before starting a chat.'));
    return null;
  }
  if (s.overlay.kind !== 'none') s.closeOverlay();
  const id = withNewChatOrbOrigin(origin, s.newChat);
  if (!id) { refuse(); return null; }
  focusComposer(id);
  return id;
}

/** The new conversation's composer: the full bar in Organic, the composer in Normie. Waits for it to mount. */
export function focusComposer(id: ConvId) {
  const esc = id.replace(/["\\]/g, '\\$&');
  let tries = 0;
  const step = () => {
    const sel = oc().mode === 'organic'
      ? `.oc-stage-organic .oc-bar-full textarea[data-composer="${esc}"]`
      : `.oc-stage-normie [data-normie-composer][data-conv="${esc}"] textarea`;
    const el = document.querySelector<HTMLTextAreaElement>(sel);
    // A bar that is still fading in can be visibility-hidden for its first frames, and focus() on it is a no-op:
    // try again until the caret is really there (about 0.7 s at most).
    if (el && el.getClientRects().length > 0) {
      el.focus({ preventScroll: true });
      if (document.activeElement === el) {
        const end = el.value.length;
        el.setSelectionRange(end, end);
        return;
      }
    }
    if (++tries < 40) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// macOS DockNode.refusal: x offsets over 0.24 s.
const SHAKE_T = [0, 0.04, 0.085, 0.13, 0.18, 0.24];
const SHAKE_X = [0, -6, 5, -3, 2, 0];

function refuse() {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) {
    // The capsule (Focused) or the Split bars, with LL when it sits in the capsule. `translate` composes with the
    // lanes' own per-frame transforms.
    const els = [...document.querySelectorAll<HTMLElement>('.oc-stage-organic [data-bar], #oc-overlays .oc-ll')];
    const frames = SHAKE_T.map((t, i) => ({ offset: t / 0.24, translate: `${SHAKE_X[i]}px 0` }));
    for (const el of els) el.animate(frames, { duration: 240, easing: 'linear' });
  }
  announce(t('Leave Focused to start a new chat.'));
}

let live: HTMLElement | null = null;
function announce(text: string) {
  if (!live || !live.isConnected) {
    live = document.createElement('div');
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'assertive');
    live.dataset.ocAnnounce = '';
    live.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;';
    document.body.appendChild(live);
  }
  live.textContent = '';
  requestAnimationFrame(() => { if (live) live.textContent = text; });
}

/** Esc in the open draft's composer, without marked text (macOS cancelNewChat): the draft closes, the columns come
 *  back as they were, and the caret goes to the full one's composer. Capture phase, so it runs before the composers'
 *  own Esc handling (which only blurs), and it does not stop it. */
function onDraftKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.isComposing) return;
  const s = oc();
  const id = s.newChatDraft;
  const t = e.target;
  if (!id || !(t instanceof HTMLTextAreaElement)) return;
  const esc = id.replace(/["\\]/g, '\\$&');
  if (!t.matches(`textarea[data-composer="${esc}"], [data-normie-composer][data-conv="${esc}"] textarea`)) return;
  closeNewChatAndFocus();
}

/** Close the open draft (Esc, or the draft column's X: macOS cancelNewChat) and give the caret back to the full one. */
export function closeNewChatAndFocus() {
  oc().closeNewChat();
  const full = oc().layout.full;
  if (full) focusComposer(full);
}

/** The debug action, Esc on a draft, and Reset. Ctrl+N itself is L3's keymap (src/settings/shortcuts.ts, command
 *  'newChat', rebindable), which calls startNewChat. Reset (M-RESET) resets the draft too: none open, no words kept
 *  (the store's reset has already dropped its data, attachments and project). Returns the cleanup (StrictMode mounts
 *  twice in dev). */
export function installNewChat(): () => void {
  window.__oc?.register('newChat', () => startNewChat());
  window.addEventListener('keydown', onDraftKey, true);
  const off = onReset(() => oc().resetNewChat());
  return () => { window.removeEventListener('keydown', onDraftKey, true); off(); };
}
