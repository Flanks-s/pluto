'use strict';

const { isDeepStrictEqual } = require('node:util');
const { snapshots } = require('./settings-snapshots.cjs');

const source = 'claude-code';

function importOperations() {
  const previews = snapshots();
  const jobs = snapshots();
  return {
    async detectImport(context) {
      const { rpc, scope, writable } = context;
      // An explicit scan asks the App Server to detect Claude Code's home-scoped migration items.
      const params = { includeHome: true, migrationSource: source };
      const { items } = await rpc('externalAgentConfig/detect', params);
      return { token: previews.save(scope, { items, params }), writable,
        entries: items.map((item, id) => ({ id: String(id), label: item.description, kind: item.itemType })) };
    },
    async startImport(context, input) {
      const { rpc, scope, eventCursor } = context;
      const { items, params } = previews.take(scope, input?.token, true);
      if (!Array.isArray(input.ids) || !input.ids.length || input.ids.some(id => !/^\d+$/.test(id) || !items[Number(id)])) {
        throw new Error('Select items from the detected import.');
      }
      const current = (await rpc('externalAgentConfig/detect', params)).items;
      const migrationItems = [...new Set(input.ids)].map(id => items[Number(id)]);
      if (migrationItems.some(item => !current.some(next => isDeepStrictEqual(item, next)))) {
        throw new Error('Import sources changed. Scan again to review them.');
      }
      const { importId } = await rpc('externalAgentConfig/import', { migrationSource: source, providerId: source, migrationItems });
      if (typeof importId !== 'string' || !importId) throw new Error('Core did not identify the import.');
      return { token: jobs.save(scope, { importId, cursor: eventCursor, done: false, results: [] }), done: false, results: [] };
    },
    async importStatus(context, token) {
      const job = jobs.take(context.scope, token);
      if (!job.done) {
        const events = await context.settingsEvents(job.cursor);
        for (const event of events) {
          job.cursor = Math.max(job.cursor, event.id);
          if (event.params?.importId !== job.importId ||
              !['externalAgentConfig/import/progress', 'externalAgentConfig/import/completed'].includes(event.method)) continue;
          job.results = (event.params.itemTypeResults ?? []).map(result => ({
            kind: result.itemType, imported: result.successes?.length ?? 0, failed: result.failures?.length ?? 0,
          }));
          if (event.method.endsWith('/completed')) job.done = true;
        }
      }
      return { token, done: job.done, results: job.results };
    },
  };
}

module.exports = { importOperations };
