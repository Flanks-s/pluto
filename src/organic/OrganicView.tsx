// Organic mode root (owner: director). Each layer belongs to one lane; lanes edit their own files, not this one.
import { ColumnsLayer } from './columns/ColumnsLayer';
import { DockBars } from './composer/DockBars';
import { DockOrbs } from './dock/DockOrbs';
import { LLButton } from './ll/LLButton';
import { NotifyLayer } from './notify/NotifyLayer';
import { DragLayer } from './drag/DragLayer';
import { SidechatLayer } from '../transcript/sidechat/SidechatLayer';
import { clearOrbDetailAfterFault, CustomizeLayer } from '../customize';
import { OverlayBoundary } from './SurfaceBoundary';
import { Drawer } from './drawer/Drawer';
import { OrbitBand } from './drawer/band/OrbitBand';
import { GravityLayer } from './drawer/gravity/GravityLayer';
import './organic.css';

export function OrganicView() {
  return (
    <div className="oc-organic">
      <ColumnsLayer /> {/* L1: columns, header islands, transcript/brief hosts */}
      <DockBars /> {/* L1: each column's composer bar in the Dock row */}
      <DockOrbs /> {/* L2: Dock planets, hover zoom, Peek, orb menu */}
      {/* S3001-05: the drawer mounts before the action button, so the button (carried into, or sitting in, the slot) draws over it. */}
      <OverlayBoundary kind="drawer"><Drawer /></OverlayBoundary> {/* S3001-05: drawer (floating / ghost / pinned) */}
      {/* S0102-D4b: the journey's layers (well → grid → wormhole → sun), over the Drawer's list, under the action button. */}
      <OverlayBoundary kind="drawer"><GravityLayer /></OverlayBoundary>
      <OverlayBoundary kind="llHover"><LLButton /></OverlayBoundary>
      <OverlayBoundary kind="drawer"><OrbitBand /></OverlayBoundary> {/* S0101-04: the r2 orbit band (editing mode), over the drawer and the button */}
      <SidechatLayer /> {/* L3: W16 sidechat pane beside the full column and its Dock bar (static v1) */}
      <OverlayBoundary kind="customize" onFault={clearOrbDetailAfterFault}><CustomizeLayer /></OverlayBoundary>
      <NotifyLayer /> {/* L4: Pulse, Tide, glow */}
      <DragLayer /> {/* L4: drag carrier, make-way, trash */}
      {/* Overlays render through portals into #oc-overlays, which App mounts above both modes. */}
    </div>
  );
}
