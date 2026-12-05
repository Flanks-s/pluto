import { create } from 'zustand';
import { useMemo } from 'react';
import { oc, useOC, type OCState } from '../../store';
import type { ConvId } from '../../store/types';
import type { CoreWriteRpc } from '../../core/wire';
import { readOnlyThread } from '../../core/controls';
import { CORE_PERMISSION_LABELS, type ResolvedPermissionMode } from '../../core/permissionMode';
import { onReset } from '../../debug/api';
import { t, tr, type Msg } from '../../i18n';

/** Labels and details are English msgids, translated where they are shown (PermissionPicker). */
export const PERMISSION_MODES = {
  inherited: { label: 'Use Codex settings', detail: 'Use the permissions currently set by Codex.' },
  read: { label: 'Read Only', detail: 'Ask before editing files or using the network.' },
  auto: { label: 'Ask for approval', detail: 'Edit in the workspace. Ask for broader access.' },
  review: { label: 'Approve for me', detail: 'Let Codex review requests for broader access.' },
  full: { label: 'Full Access', detail: 'Use any file and the network without asking.' },
  custom: { label: 'Custom (config.toml)', detail: 'Apply the permissions defined in config.toml.' },
} as const satisfies Record<string, { label: Msg; detail: Msg }>;

export type PermissionMode = keyof typeof PERMISSION_MODES;
type Selection = Exclude<PermissionMode, 'custom'>;
const usePermissions = create<{ choices: Partial<Record<string, Selection>> }>()(() => ({ choices: {} }));
onReset(() => usePermissions.setState({ choices: {} }));

const keyOf = (s: OCState, id: ConvId) => `${s.coreScope ?? 'mock'}:permission:${id}`;
function saved(key: string): Selection | undefined {
  try {
    const value = localStorage.getItem(key);
    if (value === 'inherited' || value === 'read' || value === 'auto' || value === 'review' || value === 'full') return value;
  } catch { /* Local preferences are optional. */ }
}
function defaultMode(s: OCState): Selection {
  if (s.source === 'mock') return 'auto';
  if (s.core?.info?.writeMode === 'allowlist') return 'read';
  return 'inherited';
}

export function usePermissionChoice(id: ConvId): Selection {
  const key = useOC(s => keyOf(s, id));
  const fallback = useOC(s => defaultMode(s));
  const allowlist = useOC(s => s.core?.info?.writeMode === 'allowlist');
  const choice = usePermissions(s => s.choices[key]);
  const stored = useMemo(() => saved(key), [key]);
  return allowlist ? 'read' : choice ?? stored ?? fallback;
}

export function usePermissionMode(id: ConvId): ResolvedPermissionMode | undefined {
  const choice = usePermissionChoice(id);
  const inherited = useOC(s => {
    const cwd = permissionDirectory(s, id);
    const defaults = cwd && Object.hasOwn(s.coreDirectoryPermissions, cwd) ?
      s.coreDirectoryPermissions[cwd] : s.corePermissionDefault;
    return s.coreThreadPermissions[id] ?? defaults;
  });
  return choice === 'inherited' ? inherited : choice;
}

export function permissionDirectory(s: OCState, id: ConvId) {
  const chat = s.conversations[id];
  return s.newChatDraft === id && !chat?.projectKey ? s.settings.projectlessDir || undefined : chat?.coreCwd;
}

/** A policy's name as shown, in the current language (callers subscribe: useT). Core's labels (core/permissionMode.ts)
 *  are English msgids here too. */
export function permissionLabel(mode: ResolvedPermissionMode | undefined, mock: boolean, compact = false) {
  if (!mode) return undefined;
  if (!mock) return tr(CORE_PERMISSION_LABELS[mode]);
  return mode === 'customReview' ? tr(CORE_PERMISSION_LABELS[mode]) :
    mode === 'auto' && compact ? t('permission|Auto') : t(PERMISSION_MODES[mode].label);
}

export function permissionModeOf(id: ConvId): Selection {
  const s = oc();
  if (s.core?.info?.writeMode === 'allowlist') return 'read';
  const key = keyOf(s, id);
  return usePermissions.getState().choices[key] ?? saved(key) ?? defaultMode(s);
}

/** Why the policy cannot change now: an English msgid (translated by the picker at render), or undefined. */
export function permissionLock(s: OCState, id: ConvId): Msg | undefined {
  if (s.source === 'mock') return;
  if (s.core?.info?.readOnly) return 'Core is in read-only mode.';
  if (s.core?.status !== 'connected') return 'Connect to Core to change permissions.';
  if (s.conversations[id]?.archived) return 'This chat is archived.';
  if (readOnlyThread(s, id)) return 'This chat is outside the live test allowlist.';
}

export function permissionUnavailable(s: OCState, id: ConvId, mode: PermissionMode): Msg | undefined {
  return permissionLock(s, id) ??
    (mode === 'custom' ? 'Pluto cannot apply custom config.toml permissions.' :
      mode === 'inherited' && s.source === 'mock' ? 'Available for Core chats.' :
      s.core?.info?.writeMode === 'allowlist' && mode !== 'read' ? 'Live tests are limited to Read Only.' : undefined);
}

function remember(id: ConvId, mode: Selection) {
  const s = oc();
  const key = keyOf(s, id);
  usePermissions.setState(p => ({ choices: { ...p.choices, [key]: mode } }));
  if (s.source === 'live-core' && s.coreScope && s.newChatDraft !== id) {
    try { localStorage.setItem(key, mode); } catch { /* Local preferences are optional. */ }
  }
}

export function choosePermission(id: ConvId, mode: PermissionMode) {
  if (mode === 'custom' || permissionUnavailable(oc(), id, mode)) return;
  remember(id, mode);
}

export function bindPermissionMode(draft: ConvId, thread: ConvId, mode: Selection) {
  remember(thread, mode);
  usePermissions.setState(p => {
    const choices = { ...p.choices };
    delete choices[keyOf(oc(), draft)];
    return { choices };
  });
}

// Core passes these App Server settings through. Steer deliberately keeps the active turn's policy.
export function turnPermissions(mode: Selection, cwd?: string): Partial<CoreWriteRpc['turn/start']['params']> {
  if (mode === 'inherited') return {};
  const approvalsReviewer = mode === 'review' ? 'guardian_subagent' : 'user';
  if (mode === 'full') return { approvalPolicy: 'never', approvalsReviewer, sandboxPolicy: { type: 'dangerFullAccess' } };
  const sandboxPolicy: CoreWriteRpc['turn/start']['params']['sandboxPolicy'] = mode === 'read' ?
    { type: 'readOnly', networkAccess: false } :
    { type: 'workspaceWrite', writableRoots: cwd ? [cwd] : [], networkAccess: false,
      excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  return { approvalPolicy: 'on-request', approvalsReviewer, sandboxPolicy };
}

export function threadPermissions(mode: Selection): Partial<CoreWriteRpc['thread/start']['params']> {
  if (mode === 'inherited') return { inheritPermissions: true };
  return { approvalPolicy: mode === 'full' ? 'never' : 'on-request',
    approvalsReviewer: mode === 'review' ? 'guardian_subagent' : 'user',
    sandbox: mode === 'full' ? 'danger-full-access' : mode === 'read' ? 'read-only' : 'workspace-write' };
}
