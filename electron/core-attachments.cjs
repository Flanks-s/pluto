'use strict';

// S0102-08 (W6-32): the narrow, validated read of a local image attachment for the transcript, the WebUI's equivalent of
// the native `workspaceFiles.readBinary` call behind an app-shot card (SOL-ANSWER-S0102 §1 "Bytes and the Electron
// boundary"). The renderer never names a path. It names a typed attachment part of a user message by
// (thread id, item id, content index); main resolves that against the records it saw in Core's own replies and events
// (typed `localImage` parts, or `image` parts with a file:// URL) and refuses anything else. The `image` attribute of an
// `<appshot>` envelope is display metadata and is never registered. Then: an absolute path, containment after symlink
// resolution, a bounded read of a regular file, a raster signature, and byte and pixel caps.

const fs = require('node:fs/promises');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

// Application limits (our choice, SOL-ANSWER §1: the native call passes no explicit cap): a full-screen Retina capture
// as PNG is about 5–12 MiB and 6016×3384 (20 MP) on a 6K display; 20 MiB and 40 MP leave room above that, 16384 px is
// Chromium's largest texture side.
const LIMITS = { bytes: 20 * 1024 * 1024, pixels: 40e6, side: 16384 };
const MAX_RECORDS = 4000;
const ID = /^[\w.:@-]{1,200}$/;

class AttachmentRegistry {
  constructor() { this.records = new Map(); }

  key(threadId, itemId, part) { return `${threadId}\u0000${itemId}\u0000${part}`; }

  /** Register the local image parts of one Core user-message item (a trusted typed record). */
  item(threadId, item) {
    if (typeof threadId !== 'string' || !ID.test(threadId) || !item || item.type !== 'userMessage' ||
        typeof item.id !== 'string' || !ID.test(item.id) || !Array.isArray(item.content)) return;
    item.content.forEach((part, index) => {
      if (!part || typeof part !== 'object') return;
      let file;
      if ((part.type === 'localImage' || part.type === 'local_image') && typeof part.path === 'string') file = part.path;
      else if ((part.type === 'image' || part.type === 'input_image') && typeof (part.url ?? part.image_url) === 'string' &&
          (part.url ?? part.image_url).startsWith('file://')) {
        try { file = fileURLToPath(part.url ?? part.image_url); } catch { return; }
      }
      if (!file || !path.isAbsolute(file)) return; // a relative name identifies nothing
      const key = this.key(threadId, item.id, index);
      this.records.delete(key);
      this.records.set(key, file);
      if (this.records.size > MAX_RECORDS) this.records.delete(this.records.keys().next().value);
    });
  }

  /** Walk a Core reply or event for user-message items (bounded depth), under the thread it belongs to. */
  scan(threadId, value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 6) return;
    if (Array.isArray(value)) { for (const v of value) this.scan(threadId, v, depth + 1); return; }
    if (value.type === 'userMessage') { this.item(threadId, value); return; }
    if ((value.type === 'imageView' || value.type === 'imageGeneration') && typeof value.id === 'string') {
      // A viewed or generated image is one typed file of its own item (the transcript's index 0).
      const file = typeof value.path === 'string' ? value.path : value.savedPath;
      if (typeof file === 'string') this.item(threadId, { type: 'userMessage', id: value.id, content: [{ type: 'localImage', path: file }] });
      return;
    }
    for (const [k, v] of Object.entries(value)) {
      if (k === 'thread' && v && typeof v === 'object' && typeof v.id === 'string') this.scan(v.id, v, depth + 1);
      else if (v && typeof v === 'object') this.scan(threadId, v, depth + 1);
    }
  }

  resolve(ref) {
    if (!ref || typeof ref !== 'object') return;
    const { threadId, itemId, part } = ref;
    if (typeof threadId !== 'string' || !ID.test(threadId) || typeof itemId !== 'string' || !ID.test(itemId) ||
        !Number.isSafeInteger(part) || part < 0 || part > 255) return;
    return this.records.get(this.key(threadId, itemId, part));
  }
}

class AttachmentError extends Error {
  constructor(message, code) { super(message); this.details = { code, requestSent: false }; }
}

/** Raster type and size from the file's own header: PNG, JPEG, GIF, WebP. */
function raster(bytes) {
  const b = bytes;
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString('latin1', 12, 16) === 'IHDR') {
    return { mime: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length >= 10 && b.toString('latin1', 0, 3) === 'GIF' && /^8[79]a$/.test(b.toString('latin1', 3, 6))) {
    return { mime: 'image/gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  }
  if (b.length >= 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const chunk = b.toString('latin1', 12, 16);
    if (chunk === 'VP8X') return { mime: 'image/webp', width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      return { mime: 'image/webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (chunk === 'VP8 ' && b.length >= 30) return { mime: 'image/webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    return;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return;
      const marker = b[i + 1];
      if (marker === 0xd9 || marker === 0xda) return;
      const length = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { mime: 'image/jpeg', width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + length;
    }
  }
}

/** Read the registered file behind `ref` and return it as a data URL, or throw an AttachmentError. */
async function readAttachment(registry, ref, limits = LIMITS) {
  const file = registry.resolve(ref);
  if (!file) throw new AttachmentError('Not a registered attachment.', 'ATTACHMENT_UNKNOWN');
  let canonical, root;
  try {
    canonical = await fs.realpath(file);
    root = await fs.realpath(path.dirname(file));
  } catch { throw new AttachmentError('Attachment file is missing.', 'ATTACHMENT_MISSING'); }
  // Containment after symlink resolution: a link in the attachment's folder may not lead out of that folder.
  if (!canonical.startsWith(root + path.sep)) throw new AttachmentError('Attachment leaves its folder.', 'ATTACHMENT_OUTSIDE');
  let handle;
  try {
    handle = await fs.open(canonical, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch { throw new AttachmentError('Attachment cannot be opened.', 'ATTACHMENT_MISSING'); }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new AttachmentError('Attachment is not a regular file.', 'ATTACHMENT_TYPE');
    if (stat.size <= 0 || stat.size > limits.bytes) throw new AttachmentError('Attachment is too large.', 'ATTACHMENT_SIZE');
    const bytes = Buffer.alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const { bytesRead } = await handle.read(bytes, read, stat.size - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    const data = bytes.subarray(0, read);
    const info = raster(data);
    if (!info) throw new AttachmentError('Attachment is not a supported image.', 'ATTACHMENT_TYPE');
    if (!info.width || !info.height || info.width > limits.side || info.height > limits.side ||
        info.width * info.height > limits.pixels) {
      throw new AttachmentError('Attachment image is too large.', 'ATTACHMENT_PIXELS');
    }
    return { dataUrl: `data:${info.mime};base64,${data.toString('base64')}`, width: info.width, height: info.height, bytes: read };
  } finally {
    await handle.close();
  }
}

module.exports = { AttachmentRegistry, AttachmentError, readAttachment, raster, LIMITS };
