import { installLongPressNope } from './nope';
import { installSpaceRouting } from './space';
import { installAskHelp } from './askHelp';

export { HOVER, HOVER_DONE, hoverProgress, HoverIntent, type HoverFrame, type HoverPhase } from './hover';
export { nope, claimPress, LONG_PRESS_MS } from './nope';
export { onSpace, type SpaceHandler } from './space';
export { onAskHelp, askHelpState, ASK_HELP } from './askHelp';

/** Window-level listeners, installed once at startup (each install is idempotent and never throws). */
export function installIntent() {
  try { installLongPressNope(); } catch { /* rule 12 */ }
  try { installSpaceRouting(); } catch { /* rule 12 */ }
  try { installAskHelp(); } catch { /* rule 12 */ }
}
