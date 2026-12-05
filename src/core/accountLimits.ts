import { num, record, str } from './normalize.ts';

export interface RateLimitWindow {
  minutes: number | null;
  usedPercent: number;
  resetsAt?: number;
}

export function accountWindows(value: unknown) {
  const response = record(value);
  const legacy = record(response.rateLimits ?? response);
  const buckets = record(response.rateLimitsByLimitId);
  const id = str(legacy.limitId);
  // Match macOS ConversationStore.applyCoreRateLimits. Some plans omit or vary the window duration.
  const ordinary = record(buckets.codex ?? (id ? buckets[id] : undefined) ?? legacy);
  const sameBucket = ordinary === legacy || id === (str(ordinary.limitId) ?? (buckets.codex ? 'codex' : id));
  const parse = (window: unknown, fallback?: unknown): RateLimitWindow | undefined => {
    if (window == null) return;
    const data = record(window);
    const previous = record(fallback);
    const minutes = num(data.windowDurationMins ?? data.windowMinutes);
    const previousMinutes = num(previous.windowDurationMins ?? previous.windowMinutes);
    const sameWindow = minutes === undefined || previousMinutes === undefined || minutes === previousMinutes;
    const used = num(data.usedPercent) ?? (sameWindow ? num(previous.usedPercent) : undefined);
    const resetsAt = num(data.resetsAt) ?? (sameWindow ? num(previous.resetsAt) : undefined);
    return used === undefined ? undefined : {
      usedPercent: Math.max(0, Math.min(100, used)),
      minutes: minutes ?? previousMinutes ?? null,
      ...(resetsAt !== undefined && { resetsAt }),
    };
  };
  const ordinaryID = str(ordinary.limitId) ?? (buckets.codex ? 'codex' : id);
  const sources = { ...(id ? { [id]: legacy } : {}), ...buckets };
  const additional = Object.entries(sources).flatMap(([key, value]) => {
    const bucket = record(value);
    const bucketID = str(bucket.limitId) ?? key;
    if (bucketID === ordinaryID) return [];
    // W6-05 (S0102-08): a bucket is named by Core's limitName; an unnamed one (other than Ultra) is not drawn rather
    // than named by its raw id.
    const name = str(bucket.limitName);
    const ultra = /ultra/i.test(`${bucketID} ${name ?? ''}`);
    if (!name && !ultra) return [];
    const previous = bucketID === id ? legacy : {};
    return [parse(bucket.primary, previous.primary), parse(bucket.secondary, previous.secondary)].flatMap((window, index) =>
      window && (ultra || window.resetsAt != null) ? [{
        ...window, key: `${key}:${index}`, name: name ?? 'Ultra reasoning',
      }] : []);
  });
  const windows = [parse(ordinary.primary, sameBucket ? legacy.primary : undefined),
    parse(ordinary.secondary, sameBucket ? legacy.secondary : undefined)]
    .filter((window): window is RateLimitWindow => window !== undefined)
    .sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity));
  const plan = str(ordinary.planType) ?? (sameBucket ? str(legacy.planType) : undefined);
  return { windows, additional, plan };
}
