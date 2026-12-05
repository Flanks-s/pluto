// What the mock agents say and do. Ported from macOS MockReplay (A's cycle, B's lint run, D's retry) and widened so
// the transcript shows every row kind the Codex way: tables, code blocks, a failing test and its fix, a diff,
// mixed Chinese and English. All synthetic.
import type { DiffLine } from './seed';
import type { PlanetBody } from '../store/types';

export type Step =
  | { k: 'think'; text: string }
  | { k: 'command'; cmd: string; output: string; exit?: number; ms?: number }
  | { k: 'edit'; file: string; added: number; removed: number; diff: DiffLine[] }
  | { k: 'write'; text: string; cps?: number; prefill?: number }
  | { k: 'error'; title: string; text: string; stillRunning: boolean }
  // The agent sets out its plan for this round: taken only when the plan it has is done (or it has none), so a plan
  // in progress is finished first. Each finished piece of work after it (a command that passed, an edit, a written
  // answer) ticks one step off (engine.ts planStep). The titles match this round's work, so a round ends its plan.
  | { k: 'plan'; steps: string[] }
  | { k: 'finish' };

const lines = (...l: string[]) => l.join('\n');

/** A: the macOS cycle first, then three more so a long session does not repeat one paragraph. */
export const A_CYCLE: Step[][] = [
  [
    { k: 'think', text: 'The sidebar row height comes from the system list. Custom insets only fight it; removing them should be enough.' },
    { k: 'plan', steps: ['Run LayoutTests', 'Summarise what changed'] },
    { k: 'command', cmd: 'swift test --filter LayoutTests', ms: 1600, output: lines(
      'Building for debugging...',
      'Build complete! (3.18s)',
      "Test Suite 'LayoutTests' started",
      "Test Suite 'LayoutTests' passed",
      'Executed 7 tests, with 0 failures (0 unexpected) in 0.412 seconds') },
    { k: 'write', text: 'Removed the custom row insets in `SidebarView.swift`. Rows take the system height again, and the list scrolls under the profile capsule as designed.\n\n- `swift build` passes\n- `swift test --filter LayoutTests`: 7 passed' },
    { k: 'finish' },
  ],
  [
    { k: 'think', text: 'The profile capsule overlaps the last row only when the list is shorter than the window. A bottom inset on the scroll content should clear it.' },
    { k: 'plan', steps: ['Give the list a bottom inset for the capsule', 'Build the sidebar', 'Show the change'] },
    { k: 'edit', file: 'native/SidebarView.swift', added: 3, removed: 1, diff: [
      { k: ' ', t: '        }' },
      { k: '-', t: '        .overlay(alignment: .bottom) { ProfileCapsule(user: user) }' },
      { k: '+', t: '        .safeAreaInset(edge: .bottom) {' },
      { k: '+', t: '            ProfileCapsule(user: user).padding(.horizontal, 8)' },
      { k: '+', t: '        }' },
      { k: ' ', t: '    }' }] },
    { k: 'command', cmd: 'swift build', ms: 2200, output: lines(
      'Building for debugging...',
      '[11/12] Compiling OrganicShell SidebarView.swift',
      '[12/12] Linking OrganicShell',
      'Build complete! (6.42s)') },
    { k: 'write', text: 'The capsule now sits over a bottom content inset instead of over the last row:\n\n```swift\nList(selection: $selection) {\n    ForEach(conversations) { chatRow($0) }\n}\n.safeAreaInset(edge: .bottom) {\n    ProfileCapsule(user: user)\n        .padding(.horizontal, 8)\n}\n```\n\nThe list scrolls under the capsule, and the last row stops above it.' },
    { k: 'finish' },
  ],
  [
    { k: 'think', text: 'Checking the narrow window: at 560 pt the title column may truncate earlier than the rows.' },
    { k: 'plan', steps: ['Fix the stale narrow-window expectation', 'Rerun LayoutTests', 'Tabulate the row heights'] },
    { k: 'command', cmd: 'swift test --filter LayoutTests/testNarrowWindow', ms: 1400, exit: 1, output: lines(
      "Test Case '-[LayoutTests testNarrowWindow]' started",
      'LayoutTests.swift:88: error: -[LayoutTests testNarrowWindow] : XCTAssertEqual failed: ("31.0") is not equal to ("28.0") - row height at 560 pt',
      "Test Case '-[LayoutTests testNarrowWindow]' failed (0.214 seconds)",
      'Executed 1 test, with 1 failure (0 unexpected) in 0.214 seconds') },
    { k: 'think', text: 'The test still expects the old 28 pt row. The system row is 31 pt on this OS, so the expectation is what is stale, not the layout.' },
    { k: 'edit', file: 'Tests/LayoutTests.swift', added: 1, removed: 1, diff: [
      { k: ' ', t: '    func testNarrowWindow() throws {' },
      { k: '-', t: '        XCTAssertEqual(row.height, 28, "row height at 560 pt")' },
      { k: '+', t: '        XCTAssertEqual(row.height, systemRowHeight, "row height at 560 pt")' },
      { k: ' ', t: '    }' }] },
    { k: 'command', cmd: 'swift test --filter LayoutTests', ms: 1700, output: lines(
      "Test Suite 'LayoutTests' started",
      "Test Suite 'LayoutTests' passed",
      'Executed 7 tests, with 0 failures (0 unexpected) in 0.398 seconds') },
    { k: 'write', text: 'The narrow-window test was still asserting the old 28 pt row height. The system row is 31 pt here, so I updated the expectation instead of forcing the row back.\n\n| Width | Row height | Capsule clear |\n|---|---|---|\n| 560 pt | 31 pt | yes |\n| 1280 pt | 31 pt | yes |\n| 1920 pt | 31 pt | yes |' },
    { k: 'finish' },
  ],
  [
    { k: 'think', text: 'A release-note line for this, in English and Chinese, since the notes ship in both.' },
    { k: 'plan', steps: ['Add the line to the release notes', 'Give it in English and Chinese'] },
    { k: 'edit', file: 'docs/RELEASE-NOTES.md', added: 2, removed: 0, diff: [
      { k: ' ', t: '## 0.1.2' },
      { k: '+', t: '- **Sidebar density**: rows follow the system metrics; the profile capsule no longer covers the last row.' },
      { k: '+', t: '- **侧栏密度**：行高跟随系统列表的度量，个人资料胶囊不再遮住最后一行。' },
      { k: ' ', t: '' }] },
    { k: 'write', text: 'Release-note line, in both languages:\n\n- **Sidebar density**: rows follow the system metrics; the profile capsule no longer covers the last row.\n- **侧栏密度**：行高跟随系统列表的度量，个人资料胶囊不再遮住最后一行。窄窗口（560 pt）下标题保持一行。' },
    { k: 'finish' },
  ],
];

