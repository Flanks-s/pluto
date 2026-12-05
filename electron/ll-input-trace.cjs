'use strict';

const fs = require('node:fs');
const path = require('node:path');

const channel = 'oc:ll-input-trace';
const types = new Set([
  'pointerover', 'pointerout', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
  'gotpointercapture', 'lostpointercapture', 'mousedown', 'mousemove', 'mouseup', 'click',
  'contextmenu', 'dragstart', 'wheel', 'blur', 'keydown',
]);
const reasons = new Set([
  'armed', 'armed-without-capture', 'non-primary-press', 'drag-already-active', 'different-pointer',
  'stale-press', 'outside-press', 'below-threshold', 'picked-up', 'carried', 'released-press',
  'released-home', 'released-auto', 'released-half', 'released-target', 'released-unset',
  'cancelled', 'left-without-capture', 'window-blur', 'escape',
]);

function eventRow(row) {
  if (!row || !types.has(row.type) || !Number.isFinite(row.time)) return null;
  const event = { type: row.type, time: row.time };
  if (reasons.has(row.reason)) event.reason = row.reason;
  if (['hit', 'll', 'outside'].includes(row.target)) event.target = row.target;
  if (['mouse', 'pen', 'touch', ''].includes(row.pointerType)) event.pointerType = row.pointerType;
  for (const key of ['trusted', 'primary', 'captured', 'owned']) {
    if (typeof row[key] === 'boolean') event[key] = row[key];
  }
  for (const key of ['x', 'y', 'button', 'buttons', 'movementX', 'movementY', 'pointerId',
    'pressure', 'coalesced', 'deltaX', 'deltaY', 'deltaMode']) {
    if (Number.isFinite(row[key])) event[key] = row[key];
  }
  return event;
}

function registerLLInputTrace(ipc, contents, url, userData) {
  const file = path.join(userData, `ll-input-trace-${Date.now()}.jsonl`);
  const stream = fs.createWriteStream(file, { flags: 'ax', mode: 0o600 });
  const record = (e, rows) => {
    if (e.sender !== contents || e.senderFrame !== contents.mainFrame || e.senderFrame?.url !== url) return;
    if (!Array.isArray(rows) || rows.length > 64) return;
    const lines = rows.map(eventRow).filter(Boolean).map(event => JSON.stringify(event));
    if (lines.length) stream.write(lines.join('\n') + '\n');
  };
  ipc.on(channel, record);
  stream.on('open', () => console.log('OC_LL_INPUT_TRACE', file));
  stream.on('error', error => {
    ipc.removeListener(channel, record);
    console.error('OC_LL_INPUT_TRACE_ERROR', error.message);
  });
  contents.once('destroyed', () => {
    ipc.removeListener(channel, record);
    stream.end();
  });
}

module.exports = { registerLLInputTrace };
