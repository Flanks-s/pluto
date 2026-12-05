// Which column L4's drag is carrying (owner L4), for other lanes (L1's column motion decides which header does not
// fade while the columns reorder around it).
import type { ConvId } from '../../store/types';

let carried: ConvId | null = null;

/**
 * The conversation whose input (bar) is being dragged: from the moment the bar is picked up until its carried copy has
 * landed (in its new place, back home, or in the Dock as a planet), including the drop's own layout change. null at
 * any other time, and while a planet (Dock, header) is dragged.
 */
export const draggedColumn = (): ConvId | null => carried;

/** DragController only. */
export function setDraggedColumn(id: ConvId | null) { carried = id; }