/** D: keeps working after its error (macOS MockReplay D), then a second pass. */
export const D_CYCLE: Step[][] = [
  [
    { k: 'think', text: 'The last step failed. Retrying with a smaller batch and the cached inputs.' },
    { k: 'plan', steps: ['Retry the batch with cached textures', 'Report the new timing'] },
    { k: 'command', cmd: 'render --batch scenes/*.json --no-texture-reload', ms: 2600, output: lines(
      'loading 24 scenes from scenes/ (textures cached)',
      'scene 24/24 ok',
      'Rendered 240 frames in 3m 12s (was 6m 40s).') },
    { k: 'write', text: 'Caching the textures across frames cut the batch time roughly in half: **6m 40s → 3m 12s**.' },
    { k: 'finish' },
  ],
  [
    { k: 'think', text: 'The tile pass is still single-threaded. Splitting it per tile row should use the other cores.' },
    { k: 'plan', steps: ['Render the tile rows in parallel', 'Time the batch with 8 jobs', 'Report the timing'] },
    { k: 'edit', file: 'render/tiles.py', added: 4, removed: 2, diff: [
      { k: ' ', t: 'def render_frame(scene, jobs):' },
      { k: '-', t: '    for row in tile_rows(scene):' },
      { k: '-', t: '        frame.blit(render_row(row))' },
      { k: '+', t: '    with ThreadPoolExecutor(max_workers=jobs) as pool:' },
      { k: '+', t: '        for row in pool.map(render_row, tile_rows(scene)):' },
      { k: '+', t: '            frame.blit(row)' },
      { k: '+', t: '    return frame' }] },
    { k: 'command', cmd: 'render --batch scenes/*.json --jobs 8', ms: 2400, output: lines(
      'loading 24 scenes from scenes/ (textures cached)',
      'tile pass: 8 workers',
      'Rendered 240 frames in 1m 58s.') },
    { k: 'write', text: 'Parallelising the tile pass took the batch from 3m 12s to **1m 58s** with 8 jobs:\n\n```python\nwith ThreadPoolExecutor(max_workers=jobs) as pool:\n    for row in pool.map(render_row, tile_rows(scene)):\n        frame.blit(row)\n```' },
    { k: 'finish' },
  ],
];

