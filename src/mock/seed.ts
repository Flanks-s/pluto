// Mock seed: the six window conversations A–F, ported from macOS
// organic-shell-v2/Sources/OrganicShell/Core/MockSeed.swift (identities from Orb/OrbIdentity.swift;
// Earth is reserved for the browser orb, so C takes Neptune as on macOS after C51).
// Every call returns fresh objects, so Reset really resets (M-RESET).
// L3 11-27: added what the transcript shows in the Codex way (timestamps, "Worked for" notes, date separators,
// command output / exit code / duration, diffs from MockSeed.diff). Conversations, states and layout unchanged.
import type { Conversation, OrganicLayout, PlanStep, TranscriptItem } from '../store/types';
import { SUB_AGENT_BRIEFS } from './scripts';

const plan = (id: string, steps: string[], done: number): PlanStep[] =>
  steps.map((title, i) => ({ id: `${id}-p${i}`, title, done: i < done }));

const it = (id: string, turnId: string, kind: TranscriptItem['kind'], text: string,
  status?: string, meta?: Record<string, unknown>): TranscriptItem => ({ id, turnId, kind, text, status, meta });

const model = { name: 'GPT-6.1 Sol', effort: 'High' };

function conv(c: Partial<Conversation> & Pick<Conversation, 'id' | 'title' | 'body' | 'color' | 'contextUsed' | 'items'>): Conversation {
  return { run: 'idle', subAgents: [], model: { ...model }, draft: '', queued: [], unread: 0, updatedMinutesAgo: 0, ...c };
}

export type DiffLine = { k: '+' | '-' | ' '; t: string };

/** MockSeed.diff (macOS): a small believable diff for an edit row. */
export function seedDiff(path: string, added: number, removed: number): DiffLine[] {
  const name = (path.split('/').pop() ?? path).replace(/\.swift$/, '');
  const gone = ['        .listRowInsets(EdgeInsets(top: 2, leading: 8, bottom: 2, trailing: 8))',
    '        .frame(height: 30)', '        .padding(.vertical, 3)', '            .font(.system(size: 12))'];
  const fresh = ['        // Row height and insets come from the system sidebar list.',
    '        .help("\\(title)\\nUpdated \\(updated)")', '        .lineLimit(1).truncationMode(.tail)',
    '        .accessibilityElement(children: .combine)', '            .foregroundStyle(.secondary)',
    '        .contentShape(Rectangle())', '        .tag(conversation.id)', '        .font(.body)',
    '        .listRowSeparator(.hidden)'];
  return [
    { k: ' ', t: `struct ${name}: View {` }, { k: ' ', t: '    var body: some View {' },
    ...Array.from({ length: removed }, (_, i) => ({ k: '-' as const, t: gone[i % gone.length] })),
    ...Array.from({ length: added }, (_, i) => ({ k: '+' as const, t: fresh[i % fresh.length] })),
    { k: ' ', t: '    }' },
  ];
}

