// S0201-14: the window root, title bar, shell (src/App.tsx, src/shell/).
export const app = {
  'No Core chats': '没有 Core 对话',
  'Loading Core chats…': '正在加载 Core 对话…',
  'Connecting to Core…': '正在连接 Core…',
  // The macOS application menu (src/i18n MENU → electron/main.cjs macMenu); ChatGPT.app's native menu words
  // (electron.appMenu.*, codex.aboutDialog.title, desktop.windowCloseConfirmation.confirm).
  'menu|About {app}': '关于 {app}',
  'menu|Hide {app}': '隐藏 {app}',
  'menu|Hide Others': '隐藏其他',
  'menu|Show All': '显示全部',
  'menu|Quit {app}': '退出 {app}',
  'menu|Edit': '编辑',
  'menu|Undo': '撤销',
  'menu|Redo': '重做',
  'menu|Cut': '剪切',
  'menu|Copy': '复制',
  'menu|Paste': '粘贴',
  'menu|Select All': '全选',
  'menu|Window': '窗口',
  'menu|Minimize': '最小化',
  'menu|Close Window': '关闭窗口',
  // Strings in other sprint-10 lanes' files (docs/L10N-TERMS-S0201-14.md §4): the director wraps them at the merge.
  'Open orb detail for {title}': '打开「{title}」的对话球详情',
  'Switch to {title}': '切换到「{title}」',
  'What should we work on?': '我们要做什么？',
  'Brief body': '摘要正文',
  'brief|Smart': '智能摘要',
} satisfies Record<string, string>;