/** B after Run (macOS MockReplay B). */
export const B_AFTER_RUN: Step[] = [
  { k: 'command', cmd: 'Scripts/lint-copy.sh native/Approval*.strings', ms: 1500, output: 'Checked 214 strings in 9 files.\nNo issues found.' },
  { k: 'write', text: 'No issues found in the approval strings.\n\nNothing was changed; the run only read the project.' },
  { k: 'finish' },
];

const hasCJK = (s: string) => /[぀-ヿ㐀-鿿가-힯]/.test(s);

/** The reply to anything the user sends (macOS MockReplay.send), in the user's language. */
export function replyTo(text: string): Step[] {
  const flat = text.replace(/\s*\n+\s*/g, ' / ');
  const quote = flat.length > 70 ? `${flat.slice(0, 70)}…` : flat;
  if (hasCJK(text)) {
    return [
      { k: 'think', text: '先读一遍问题和前面的几轮对话，再决定改哪里。' },
      { k: 'write', text: `我会这样处理「${quote}」：\n\n1. 先看现在的代码是怎么做的（例如 \`SidebarView.swift\`）。\n2. 做能解决问题的最小改动。\n3. 跑一遍 \`swift test\`，确认结果。` },
      { k: 'finish' },
    ];
  }
  return [
    { k: 'think', text: 'Reading the question and the earlier turns.' },
    { k: 'write', text: `Here’s how I’d go about “${quote}”:\n\n1. Read what the code does today.\n2. Make the smallest change that solves it.\n3. Check the result.` },
    { k: 'finish' },
  ];
}

/**
 * A sidechat's answer (W16, Sidechat02): it reads the parent's context, may look something up, answers short.
 * With a margin quote the answer is about the quoted words; follow-ups get a short generic answer.
 */
export function sidechatReply(question: string, quote?: string): Step[] {
  const q = question.replace(/\s*\n+\s*/g, ' ');
  const word = (quote ?? q).split(/\s+/).find(w => w.length > 4)?.replace(/[^\w.-]/g, '') || 'rowHeight';
  if (hasCJK(q) || (quote && hasCJK(quote))) {
    return [
      { k: 'think', text: quote ? `看一下父对话里「${quote}」那一段的上下文。` : '先看父对话里相关的几轮。' },
      ...(quote ? [{ k: 'command', cmd: `rg -n "${word}" native/`, ms: 700, output: `native/SidebarView.swift:42:    // ${word}` } as Step] : []),
      { k: 'write', text: quote
        ? `关于「${quote}」：这是早先手调行高时留下的。现在系统列表在各个尺寸下给出的结果一样，所以这里不需要再写死。`
        : '简单说：父对话这一轮已经覆盖了这一点，侧聊里不会改它的文件。需要细节可以接着问。' },
      { k: 'finish' },
    ];
  }
  return [
    { k: 'think', text: quote ? `Looking at “${quote}” in the parent conversation.` : 'Reading the parent conversation for context.' },
    ...(quote ? [{ k: 'command', cmd: `rg -n "${word}" native/`, ms: 700, output: `native/SidebarView.swift:42:    // ${word}` } as Step] : []),
    { k: 'write', text: quote
      ? `“${quote}” is left over from an earlier pass that tuned the rows by hand. The system list gives the same result at every size now, so nothing here should hard-code it.`
      : 'Short answer: the parent run already covers this, and nothing in this sidechat changes its files. Ask a follow-up if you want the details.' },
    { k: 'finish' },
  ];
}