export function seedConversations(): Record<string, Conversation> {
  const now = Date.now();
  const ago = (min: number) => now - min * 60_000;
  const list: Conversation[] = [
    conv({
      id: 'A', title: 'Sidebar density pass', project: 'Synthetic preview workspace', body: 'mercury', color: '#BDB7B0',
      contextUsed: 0.46, run: 'running', updatedMinutesAgo: 0,
      items: [
        it('A-1', 'A-t1', 'user', 'Tighten the sidebar rows to the system metrics and check the profile capsule still clears the list.', undefined, { at: now - 41_000 }),
        it('A-2', 'A-t1', 'thought', 'The sidebar row height comes from the system list. Custom insets only fight it.', 'ok', { seconds: 14 }),
        it('A-3', 'A-t1', 'command', 'rg -n "rowInsets" native/', 'ok', { output: 'native/SidebarView.swift:42:    .listRowInsets(EdgeInsets(top: 2, leading: 8, bottom: 2, trailing: 8))', exitCode: 0, durationMs: 180 }),
        it('A-3b', 'A-t1', 'edit', 'native/SidebarView.swift', 'ok', { added: 1, removed: 1, diff: [
          { k: ' ', t: '        chatRow(conversation)' },
          { k: '-', t: '            .listRowInsets(EdgeInsets(top: 2, leading: 8, bottom: 2, trailing: 8))' },
          { k: '+', t: '            // Row height and insets come from the system sidebar list.' },
          { k: ' ', t: '    }' }] }),
        it('A-3c', 'A-t1', 'note', 'Worked for 14s', undefined, { variant: 'worked' }),
        it('A-4', 'A-t1', 'assistant', 'Found one custom inset in `SidebarView.swift` and removed it. Checking the narrow window next.\n\n[Removed the custom list inset](./native/SidebarView.swift#L42)'),
      ],
      plan: plan('A', ['Find the custom row insets', 'Remove them and use the system metrics',
        'Check the profile capsule still clears the list', 'Run LayoutTests at 560 and 1920 pt', 'Summarise what changed'], 1),
      subAgents: [
        // W17: briefs and start times for Customize's right track (scripts.ts SUB_AGENT_BRIEFS).
        { id: 'A-s1', title: 'Measure row heights', run: 'running', lines: SUB_AGENT_BRIEFS['Measure row heights'].slice(0, 3), startedAt: Date.now() - 189_000 },
        { id: 'A-s2', title: 'Check profile capsule', run: 'running', lines: SUB_AGENT_BRIEFS['Check profile capsule'].slice(0, 2), startedAt: Date.now() - 106_000 },
        { id: 'A-s3', title: 'Narrow window pass', run: 'running', lines: SUB_AGENT_BRIEFS['Narrow window pass'].slice(0, 2), startedAt: Date.now() - 64_000 },
        { id: 'A-s4', title: 'Collect insets', run: 'done', lines: SUB_AGENT_BRIEFS['Collect insets'], startedAt: Date.now() - 412_000 },
      ],
    }),
    conv({
      id: 'B', title: 'Approval copy review', project: 'Synthetic preview workspace', body: 'venus', color: '#F0B98A',
      contextUsed: 0.22, run: 'waiting', updatedMinutesAgo: 5,
      items: [
        it('B-1', 'B-t1', 'user', 'Run the copy linter over the approval strings.', undefined, { at: ago(5.2) }),
        it('B-2', 'B-t1', 'thought', 'The linter lives in Scripts/. Running it reads every .strings file but writes nothing.', 'ok', { seconds: 6 }),
        it('B-2b', 'B-t1', 'assistant', 'The copy linter is ready to run.\n\n[Found the read-only copy linter](./Scripts/lint-copy.sh#L18)'),
        it('B-3', 'B-t1', 'command', 'Scripts/lint-copy.sh native/Approval*.strings', 'waiting'),
      ],
      pending: {
        approval: { id: 'B-ap1', title: 'Run this command?', command: 'Scripts/lint-copy.sh native/Approval*.strings',
          reason: 'Runs in Synthetic preview workspace on This Mac.' },
      },
      plan: plan('B', ['Run the copy linter over the approval strings', 'Fix what it flags', 'Recheck the sheet copy'], 0),
    }),
    conv({
      id: 'C', title: 'Release notes outline', body: 'neptune', color: '#5DB4F0',
      contextUsed: 0.31, run: 'waiting', updatedMinutesAgo: 25,
      items: [
        it('C-1', 'C-t1', 'user', 'Outline the release notes for 0.1.2.', undefined, { at: ago(26) }),
        it('C-1b', 'C-t1', 'thought', 'Four user-visible changes since 0.1.1; group them by where people meet them.', 'ok', { seconds: 9 }),
        it('C-1c', 'C-t1', 'command', 'git log --oneline v0.1.1..HEAD', 'ok', { exitCode: 0, durationMs: 90, output: [
          'e41c2d9 Sidebar: Pinned, Projects and Recents across devices',
          '9b07a13 Model control: one popover for model, reasoning and speed',
          '5f2e8c1 New Chat starts in the composer',
          'c3d91a0 Context row shows where the next message runs',
          '1a6f4be Fix: bubble padding on narrow windows',
          '77d0c52 Tests: sidebar snapshot at 560 pt',
          '2be9f31 Docs: release checklist',
          '0c4e7d8 Build: bump toolchain',
          'f81a2c6 Copy: approval sheet wording'].join('\n') }),
        it('C-1d', 'C-t1', 'note', 'Worked for 12s', undefined, { variant: 'worked' }),
        it('C-2', 'C-t1', 'assistant', 'Here’s an outline for **0.1.2**:\n\n- **Sidebar**: Pinned, Projects and Recents, across devices\n- **Model control**: one place for model, reasoning and speed\n- **New Chat**: starts right in the composer\n- **Context row**: shows where the next message runs\n\n[Outlined the release notes](./docs/RELEASE-NOTES.md#L12) · [Cross-checked the release checklist](./docs/RELEASE-CHECKLIST.md#L31)'),
      ],
      pending: {
        question: {
          id: 'C-q1', prompt: 'Should the release notes mention the removed New Chat sheet, or stay with new features only?',
          header: 'Release notes',
          options: [{ label: 'Mention it', detail: 'One line under New Chat' }, { label: 'New features only' }],
        },
      },
      plan: plan('C', ['Collect merged changes since 0.1.1', 'Group them by area', 'Write the outline'], 2),
    }),
    conv({
      id: 'D', title: 'Speed up batch render', project: 'Render Scripts', body: 'mars', color: '#F2734D',
      contextUsed: 0.63, run: 'running', updatedMinutesAgo: 2,
      items: [
        it('D-1', 'D-t1', 'user', 'Why is the batch render slow on the PC? Fix it if you can.', undefined, { at: ago(2.4) }),
        it('D-1b', 'D-t1', 'assistant', 'Texture uploads are worth measuring first.\n\n[Traced the texture upload path](./render/TextureCache.swift#L142)'),
        it('D-2', 'D-t1', 'command', 'render --batch scenes/*.json --profile', 'failed', { exitCode: 1, durationMs: 2380, output: [
          'loading 24 scenes from scenes/',
          'profile: texture upload 61%, tile pass 27%, encode 12%',
          'scene 01/24 ok (16.8 s)',
          'scene 02/24: reloading textures',
          'error: texture cache is locked by another process (pid 4412)',
          'render: aborting batch after 2 of 24 scenes'].join('\n') }),
        it('D-3', 'D-t1', 'error', 'Command failed with exit code 1: texture cache is locked by another process.', undefined, { title: 'Command failed', stillRunning: true }),
      ],
      plan: plan('D', ['Profile the batch render', 'Cache the glyph atlas', 'Parallelise the tile pass', 'Compare timings'], 2),
    }),
    conv({
      id: 'E', title: 'Rebuild search index', project: 'Archive Indexer', body: 'jupiter', color: '#E2A86E',
      contextUsed: 0.88, run: 'failed', updatedMinutesAgo: 40,
      items: [
        it('E-1', 'E-t1', 'user', 'Rebuild the search index after the schema change.', undefined, { at: ago(43) }),
        it('E-1b', 'E-t1', 'assistant', 'Schema v4 adds three fields and renames one.\n\n[Checked the schema migration](./indexer/schema/v4.json#L24)'),
        it('E-2', 'E-t1', 'command', 'indexer rebuild --schema v4', 'failed', { exitCode: 28, durationMs: 151_000, output: [
          'schema v4: 3 new fields, 1 renamed',
          'reading 1,204,318 documents',
          'segments_17 written (412 MB)',
          'segments_18 written (409 MB)',
          'write /srv/index/segments_19: disk quota exceeded',
          'indexer: rolled back segments_19; index left at schema v3'].join('\n') }),
        it('E-3', 'E-t1', 'error', 'The run stopped: disk quota exceeded on /srv/index.', undefined, { title: 'Run stopped' }),
      ],
      plan: plan('E', ['Rebuild the search index', 'Skip undated documents', 'List the skipped ones'], 1),
    }),
    conv({
      id: 'F', title: 'Synthetic UI layout specimen', project: 'Synthetic preview workspace', body: 'saturn', color: '#E8C45A',
      contextUsed: 0.12, run: 'done', updatedMinutesAgo: 90,
      items: [
        it('F-0', 'F-t1', 'note', 'Yesterday', undefined, { variant: 'date' }),
        it('F-1', 'F-t1', 'user', 'The layout specimen wraps the toolbar title at 560 pt. Can you make it hold?', undefined, { at: ago(1500) }),
        it('F-2', 'F-t1', 'thought', 'The title wraps only below 600 pt, so the column math is where to look, not the toolbar.', 'ok', { seconds: 11 }),
        it('F-3', 'F-t1', 'command', 'rg -n "readingWidth" native/', 'ok', { output: 'native/Specimen/ColumnMath.swift:18:    let readingWidth = window.width - 2 * gutter', exitCode: 0, durationMs: 140 }),
        it('F-4', 'F-t1', 'edit', 'native/Specimen/ColumnMath.swift', 'ok', { added: 6, removed: 2, diff: seedDiff('native/Specimen/ColumnMath.swift', 6, 2),
          more: [{ file: 'native/Specimen/ColumnMathTests.swift', added: 14, removed: 0, diff: seedDiff('native/Specimen/ColumnMathTests.swift', 14, 0) }] }),
        it('F-5', 'F-t1', 'command', 'swift test --filter ColumnMathTests', 'ok', { output: [
          'Building for debugging...',
          '[4/4] Compiling SpecimenTests ColumnMathTests.swift',
          'Test Suite \'ColumnMathTests\' started',
          'Test Case \'-[ColumnMathTests testClampAt560]\' passed (0.002 seconds)',
          'Test Case \'-[ColumnMathTests testClampAt740]\' passed (0.001 seconds)',
          'Test Case \'-[ColumnMathTests testGuttersFirst]\' passed (0.001 seconds)',
          'Test Case \'-[ColumnMathTests testWide1920]\' passed (0.001 seconds)',
          'Executed 4 tests, with 0 failures (0 unexpected) in 0.005 seconds'].join('\n'), exitCode: 0, durationMs: 8400 }),
        it('F-5b', 'F-t1', 'note', 'Worked for 1m 4s', undefined, { variant: 'worked' }),
        it('F-6', 'F-t1', 'assistant', 'Fixed. The reading width now clamps between 480 and 740 pt, so the toolbar title keeps one line down to 560 pt.\n\n**What changed**\n- `ColumnMath.swift`: clamp the reading width instead of letting it follow the window\n- `ColumnMathTests.swift`: four cases, 560 to 1920 pt\n\n**Checks**\n- `swift test --filter ColumnMathTests`: 4 passed'),
        it('F-6b', 'F-t2', 'note', 'Today', undefined, { variant: 'date' }),
        it('F-7', 'F-t2', 'user', 'nice. what was actually wrong?', undefined, { at: ago(91) }),
        it('F-8', 'F-t2', 'assistant', 'The width was computed before the gutters were known, so at small sizes it came out negative and the title took the rest of the line:\n\n```swift\nlet readingWidth = window.width - 2 * gutter // gutter was 0 here\n```\n\nNow it waits for the gutters and clamps. Classic case of the math being right and the order being wrong.\n\n[Moved the clamp after gutter calculation](./native/Specimen/ColumnMath.swift#L18)'),
        it('F-9', 'F-t3', 'user', 'Verify the toolbar at the narrow width.', undefined, {
          annotations: [{ id: 'layout-note', text: 'The toolbar should stay on one line at 560 pt.', comment: 'Check before and after resizing.' }],
        }),
        it('F-10', 'F-t3', 'assistant', "The toolbar stays on one line. :codex-annotation{index=\"1\" id=\"layout-note\"}\n\n- The header clears the sidebar. :codex-annotation{index=\"2\" id=\"missing-note\"}\n- Compare with :codex-file-citation{path=\"native/Specimen/ColumnMath.swift\" range=\"L18-L24\"}.\n\n::browser-complete{title=\"Checked at 560 pt\"}\nbrowser-complete{title=\"Checked the wide layout\"}\n::layout-report{payload=\"internal-result\"}\n\nExample syntax stays literal: `:layout-report{payload=\"example\"}`."),
      ],
      plan: plan('F', ['Lay out the specimen columns', 'Check the reading width', 'Add the 560 pt test'], 3),
    }),
  ];
  return Object.fromEntries(list.map(c => [c.id, c]));
}

/** Organic Auto with A full, B and C brief; D, E, F in the Dock (as the macOS demo opens). */
export function seedLayout(): OrganicLayout {
  return { arrangement: 'auto', columns: ['A', 'B', 'C'], full: 'A', dock: ['D', 'E', 'F'] };
}
