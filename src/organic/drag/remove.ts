// Remove from Organic, public (L2-14), owner L4. Same as a drop into the trash: the planet flies to the trash and
// sinks, then the first-time tip (with Undo and Don't show again) or the trash opens into the Undo island.
// The conversation leaves the layout, not the app: it stays in the sidebar and Undo brings it back to its seat.
import { oc } from '../../store';
import type { ConvId } from '../../store/types';
import { dragController } from './DragLayer';
import * as plans from './plans';

/** True when it left (or is on its way to the trash); false when it cannot (the last column stays, or a drag is on). */
export function removeFromOrganic(id: ConvId): boolean {
  try {
    if (oc().editingDraft) return false;
    const ctl = dragController();
    if (ctl) return ctl.remove(id);
    // No Organic view mounted: change the layout and keep Undo's record; there is nothing to animate.
    const s = oc();
    const next = plans.removeFromOrganic(s.layout, id);
    if (!next) return false;
    s.setLastRemoved({ conv: id, before: s.layout });
    s.applyLayout(next);
    return true;
  } catch (err) {
    console.warn('[L4 removeFromOrganic] ignored error', err);
    return false;
  }
}

/** Whether Remove from Organic would do anything for `id` (for a menu row's disabled state). */
export function canRemoveFromOrganic(id: ConvId): boolean {
  try { return !oc().editingDraft && plans.canRemove(oc().layout, id); } catch { return false; }
}
