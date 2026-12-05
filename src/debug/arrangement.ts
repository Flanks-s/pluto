// Mock driver for exercising the real Drawer r2 transitions and pure edits before the gestures land.
import { oc } from '../store';
import type { PlanetBody } from '../store/types';
import { conversationBody } from '../celestial/bodies';
import { check, claim, leave, moveBody, moveTag, setAutoCols, toggleLock, unreserve } from '../organic/drawer/arrangement';
import { editableChat, savedArrangement } from '../organic/drawer/editingState';
import { register } from './api';

export function installArrangementDebug() {
  register('arrangement.state', () => {
    const s = oc();
    return {
      saved: savedArrangement(s), draft: s.editingDraft, validation: s.editingDraft && check(s.editingDraft),
      layout: s.layout, autoMembers: s.autoMembers, planets: s.planets, locks: s.planetLocks, reserved: s.planetReserved,
      mode: s.mode, pinned: s.drawerPinned, overlay: s.overlay.kind, rev: s.layoutRev,
    };
  });
  register('arrangement.enter', () => oc().enterEditing());
  register('arrangement.exit', save => typeof save === 'boolean' && oc().exitEditing(save));
  register('arrangement.edit', (op, id, target) => {
    const act = oc().editArrangement;
    if (op === 'autoCols') return typeof id === 'number' && act(d => setAutoCols(d, id));
    if (typeof id !== 'string') return false;
    if (op === 'leave') return act(d => leave(d, id));
    if (op === 'lock') return act(d => toggleLock(d, id));
    if (op === 'unreserve') return !!conversationBody(id) && act(d => unreserve(d, id as PlanetBody));
    if (typeof target !== 'number' || !Number.isInteger(target)) return false;
    if (op === 'tag') return act(d => moveTag(d, id, target));
    if (op === 'body') return !!conversationBody(id) && act(d => moveBody(d, id as PlanetBody, target));
    if (op === 'claim' && editableChat(oc(), id)) return act(d => claim(d, id, target));
    return false;
  });
}
