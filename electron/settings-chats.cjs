'use strict';

const { pages, snapshots } = require('./settings-snapshots.cjs');
const weekMs = 7 * 24 * 60 * 60 * 1000;

function active(row) {
  return ['active', 'running', 'inProgress', 'waiting', 'pendingInit'].includes(row.status?.type);
}

async function threads(rpc, archived) {
  const rows = await pages(rpc, 'thread/list', { archived, limit: 100 });
  return rows.filter(row => typeof row.id === 'string' && !row.parentThreadId && !row.attachedToThreadId && !row.ephemeral && !row.source?.subAgent);
}

function chatLabel(row) {
  return row.name?.trim() || row.preview?.trim().split(/\r?\n/)[0]?.slice(0, 100) || 'Untitled Chat';
}

function epoch(value) {
  return Number.isFinite(value) ? value < 1e12 ? value * 1000 : value : undefined;
}

function chatOperations(notify) {
  const previews = snapshots();
  return {
    async previewChats({ rpc, scope, writable }, input) {
      const action = input?.action;
      if (!['archive', 'delete', 'cleanup'].includes(action)) throw new Error('Choose a valid chat action.');
      if (action === 'cleanup' && (!Number.isSafeInteger(input.weeks) || input.weeks < 1 || input.weeks > 520)) {
        throw new Error('Enter a whole number of weeks from 1 to 520.');
      }
      const cutoff = action === 'cleanup' ? Date.now() - input.weeks * weekMs : undefined;
      const groups = await Promise.all([threads(rpc, false), ...(action === 'archive' ? [] : [threads(rpc, true)])]);
      const rows = new Map(groups.flat().filter(row => cutoff === undefined || epoch(row.updatedAt) <= cutoff).map(row => [row.id, row]));
      const entries = [...rows.values()].map(row => ({ id: row.id, label: chatLabel(row), updatedAt: epoch(row.updatedAt), blocked: active(row) }));
      return { token: previews.save(scope, { action, rows, cutoff }), writable, entries };
    },
    async applyChats({ rpc, scope }, input) {
      const { action, rows, cutoff } = previews.take(scope, input?.token, true);
      if (!Array.isArray(input.ids) || !input.ids.length || input.ids.some(id => !rows.has(id))) {
        throw new Error('Only chats listed in the confirmation can be changed.');
      }
      const groups = await Promise.all([threads(rpc, false), ...(action === 'archive' ? [] : [threads(rpc, true)])]);
      const current = new Map(groups.flat().map(row => [row.id, row]));
      const verb = action === 'archive' ? 'archive' : 'delete';
      const changed = [];
      const failed = [];
      const attempted = [];
      for (const id of new Set(input.ids)) {
        const row = current.get(id);
        if (!row || active(row) || cutoff !== undefined && !(epoch(row.updatedAt) <= cutoff)) {
          failed.push({ id, error: 'Chat is active or the selection changed.' });
          continue;
        }
        try {
          await rpc(`thread/${verb}`, { threadId: id });
          attempted.push(id);
        } catch (error) { failed.push({ id, error: error.message }); }
      }
      if (attempted.length) {
        try {
          const after = await Promise.all([threads(rpc, false), threads(rpc, true)]);
          const live = new Set(after[0].map(row => row.id));
          const archived = new Set(after[1].map(row => row.id));
          for (const id of attempted) {
            if (!live.has(id) && archived.has(id) === (verb === 'archive')) changed.push(id);
            else failed.push({ id, error: 'Core did not confirm the new state.' });
          }
        } catch (error) {
          for (const id of attempted) failed.push({ id, error: `Could not verify the result. ${error.message}` });
        }
      }
      if (changed.length) notify({ scope, archived: { action: verb, ids: changed } });
      return { changed, failed };
    },
  };
}

module.exports = { threads, chatLabel, chatOperations };
