/** The sentence when Core's error carries none. English here (node tests load this file); the card shows it in the
 *  interface language (transcript/rows.tsx). */
export const GENERIC_ERROR = 'The request could not be completed.';
const generic = GENERIC_ERROR;

function jsonMessage(value: unknown, depth: number): string | undefined {
  if (depth > 5 || value == null) return;
  if (typeof value === 'string') return readable(value, depth + 1);
  if (typeof value !== 'object' || Array.isArray(value)) return;
  const { message, error, detail } = value as Record<string, unknown>;
  return jsonMessage(message, depth + 1) || jsonMessage(error, depth + 1) || jsonMessage(detail, depth + 1);
}

function readable(text: string, depth: number): string | undefined {
  if (depth > 5) return;
  const clean = text.trim();
  if (!clean) return;
  const status = /^(?:unexpected status|HTTP)\s+(\d{3})(?:[ \t]+([^:\r\n]+))?(?:\s*:\s*|$)/i.exec(clean);
  const body = (status ? clean.slice(status[0].length).replace(/^(?:body|error):\s*/i, '') : clean).trim();
  const fallback = status && `HTTP ${status[1]}${status[2] ? ` ${status[2].trim()}` : ''}.`;
  // The CLI appends the serving URL, request ID and other transport metadata after its JSON body.
  if (body.startsWith('{') || body.startsWith('[')) {
    const end = body.lastIndexOf(body.startsWith('{') ? '}' : ']');
    try { return jsonMessage(JSON.parse(body.slice(0, end + 1)), depth + 1) || fallback || undefined; }
    catch { return fallback || undefined; }
  }
  if (!body || /^<(?:!doctype|html|body|head)\b/i.test(body)) return fallback || undefined;
  return body.replace(/\s+/g, ' ');
}

/** Present Core's human-readable sentence while a translation is unavailable. */
export function readableError(text: string): string {
  return readable(text, 0) ?? generic;
}
