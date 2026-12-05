'use strict';

const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { lstat, realpath, readdir, unlink } = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { pages, snapshots } = require('./settings-snapshots.cjs');

const run = promisify(execFile);
const roots = [
  { folder: 'sessions', group: 'chats' }, { folder: 'subagents', group: 'subagents' },
  { folder: 'archived_sessions', group: 'archived' }, { folder: 'worktrees', group: 'worktrees' },
  { folder: 'log', group: 'logs', clear: true }, { folder: 'logs', group: 'logs', clear: true },
  { folder: 'cache', group: 'logs', clear: true }, { folder: 'caches', group: 'logs', clear: true },
];
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function stat(file) {
  return lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function directory(folder) {
  const state = await stat(folder);
  return !!state?.isDirectory() && await realpath(folder) === folder;
}

async function walk(root, visit, skip) {
  if (!await directory(root)) return;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (skip?.(entry)) continue;
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) await walk(file, visit, skip);
    else if (entry.isFile()) {
      const data = await stat(file);
      if (data?.isFile() && await realpath(file) === file) visit(file, data);
    }
  }
}

const identity = data => [data.dev, data.ino, data.size, data.mtimeMs];
async function collect(root, select = () => true) {
  const entries = [];
  const home = await realpath(root);
  for (const { folder, group, clear } of roots.filter(select)) {
    await walk(path.join(home, folder), (file, data) => entries.push({
      file, label: path.relative(home, file), id: digest(file), bytes: data.size, group, clear, version: digest(identity(data)),
    }));
  }
  return entries;
}

async function git(cwd, args) {
  return (await run('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, timeout: 12000 })).stdout;
}

async function inspect(root, folder) {
  if (!await directory(folder) || await git(folder, ['rev-parse', '--show-toplevel']).then(s => s.trim()) !== folder) return;
  const target = await git(folder, ['worktree', 'list', '--porcelain', '-z']);
  const row = target.split('\0\0').map(r => r.split('\0')).find(parts => parts[0] === `worktree ${folder}`);
  if (!row || row.includes('bare') || row.some(part => part.startsWith('locked'))) return;
  const summary = await git(folder, ['status', '--porcelain=v1', '--untracked-files=all', '-z']);
  const gitFile = await stat(path.join(folder, '.git'));
  return {
    id: digest(folder), path: folder, label: path.relative(root, folder), dirty: !!summary, updatedAt: gitFile.mtimeMs,
    version: digest([row, identity(gitFile), summary]),
  };
}

async function worktrees(home) {
  const root = path.join(await realpath(home), 'worktrees');
  const list = [];
  async function find(folder) {
    if (!await directory(folder)) return;
    const marker = await stat(path.join(folder, '.git'));
    if (marker) {
      // Linked worktrees have a .git file. A standalone repository is outside this operation.
      if (marker.isFile()) {
        const row = await inspect(root, folder);
        if (row) list.push(row);
      }
      return;
    }
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) await find(path.join(folder, entry.name));
    }
  }
  await find(root);
  return list.sort((a, b) => b.updatedAt - a.updatedAt || a.label.localeCompare(b.label));
}

function storageOperations() {
  const previews = snapshots();
  return {
    async readStorage(context) {
      const entries = await collect(await context.fileHome());
      const sessions = new Map(entries.filter(row => row.group === 'chats').map(row => [row.file, row]));
      if (sessions.size) {
        const children = await pages(context.rpc, 'thread/list', {
          archived: false, limit: 100, sourceKinds: ['subAgent', 'subAgentReview', 'subAgentCompact', 'subAgentThreadSpawn', 'subAgentOther'],
        });
        for (const child of children) {
          const row = typeof child.path === 'string' && sessions.get(child.path);
          if (row) row.group = 'subagents';
        }
      }
      const sizes = { chats: 0, subagents: 0, archived: 0, worktrees: 0, logs: 0 };
      for (const row of entries) sizes[row.group] += row.bytes;
      return { sizes, writable: context.writable };
    },
    async readWorktrees(context) {
      const items = await worktrees(await context.fileHome());
      return { writable: context.writable, entries: items.map(({ id, label, dirty, updatedAt }) => ({ id, label, dirty, updatedAt })) };
    },
    async previewStorage(context, input) {
      const home = await context.fileHome();
      let items;
      if (input?.action === 'clear') items = await collect(home, row => row.clear);
      else {
        const rows = await worktrees(home);
        if (input?.action === 'remove' && typeof input.id === 'string') items = rows.filter(row => row.id === input.id);
        else if (input?.action === 'keep' && Number.isSafeInteger(input.count) && input.count >= 0 && input.count <= 1000) {
          items = rows.slice(input.count).filter(row => !row.dirty);
        } else throw new Error('Select a worktree or enter the number to keep.');
      }
      return { token: previews.save(context.scope, { action: input.action, items, home }), writable: context.writable,
        entries: items.map(row => ({ id: row.id, label: row.label, bytes: row.bytes, dirty: row.dirty })) };
    },
    async applyStorage(context, input) {
      const { action, items, home } = previews.take(context.scope, input?.token, true);
      if (home !== await context.fileHome()) throw new Error('The storage location changed.');
      const changed = [];
      const failed = [];
      for (const row of items) {
        try {
          await context.admit();
          if (action === 'clear') {
            const data = await stat(row.file);
            if (!data?.isFile() || await realpath(row.file) !== row.file || digest(identity(data)) !== row.version) {
              throw new Error('File changed after review.');
            }
            await unlink(row.file);
            if (await stat(row.file)) throw new Error('The file still exists.');
          } else {
            const current = (await worktrees(home)).find(item => item.id === row.id);
            if (!current || current.version !== row.version || current.dirty !== row.dirty || current.dirty && action !== 'remove') {
              throw new Error('Worktree changed after review.');
            }
            // Forcing removal is available only after the confirmation explicitly named this dirty worktree.
            await git(current.path, ['worktree', 'remove', ...(current.dirty ? ['--force'] : []), '--', current.path]);
            if (await stat(current.path)) throw new Error('The worktree still exists.');
          }
          changed.push(row.id);
        } catch (error) {
          failed.push({ id: row.id, error: error.message });
        }
      }
      return { changed, failed };
    },
  };
}

module.exports = { storageOperations };
