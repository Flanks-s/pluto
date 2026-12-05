export type Reply<T> = { ok: true; value: T } | { ok: false; error: { message: string } };

export type ChatsAction = 'archive' | 'delete' | 'cleanup';
export interface PreviewEntry {
  id: string; label: string; updatedAt?: number; bytes?: number; dirty?: boolean; blocked?: boolean;
}
export interface Preview { token: string; writable: boolean; entries: PreviewEntry[] }
export interface Result { changed: string[]; failed: { id: string; error: string }[] }
export interface ImportJob { token: string; done: boolean; results: { kind: string; imported: number; failed: number }[] }
export interface Plugin {
  id: string; token: string; title: string; description: string; marketplace: string;
  installed: boolean; enabled: boolean; canInstall: boolean;
}
export interface PluginsSnapshot { writable: boolean; plugins: Plugin[] }
export interface PluginDetails extends Plugin { writable: boolean; skills: string[]; servers: string[]; apps: string[] }
export interface McpSnapshot {
  version: string | null; writable: boolean; servers: {
    name: string; owned: boolean; enabled: boolean; transport?: string; auth?: string;
    tools: { name: string; enabled: boolean }[];
  }[];
}
export type McpEdit =
  | { action: 'add'; name: string; transport: 'stdio' | 'http'; address: string; args: string[] }
  | { action: 'enabled'; name: string; enabled: boolean }
  | { action: 'tool'; name: string; tool: string; enabled: boolean };
export type BrowserField = 'access' | 'downloads' | 'uploads';
export type PolicyValue = 'allow' | 'deny' | null;
export interface SitePolicy { origin: string | null; owned: boolean; values: Record<BrowserField, PolicyValue>; locks: BrowserField[] }
export interface BrowserPolicy { version: string | null; writable: boolean; defaultPolicy: SitePolicy; sites: SitePolicy[] }
export type BrowserEdit = { action: 'add' | 'remove'; origin: string } |
  { action: 'set'; origin: string | null; field: BrowserField; value: PolicyValue };
export interface ComputerPolicy {
  version: string | null; writable: boolean; any: PolicyValue; locked: boolean; apps: { id: string; locked: boolean }[];
}
export type ComputerEdit = { action: 'default'; on: boolean } | { action: 'add' | 'remove'; bundle: string };
export interface AppshotState { enabled: boolean; threadId: string | null }
export interface AppshotSnapshot extends AppshotState {
  shortcut: string; error: string | null; writable: boolean; chats: { id: string; label: string }[];
}

export interface SettingsBridgeR2 {
  previewChats(input: { action: ChatsAction; weeks?: number }): Promise<Reply<Preview>>;
  applyChats(input: { token: string; ids: string[] }): Promise<Reply<Result>>;
  readStorage(): Promise<Reply<{ sizes: Record<'chats' | 'subagents' | 'archived' | 'worktrees' | 'logs', number>; writable: boolean }>>;
  readWorktrees(): Promise<Reply<{ writable: boolean; entries: PreviewEntry[] }>>;
  previewStorage(input: { action: 'clear' } | { action: 'remove'; id: string } | { action: 'keep'; count: number }): Promise<Reply<Preview>>;
  applyStorage(input: { token: string }): Promise<Reply<Result>>;
  detectImport(): Promise<Reply<Preview & { entries: (PreviewEntry & { kind: string })[] }>>;
  startImport(input: { token: string; ids: string[] }): Promise<Reply<ImportJob>>;
  importStatus(token: string): Promise<Reply<ImportJob>>;
  readPlugins(): Promise<Reply<PluginsSnapshot>>;
  searchPlugins(value: string): Promise<Reply<PluginsSnapshot>>;
  pluginDetails(token: string): Promise<Reply<PluginDetails>>;
  changePlugin(input: { token: string; action: 'install' | 'remove' | 'enabled'; enabled?: boolean }): Promise<Reply<PluginsSnapshot>>;
  readMcp(): Promise<Reply<McpSnapshot>>;
  changeMcp(input: McpEdit & { version: string }): Promise<Reply<McpSnapshot>>;
  signInMcp(name: string): Promise<Reply<void>>;
  readSkills(): Promise<Reply<{ writable: boolean; skills: { token: string; name: string; description: string; enabled: boolean }[] }>>;
  changeSkill(input: { token: string; enabled: boolean }): Promise<Reply<void>>;
  readBrowser(): Promise<Reply<BrowserPolicy>>;
  writeBrowser(input: BrowserEdit & { version: string }): Promise<Reply<BrowserPolicy>>;
  readComputer(): Promise<Reply<ComputerPolicy>>;
  writeComputer(input: ComputerEdit & { version: string }): Promise<Reply<ComputerPolicy>>;
  readAppshots(): Promise<Reply<AppshotSnapshot>>;
  changeAppshots(input: AppshotState & { previous: AppshotState }): Promise<Reply<AppshotSnapshot>>;
}
