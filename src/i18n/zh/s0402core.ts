// S0402-07 (lane core): what Windows shows where the Mac build names the Mac or a macOS-only feature. The English is
// the msgid (src/i18n/index.ts); terms in docs/L10N-TERMS-S0201-14.md, section S0402 core. Only the words that depend
// on the system change: the Mac strings stay as they are, except the Data controls note (both systems, user 12-04).
export const s0402core = {
  'Only affects chats on this Mac. Chats in progress are skipped.': '只影响这台 Mac 上的对话，进行中的对话会跳过。',
  'Only affects chats on this PC. Chats in progress are skipped.': '只影响这台电脑上的对话，进行中的对话会跳过。',
  'Archive all chats on this PC': '归档这台电脑上的所有对话',
  'Delete all chats on this PC': '删除这台电脑上的所有对话',
  'Archive these chats on this PC?': '要归档这台电脑上的这些对话吗？',
  'Permanently delete these chats on this PC?': '要永久删除这台电脑上的这些对话吗？',
  'Crash reports: stored on this PC only': '崩溃报告：仅存储在这台电脑上',
  // Settings > Organic > Dock on Windows: what the switch does, with no comparison to the macOS Dock.
  'Planets grow under the pointer.': '指针下的星球会放大。',
  // Settings panes for features the Windows build does not have yet: one sentence instead of an error.
  'Computer Use is not available on Windows yet.': 'Windows 版暂不支持电脑操控。',
  'Appshots are not available on Windows yet.': 'Windows 版暂不支持应用快照。',
  'Browser Use is not available on Windows yet.': 'Windows 版暂不支持浏览器操控。',
} as const;
