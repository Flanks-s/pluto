// S0401 l10n: the words docs/L10N-REMAINING-S0401.md found still in English, decided by OC Main 12-04 (terms in
// docs/L10N-TERMS-S0201-14.md, section S0401). Same rules as the other areas (src/i18n/index.ts).
export const s0401 = {
  'orbface|Planet': '星球',
  'title|New sidechat': '新侧边对话',
  // Pulse and Tide: a run under a minute ("Done in 12s", not "Done in 0m 12s").
  'Done in {s}s': '{s} 秒完成',
  'Done in {s}s · {n} file changed': '{s} 秒完成 · {n} 个文件已更改',
  'Done in {s}s · {n} files changed': '{s} 秒完成 · {n} 个文件已更改',
  // The header capsule's screen-reader description when the chat has a goal.
  'Goal: {goal}': '目标：{goal}',
  // A user row's sender when Core gives no name (transcript/rows.tsx).
  'sender|Automation': '自动化',
  'sender|Heartbeat': '心跳',
  'sender|Delegated': '委派',
  // Orb detail → Background: a row without a name, and the small line under it (core/resources.ts).
  'background|Job': '定时任务',
  'background|Run': '运行',
  'background|Notification': '通知',
  'Paused': '已暂停',
  // Core's run states (Runtime/Core/adapters/scheduler/adapter.py); an unknown state is shown as Core sent it.
  'run|Preparing chat': '正在准备对话',
  'run|Submitting': '正在提交',
  'run|Submission unknown': '提交结果未知',
  'run|Not submitted': '未提交',
  'run|Submission failed': '提交失败',
  'run|Submission unconfirmed': '提交未确认',
  'run|In progress': '运行中',
  'run|Completed': '已完成',
  'run|Failed': '失败',
  'run|Interrupted': '已中断',
  // An error from Core without a message (core/timeline.ts).
  'Core error': 'Core 错误',
  // The long index: a request with only attachments, and a stage with neither words nor a summary.
  'Attachment': '附件',
  'Stage {n}': '阶段 {n}',
  // Core's write path (core/client.ts, core/runtime.ts), shown through tr(). A sentence that ends in Core's own
  // words is matched by its lead (LEADS in src/i18n/index.ts); the tail goes through tr() again.
  'Core writes are unavailable.': 'Core 无法写入。',
  'The index request was cancelled.': '索引请求已取消。',
  'Core did not return the new thread ID.': 'Core 没有返回新对话的 ID。',
  'Core did not confirm the expected turn ID.': 'Core 没有确认预期的轮次 ID。',
  'Core disconnected. Reconnecting… {error}': 'Core 已断开连接，正在重新连接…… {error}',
  'Queue paused. {message}': '队列已暂停。{message}',
  'Rename outcome unknown. {message}': '重命名结果未知。{message}',
} satisfies Record<string, string>;
