import { record, str } from './normalize.ts';

export type ResolvedPermissionMode = 'read' | 'auto' | 'review' | 'full' | 'custom' | 'customReview';

export const CORE_PERMISSION_LABELS = {
  read: 'Ask for approval',
  auto: 'Ask for approval',
  review: 'Approve for me',
  full: 'Full access',
  custom: 'Custom',
  customReview: 'Custom · Auto-review',
} satisfies Record<ResolvedPermissionMode, string>;

function nativeGranularApproval(value: unknown) {
  const policy = record(record(value).granular);
  return policy.sandbox_approval === false && policy.rules === false && (policy.skill_approval ?? false) === false &&
    policy.request_permissions === true && policy.mcp_elicitations === true;
}

function modeOf(sandbox: unknown, approval: unknown, reviewer: unknown, custom: boolean): ResolvedPermissionMode | undefined {
  const autoReview = reviewer === 'auto_review' || reviewer === 'guardian_subagent';
  const customMode = autoReview && approval !== 'never' ? 'customReview' : 'custom';
  if (custom) return customMode;
  if (!sandbox || !approval) return;
  if (sandbox === 'danger-full-access' && approval === 'never') return 'full';
  if (sandbox === 'read-only' && approval === 'on-request') return 'read';
  if (sandbox === 'workspace-write' && approval === 'on-request') return autoReview ? 'review' : 'auto';
  if (sandbox === 'workspace-write' && !autoReview && nativeGranularApproval(approval)) return 'auto';
  return customMode;
}

export function configPermissionMode(value: unknown) {
  const config = record(value);
  return modeOf(config.sandbox_mode, config.approval_policy, config.approvals_reviewer, config.custom_sandbox === true);
}

export function threadPermissionMode(value: unknown) {
  const settings = record(value);
  const policy = record(settings.sandboxPolicy ?? settings.sandbox);
  const profile = str(record(settings.activePermissionProfile).id);
  const customWorkspace = policy.type === 'workspaceWrite' && (policy.excludeSlashTmp === true ||
    policy.excludeTmpdirEnvVar === true);
  const custom = policy.networkAccess === true || policy.type === 'externalSandbox' ||
    customWorkspace || !!(profile && !profile.startsWith(':'));
  const sandbox = policy.type === 'readOnly' ? 'read-only' : policy.type === 'workspaceWrite' ? 'workspace-write' :
    policy.type === 'dangerFullAccess' ? 'danger-full-access' : undefined;
  return modeOf(sandbox, settings.approvalPolicy, settings.approvalsReviewer, custom);
}
