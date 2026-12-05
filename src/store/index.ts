// Root store. Each lane owns a slice file under ./slices and registers it here with one line.
import { create } from 'zustand';
import { createDataSlice, type DataSlice } from './slices/data';
import { createLayoutSlice, type LayoutSlice } from './slices/layout';
import { createOverlaySlice, type OverlaySlice } from './slices/overlays';
import { createDragSlice, type DragSlice } from './slices/drag';
import { createNotifySlice, type NotifySlice } from './slices/notify';
import { createSettingsSlice, type SettingsSlice } from './slices/settings';
import { createNewChatSlice, type NewChatSlice } from './slices/newchat';
import { createDrawerSlice, type DrawerSlice } from './slices/drawer';
import { createPlanetSlice, type PlanetSlice } from './slices/planets';
import { createChatOpsSlice, type ChatOpsSlice } from './slices/chatOps';

import { createLiveSlice, type LiveSlice } from './slices/live';
import { guardEditing } from '../organic/drawer/editingState';

export type OCState = DataSlice & LayoutSlice & OverlaySlice & DragSlice & NotifySlice & SettingsSlice & NewChatSlice & LiveSlice & DrawerSlice & PlanetSlice & ChatOpsSlice;

export const useOC = create<OCState>()((set, get, api) => {
  api.setState = guardEditing(set, get);
  const a = [api.setState, get, api] as const;
  return {
    ...createLiveSlice(...a),
    ...createDataSlice(...a),
    ...createLayoutSlice(...a),
    ...createOverlaySlice(...a),
    ...createDragSlice(...a),
    ...createNotifySlice(...a),
    ...createSettingsSlice(...a),
    ...createNewChatSlice(...a),
    ...createDrawerSlice(...a),
    ...createPlanetSlice(...a),
    ...createChatOpsSlice(...a),
  };
});

/** Non-React access (mock engine, debug API, drivers). */
export const oc = () => useOC.getState();
