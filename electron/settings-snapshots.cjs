'use strict';

const { randomUUID } = require('node:crypto');

function snapshots(limit = 24) {
  const pending = new Map();
  return {
    save(scope, value) {
      // Keep only recent previews from this Settings window. Older sheets can be refreshed.
      if (pending.size >= limit) pending.delete(pending.keys().next().value);
      const token = randomUUID();
      pending.set(token, { scope, value });
      return token;
    },
    take(scope, token, consume = false) {
      const entry = pending.get(token);
      if (!entry || entry.scope !== scope) throw new Error('This selection expired. Review it again.');
      if (consume) pending.delete(token);
      return entry.value;
    },
  };
}

async function pages(rpc, method, params) {
  const result = [];
  const seen = new Set();
  let cursor;
  do {
    const page = await rpc(method, { ...params, cursor });
    result.push(...page.data);
    cursor = page.nextCursor;
    if (cursor) {
      if (seen.has(cursor)) throw new Error('Core repeated a page cursor.');
      seen.add(cursor);
    }
  } while (cursor);
  return result;
}

module.exports = { snapshots, pages };