/** What the agent does with a steering message: takes it in after the step it is on, then carries on. */
export function steerReply(text: string): Step[] {
  const flat = text.replace(/\s*\n+\s*/g, ' / ');
  const quote = flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
  return hasCJK(text)
    ? [{ k: 'think', text: `用户在我工作时补充了「${quote}」，接下来照这个调整。` }, { k: 'write', text: `收到：「${quote}」。我会把它算进接下来的步骤里。` }]
    : [{ k: 'think', text: `The user added “${quote}” while I was working; adjusting the next steps to it.` }, { k: 'write', text: `Got it: “${quote}”. I’ll fold that into the next steps.` }];
}

export const SKIPPED_QUESTION: Step[] = [
  { k: 'think', text: 'No answer, so I will take the smaller change and keep the existing design.' },
  { k: 'write', text: 'I’ll keep it small and leave the existing design as it is. Say the word if you want the broader pass.' },
  { k: 'finish' },
];

export const DENIED: Step[] = [
  { k: 'write', text: 'Okay, I didn’t run it. Tell me what to do instead, or I can check the strings by reading them.' },
  { k: 'finish' },
];

export const APPROVAL_INJECT = {
  command: 'swift test --filter LayoutTests',
  reason: 'Demo injection · read-only checks',
  steps: [
    { k: 'command', cmd: 'swift test --filter LayoutTests', ms: 1600, output: 'Executed 7 tests, with 0 failures (0 unexpected) in 0.405 seconds' },
    { k: 'write', text: 'The demo command completed. The layout tests pass at 560 and 1920 pt.' },
  ] as Step[],
};

/** Debug "Plan Update" on a conversation whose plan is done (or that has none): a new plan, in turn. */
export const PLANS_INJECT: string[][] = [
  ['Read what the code does today', 'Make the smallest change that solves it', 'Check the result'],
  ['Reproduce the problem', 'Fix it', 'Add a test for it', 'Summarise the change'],
  ['Collect the open questions', 'Answer the ones the code can answer'],
];

export const QUESTIONS_INJECT = [
  { prompt: 'Which direction should I take?', header: 'Direction',
    options: [{ label: 'Small change', detail: 'Keep the existing design.' }, { label: 'Broader pass', detail: 'Update the surrounding code too.' }] },
  { prompt: 'Should I update the snapshot tests as well?', header: 'Tests',
    options: [{ label: 'Yes, update them' }, { label: 'No, leave them as they are' }] },
];

export const ERROR_RUNNING = {
  cmd: 'swift test --filter LayoutTests',
  output: lines(
    "Test Suite 'LayoutTests' started",
    'error: unable to attach to the test runner (Simulator service did not answer)',
    'note: retrying with a fresh runner') ,
  title: 'Command failed',
  text: 'The test runner did not start: the simulator service did not answer. Retrying with a fresh runner.',
};

export const RECOVERY: Step[] = [
  { k: 'think', text: 'The runner failed to attach. Starting a fresh one and running the same filter.' },
  { k: 'command', cmd: 'swift test --filter LayoutTests', ms: 1600, output: 'Executed 7 tests, with 0 failures (0 unexpected) in 0.420 seconds' },
  { k: 'write', text: 'The second run attached fine; all 7 layout tests pass.' },
  { k: 'finish' },
];

export const ERROR_STOPPED = {
  // The tool that failed is shown with it (command, exit code, duration, output), as Codex does (U24).
  cmd: 'swift test --filter LayoutTests',
  output: lines(
    "Test Suite 'LayoutTests' started",
    'waiting for the simulator service…',
    'error: the simulator service did not answer within 60 s'),
  exitCode: 124,
  durationMs: 60_200,
  title: 'Run stopped',
  text: 'The run stopped after a tool failure: the simulator service did not answer within 60 s.',
};

