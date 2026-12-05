import type { Reply, SettingsBridgeR2 } from './coreSettingsR2';
import { t } from '../i18n';

export type ConfigKey = 'approval_policy' | 'sandbox_mode' | 'web_search' | 'model_verbosity' | 'model_reasoning_summary' |
  'model' | 'model_reasoning_effort' | 'features.memories' | 'memories.use_memories' | 'memories.generate_memories';
type ConfigValue = string | boolean | null;
interface ConfigPermissions {
  sandbox_mode: ConfigValue;
  approval_policy: ConfigValue | { granular: Record<string, boolean> };
  approvals_reviewer: string | null;
  custom_sandbox: boolean;
}
export interface ConfigSnapshot {
  version: string | null;
  values: Record<ConfigKey, ConfigValue>;
  limits: Partial<Record<ConfigKey, string[]>>;
  locks: Partial<Record<ConfigKey, string>>;
  writable: boolean;
  permissions?: ConfigPermissions;
}

export interface SettingsModel {
  id: string;
  model: string;
  name: string;
  efforts: string[];
  defaultEffort: string | null;
  isDefault: boolean;
}
export interface ArchivedChat {
  id: string;
  title: string;
  project: string | null;
  projectName: string | null;
  updatedAt: number | null;
}
export interface ArchiveSnapshot { scope: string; chats: ArchivedChat[]; writable: boolean }
export interface ArchiveChange {
  scope: string;
  ids: string[];
  action: 'unarchive' | 'delete';
}
interface ArchiveReceipt {
  scope: string;
  chats?: ArchivedChat[];
  changed: string[];
  failed: { id: string; error: string }[];
}

export interface SettingsAccount {
  type: string | null;
  email: string | null;
  plan: string | null;
}
interface AccountSnapshot { account: SettingsAccount | null; version: string | null; writable: boolean }
export interface TokenDay { date: string; tokens: number }
export interface TokenUsage {
  summary: Record<'lifetimeTokens' | 'peakDailyTokens' | 'longestRunningTurnSec' | 'longestStreakDays' | 'currentStreakDays', number | null>;
  daily: TokenDay[] | null;
}
export interface RateWindow {
  usedPercent: number | null;
  windowDurationMins: number | null;
  resetsAt: number | null;
}
interface RateBucket {
  limitId: string | null;
  limitName: string | null;
  planType?: string | null;
  primary?: RateWindow | null;
  secondary?: RateWindow | null;
}
export interface RateLimits { rateLimits?: RateBucket; rateLimitsByLimitId: Record<string, RateBucket> }

export type WebDestination = keyof typeof import('../../electron/settings-links.json');
export interface CommandRule { pattern: string[]; decision: 'allow' | 'prompt' | 'forbidden' }
interface FileSnapshot { writable: boolean; version: string }
interface AgentsInput { version: string; text: string }
interface RulesInput { version: string; rules: CommandRule[] }

interface SettingsBridge extends SettingsBridgeR2 {
  readConfig(): Promise<Reply<ConfigSnapshot>>;
  writeConfig(input: { version: string; key: ConfigKey | 'defaultAccess'; value: string | boolean }): Promise<Reply<ConfigSnapshot>>;
  readModels(): Promise<Reply<SettingsModel[]>>;
  openConfig(): Promise<Reply<void>>;
  readArchives(): Promise<Reply<ArchiveSnapshot>>;
  changeArchived(input: ArchiveChange): Promise<Reply<ArchiveReceipt>>;
  readAccount(): Promise<Reply<AccountSnapshot>>;
  signOut(version: string): Promise<Reply<AccountSnapshot>>;
  openWeb(destination: WebDestination): Promise<Reply<void>>;
  readLimits(): Promise<Reply<RateLimits>>;
  readUsage(): Promise<Reply<TokenUsage>>;
  resetMemory(version: string): Promise<Reply<void>>;
  readAgents(): Promise<Reply<FileSnapshot & AgentsInput>>;
  saveAgents(input: AgentsInput): Promise<Reply<FileSnapshot & AgentsInput>>;
  readRules(): Promise<Reply<FileSnapshot & RulesInput>>;
  saveRules(input: RulesInput): Promise<Reply<FileSnapshot & RulesInput>>;
}

export type ComposerDefaults = Pick<ConfigSnapshot['values'], 'model' | 'model_reasoning_effort'> & Partial<ConfigPermissions>;
interface SettingsUpdate {
  scope: string;
  defaults?: ComposerDefaults;
  archived?: { action: ArchiveChange['action'] | 'archive'; ids: string[] };
}
declare global {
  interface Window {
    ocCoreSettings?: SettingsBridge;
    ocCoreSettingsUpdates?: {
      playAppshotSound(): Promise<void>;
      readDefaults(cwd?: string): Promise<Reply<ComposerDefaults>>;
      readThreadPermissions(id: string): Promise<Reply<unknown>>;
      onChange(fn: (change: SettingsUpdate) => void): () => void;
    };
  }
}

/** S0201-14: the "no Core" message is shown as is by the panes (LoadStatus / ActionError), so it is made in the
 *  interface language when thrown; Core's own error messages pass through untranslated. */
export async function settingsCall<T>(call: (bridge: SettingsBridge) => Promise<Reply<T>>): Promise<T> {
  if (!window.ocCoreSettings) throw new Error(t('Connect to live Core in the desktop app to use this setting.'));
  const reply = await call(window.ocCoreSettings);
  if (!reply.ok) throw new Error(reply.error.message);
  return reply.value;
}
