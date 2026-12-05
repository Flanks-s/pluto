'use strict';

const { threads, chatLabel } = require('./settings-chats.cjs');
const { getRequirements } = require('./settings-policies.cjs');

function status(value) {
  return { enabled: value.enabled === true, threadId: value.threadId ?? null,
    shortcut: typeof value.shortcut === 'string' ? value.shortcut : '',
    error: typeof value.error === 'string' ? value.error : null };
}

async function readAppshots(context) {
  const [hotkey, requirements, chats] = await Promise.all([
    context.settingsRoute('GET', '/capture/hotkey'),
    getRequirements(context.rpc),
    threads(context.rpc, false),
  ]);
  const known = new Set(context.sessionIDs);
  return { ...status(hotkey), writable: context.writable && requirements?.allowAppshots !== false,
    chats: chats.filter(chat => known.has(chat.id)).map(chat => ({ id: chat.id, label: chatLabel(chat) })) };
}

async function changeAppshots(context, input) {
  const before = await readAppshots(context);
  if (!before.writable || typeof input?.enabled !== 'boolean' ||
      input.enabled && !before.chats.some(chat => chat.id === input.threadId) ||
      input.previous?.threadId !== before.threadId || input.previous?.enabled !== before.enabled) {
    throw new Error('The shortcut or destination changed. Reload Appshots.');
  }
  const route = (enabled, threadId) => context.settingsRoute('POST', '/capture/hotkey', {
    enabled, ...(enabled ? { threadId, mode: 'window' } : {}),
  });
  try {
    await route(input.enabled, input.threadId);
    const after = await readAppshots(context);
    if (after.enabled !== input.enabled || input.enabled && after.threadId !== input.threadId) {
      throw new Error(after.error || 'Core did not confirm the Appshot shortcut.');
    }
    return after;
  } catch (error) {
    if (before.enabled && before.threadId) {
      try { await route(true, before.threadId); }
      catch { throw new Error(`Could not restore the previous shortcut. Reload Appshots. ${error.message}`); }
    }
    throw error;
  }
}

module.exports = { readAppshots, changeAppshots };