export const SUB_AGENT_TITLES = [
  'Measure row heights', 'Check profile capsule', 'Narrow window pass', 'Collect insets', 'Snapshot at 560 pt',
  'Read the sidebar list', 'Compare with system metrics', 'Scan for custom paddings',
];

/**
 * W17: each sub-agent's brief, oldest first, in the brief's playful voice (PanelsOrbital02 right track). The first
 * line is its goal; a running one has shown all but the last; the last is where it ends.
 */
export const SUB_AGENT_BRIEFS: Record<string, string[]> = {
  'Measure row heights': ['Measure every sidebar row at 1x and 2x', 'Rows sit at 32 pt, the system list says 28', 'Both are in SidebarRow', 'Row height is 28 pt everywhere now'],
  'Check profile capsule': ['Check the profile capsule clears the list', 'The capsule overlaps the last row by 4 pt', 'Clearance moves into Metrics', 'The last row stops above the capsule'],
  'Narrow window pass': ['Try the sidebar at 560 pt', 'Titles truncate one word early', 'Comparing the title width with the system list', 'No truncation anywhere at 560 pt'],
  'Collect insets': ['Find every custom inset in the sidebar', 'rowInsets turns up in SidebarView', 'One custom inset, nothing else', 'Collected: one inset, now gone'],
  'Snapshot at 560 pt': ['Record snapshots at the narrow width', 'Rendering the narrow window at 1x', 'Seven of eight recorded', 'All eight snapshots recorded'],
  'Read the sidebar list': ['Read how the sidebar builds its list', 'List with a ForEach of chat rows', 'Selection lives in the list itself', 'The list is plain; nothing custom left'],
  'Compare with system metrics': ['Compare rows with the system list metrics', 'Glyph gap is 6, the system uses 8', 'Row inset, pt: 8 to 0', 'Matches the system list now'],
  'Scan for custom paddings': ['Scan for hand-tuned paddings', 'Two paddings in ProfileCapsule', 'One is the clearance, one is stale', 'The stale padding is gone'],
};

/** The brief a sub-agent starts with: its goal and the first thing it does. */
export function briefStart(title: string): string[] {
  return (SUB_AGENT_BRIEFS[title] ?? [title, 'Starting']).slice(0, 2);
}
/** The next line a running sub-agent shows (never the last one: that one is for finishing). */
export function briefNext(title: string, shown: number): string | null {
  const all = SUB_AGENT_BRIEFS[title];
  return all && shown < all.length - 1 ? all[shown] : null;
}
/** Its whole brief once done. */
export function briefDone(title: string, lines: string[] | undefined): string[] {
  return SUB_AGENT_BRIEFS[title] ?? [...(lines ?? [title]), 'Done'];
}

/** New conversations arrive with their first message (real Core never sends an empty one; M43 placeholder is L4's). */
export const ARRIVALS: { title: string; project?: string; body: PlanetBody; color: string; text: string }[] = [
  // Bodies after A–F's, tints from OrbIdentity (OrbTint) in the same order.
  { title: 'Flaky snapshot tests', project: 'Synthetic preview workspace', body: 'uranus', color: '#6ED7DD', text: 'The snapshot tests fail about one run in five on CI. Find out why.' },
  { title: 'Font fallback for CJK', project: 'Synthetic preview workspace', body: 'pluto', color: '#E89DAA', text: '侧栏里中文和英文的基线不齐，看看是不是字体回退（font fallback）的问题。' },
  { title: 'Thumbnail cache eviction', project: 'Photo Library Tools', body: 'ceres', color: '#A7B4C2', text: 'Thumbnails disappear after a restart. Check the cache eviction rules.' },
  { title: 'Keyboard shortcuts audit', body: 'eris', color: '#C3A6F2', text: 'List every keyboard shortcut and flag the ones that clash.' },
  { title: 'Onboarding checklist copy', body: 'haumea', color: '#7FD9A8', text: 'Tighten the onboarding checklist copy; keep each line under 60 characters.' },
  { title: 'Crash on wake from sleep', body: 'moon', color: '#DB8C6B', text: 'The app crashes after the PC wakes from sleep. Can you find where?' },
];
