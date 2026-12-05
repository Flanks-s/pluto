// Keyboard entry points for Focused and Split, and their debug actions. Owner: L1.
// macOS Normie/NormieMenus.swift: "Focus Conversation" Cmd+Shift+Return (toggles Focused / back to Auto) and
// Split uses Opt+Cmd+\; on Windows Ctrl takes Cmd's place and Alt takes Option's.
import { useEffect } from 'react';
import { oc, useOC } from '../../store';
import { fitSplit } from '../../store/slices/layout';
import { canSplit, splitCapacity } from '../layout/geometry';
import { refuseSplit } from '../composer/splitRefusal';
import { primary, secondary } from '../../shell/keys';

export function toggleFocused() {
  const s = oc();
  if (s.editingDraft) return;
  if (s.overlay.kind !== 'none') s.closeOverlay();
  const cur = s.layout.full ?? s.layout.columns[0];
  if (!cur) return;
  if (s.layout.arrangement === 'auto') s.openFocused(cur);
  else s.openAuto();
}

function chooseSplit() {
  const s = oc();
  if (s.editingDraft || s.layout.arrangement === 'split') return;
  const cur = s.layout.full ?? s.layout.columns[0];
  if (!cur) return;
  const available = s.splitAvailability(cur);
  if (available.on) s.requestSplit(cur);
  else if (available.why === 'Needs a wider window') refuseSplit(cur);
}

function foldSplitOnResize() {
  const s = oc();
  if (s.layout.arrangement !== 'split' || s.dragging) return;
  const next = fitSplit(s.layout, splitCapacity(window.innerWidth, window.innerHeight, s.layout));
  if (next !== s.layout) s.applyLayout(next);
}

export function useArrangementKeys() {
  const watch = useOC(s => s.layout.arrangement === 'split' && !s.dragging && !s.editingDraft ? s.layout : null);
  useEffect(() => {
    if (!watch) return;
    foldSplitOnResize();
    window.addEventListener('resize', foldSplitOnResize);
    return () => window.removeEventListener('resize', foldSplitOnResize);
  }, [watch]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      // Ctrl+Shift+Enter / Ctrl+Alt+\ ; on Mac ⇧⌘↩ / ⌥⌘\ (NormieMenus.swift: Focus Conversation, Split).
      if (e.key === 'Enter' && primary(e) && e.shiftKey && !e.altKey && !secondary(e)) {
        e.preventDefault();
        toggleFocused();
      } else if ((e.code === 'Backslash' || e.key === '\\') && primary(e) && e.altKey && !secondary(e)) {
        e.preventDefault();
        if (!e.repeat) chooseSplit();
      }
    };
    window.addEventListener('keydown', onKey);
    // Drivers and the debug panel: never throw (window.__oc wraps every action).
    const api = window.__oc;
    api?.register('layout.openFocused', id => oc().openFocused(String(id)));
    api?.register('layout.openSplit', (a, b) => oc().openSplit(String(a), String(b)));
    api?.register('layout.openAuto', () => oc().openAuto());
    api?.register('layout.canSplit', () => canSplit(window.innerWidth, window.innerHeight));
    api?.register('layout.focusColumn', id => oc().focusColumn(String(id)));
    api?.register('layout.swapIntoColumn', (a, b) => oc().swapIntoColumn(String(a), String(b)));
    api?.register('layout.setBrowserOpen', v => oc().setBrowserOpen(v !== false));
    // Parked planets (right of LL) come from New Chat on macOS, which this app does not have yet: this shows the rail.
    api?.register('layout.setParked', ids => {
      const s = oc();
      s.applyLayout({ ...s.layout, parked: Array.isArray(ids) ? ids.map(String) : [] });
    });
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
