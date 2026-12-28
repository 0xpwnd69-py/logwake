export const MAX_CAPTURE_BYTES = 5 * 1024 * 1024;
const MAX_EVENTS = 40_000;
const MAX_LINE_LENGTH = 16_384;
const YEAR_MS = 366 * 86_400_000;
const BUCKETS = 24;
const levels = 'VDIWEFA';
const datePrefix = /^(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})\.(\d{3,6})\s+/;
const threadtime = /^(\d+)\s+(\d+)\s+([VDIWEFA])\s+([^:]{1,128}): ?(.*)$/;
const time = /^([VDIWEFA])\/([^(:]{1,128})\(\s*(\d+)\s*\): ?(.*)$/;

export class CaptureError extends Error {}

export function decodeCapture(bytes, label = 'Capture') {
  if (bytes.byteLength > MAX_CAPTURE_BYTES) throw new CaptureError(`${label} exceeds 5 MiB.`);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new CaptureError(`${label} is not valid UTF-8 or BOM-marked UTF-16 text.`);
  }
}

function timestamp(parts, latest) {
  const [, month, day, hour, minute, second, fraction] = parts;
  const ms = Date.UTC(2000, +month - 1, +day, +hour, +minute, +second, +fraction.slice(0, 3));
  const date = new Date(ms);
  if (date.getUTCMonth() !== +month - 1 || date.getUTCDate() !== +day
    || +hour > 23 || +minute > 59 || +second > 59) return null;
  // A synthetic leap year allows month/day-only captures. Pick the annual cycle
  // closest to the observed clock so New Year's captures retain elapsed order.
  return latest === null ? ms : ms + Math.round((latest - ms) / YEAR_MS) * YEAR_MS;
}

export function parseCapture(text, label = 'Capture') {
  if (typeof text !== 'string' || text.length > MAX_CAPTURE_BYTES || text.includes('\0')) {
    throw new CaptureError(`${label} must be a text capture of at most 5 MiB.`);
  }
  const events = [];
  let skipped = 0;
  let latest = null;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (!line.trim() || /^-+\s+(?:beginning of|switch to)\b/.test(line)) continue;
    const date = line.length <= MAX_LINE_LENGTH && datePrefix.exec(line);
    const rest = date && line.slice(date[0].length);
    const threaded = rest && threadtime.exec(rest);
    const compact = rest && !threaded && time.exec(rest);
    const at = date && timestamp(date, latest);
    if ((!threaded && !compact) || at === null) {
      skipped++;
      continue;
    }
    const [level, tag, message] = threaded
      ? [threaded[3], threaded[4], threaded[5]]
      : [compact[1], compact[2], compact[4]];
    latest = latest === null ? at : Math.max(latest, at);
    events.push({ at, level, tag: tag.trim(), message, line: index + 1 });
    if (events.length > MAX_EVENTS) {
      throw new CaptureError(`${label} contains more than 40,000 events. Export a shorter capture.`);
    }
  }
  if (!events.length) throw new CaptureError(`${label} has no supported logcat events. Use threadtime or time format.`);
  events.sort((left, right) => left.at - right.at || left.line - right.line);
  return { events, skipped };
}

function signature(message) {
  return message.trim()
    .replace(/\b((?:request|trace|session)[_-]?id)=([a-z0-9._:-]+)/gi, '$1=<id>')
    .replace(/\s+/g, ' ');
}

function selectEvents(capture, anchor, windowMs, label) {
  const events = capture.events;
  const start = anchor ? events.findIndex(event => event.message.includes(anchor)) : 0;
  if (start < 0) throw new CaptureError(`The anchor was not found in the ${label} capture.`);
  const at = events[start].at;
  const selected = [];
  for (let index = start; index < events.length; index++) {
    const event = events[index];
    const elapsed = event.at - at;
    if (elapsed > windowMs) break;
    selected.push({ ...event, elapsed });
  }
  return selected;
}

export function compareCaptures(baseline, candidate, { anchor = '', windowMs = Infinity } = {}) {
  if (typeof anchor !== 'string' || anchor.length > 160 || !(windowMs > 0)) {
    throw new CaptureError('Use a positive time window and an anchor of at most 160 characters.');
  }
  const before = selectEvents(baseline, anchor, windowMs, 'baseline');
  const after = selectEvents(candidate, anchor, windowMs, 'candidate');
  const grouped = new Map();
  const duration = Math.max(before.at(-1)?.elapsed ?? 0, after.at(-1)?.elapsed ?? 0);
  const bucketMs = Math.max(1, Math.ceil((duration + 1) / BUCKETS));
  const timeline = Array.from({ length: BUCKETS }, () => ({ baseline: 0, candidate: 0 }));
  for (const [side, events] of [['baseline', before], ['candidate', after]]) {
    for (const event of events) {
      if (levels.indexOf(event.level) >= levels.indexOf('W')) {
        timeline[Math.floor(event.elapsed / bucketMs)][side]++;
      }
      const message = signature(event.message);
      const key = JSON.stringify([event.level, event.tag, message]);
      if (!grouped.has(key)) {
        grouped.set(key, {
          level: event.level, tag: event.tag, message, baseline: 0, candidate: 0,
          firstBaseline: null, firstCandidate: null,
        });
      }
      const group = grouped.get(key);
      group[side]++;
      const first = side === 'baseline' ? 'firstBaseline' : 'firstCandidate';
      group[first] ??= { line: event.line, elapsed: event.elapsed };
    }
  }
  const groups = Array.from(grouped.values()).map(group => {
    const delta = group.candidate - group.baseline;
    let status = 'unchanged';
    if (!group.baseline) status = 'new';
    else if (!group.candidate) status = 'resolved';
    else if (delta > 0) status = 'increased';
    else if (delta < 0) status = 'decreased';
    return { ...group, delta, status };
  });
  groups.sort((a, b) => levels.indexOf(b.level) - levels.indexOf(a.level)
    || b.delta - a.delta || b.candidate - a.candidate);
  return {
    groups, timeline, bucketMs, duration,
    baseline: { events: before.length, skipped: baseline.skipped },
    candidate: { events: after.length, skipped: candidate.skipped },
    errorRegressions: groups.filter(group => group.delta > 0 && 'EFA'.includes(group.level)).length,
    resolved: groups.filter(group => group.status === 'resolved').length,
  };
}

export function makeReport(comparison) {
  return {
    schemaVersion: 1,
    baseline: comparison.baseline,
    candidate: comparison.candidate,
    errorRegressions: comparison.errorRegressions,
    bucketMs: comparison.bucketMs,
    timeline: comparison.timeline,
    changes: comparison.groups.filter(group => group.delta !== 0).map(group => ({
      level: group.level,
      status: group.status,
      baseline: group.baseline,
      candidate: group.candidate,
      firstBaseline: group.firstBaseline,
      firstCandidate: group.firstCandidate,
    })),
  };
}
