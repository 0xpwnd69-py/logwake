import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_CAPTURE_BYTES, compareCaptures, decodeCapture, makeReport, parseCapture } from '../core.mjs';
import { demo } from '../sample.mjs';

const line = (when, level, tag, message) => `11-18 09:14:${when}.000  2261  2267 ${level} ${tag}: ${message}`;
const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));

test('supports populated Android threadtime and time lines and counts unsupported input', () => {
  const source = '\uFEFF--------- beginning of main\r\n'
    + line('01', 'I', 'Launcher', 'opened') + '\r\n'
    + '11-18 09:14:02.000 E/Storage( 17): disk offline\r\n'
    + '11-32 09:14:03.000 E/Storage( 17): invalid date\r\n'
    + 'unrecognized line';
  const parsed = parseCapture(source);
  assert.equal(parsed.skipped, 2);
  assert.deepEqual(parsed.events.map(({ level, tag, message, line }) => [level, tag, message, line]), [
    ['I', 'Launcher', 'opened', 2], ['E', 'Storage', 'disk offline', 3],
  ]);
});

test('rejects captures with no usable events, binary text, or excessive size', () => {
  assert.throws(() => parseCapture('unrelated text', 'Baseline'), /Baseline has no supported/);
  assert.throws(() => parseCapture('bad\0input'), /must be a text capture/);
  assert.throws(() => parseCapture('x'.repeat(MAX_CAPTURE_BYTES + 1)), /at most 5 MiB/);
});

test('decodes Windows UTF-16 captures and rejects malformed byte sequences', () => {
  const littleEndian = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(demo[0], 'utf16le')]);
  assert.equal(decodeCapture(littleEndian), demo[0]);
  assert.equal(decodeCapture(Buffer.from(littleEndian).swap16()), demo[0]);
  assert.throws(() => decodeCapture(Uint8Array.of(0xc3, 0x28), 'Candidate'), /Candidate is not valid/);
});

test('combines ephemeral IDs and compares group counts deterministically', () => {
  const result = compareCaptures(...demo.map(text => parseCapture(text)), { anchor: 'scenario_start' });
  assert.equal(result.errorRegressions, 3);
  const sync = result.groups.find(group => group.tag === 'SyncEngine');
  assert.deepEqual([sync.baseline, sync.candidate, sync.delta, sync.status], [1, 3, 2, 'increased']);
  assert.equal(sync.message, 'Request deadline exceeded request_id=<id>');
  assert.deepEqual(result.groups.filter(group => group.status === 'resolved').map(group => group.tag), ['Storage', 'Cache', 'Network', 'Render']);
});

test('does not collapse numeric values that can represent different errors', () => {
  const baseline = parseCapture(line('01', 'E', 'API', 'HTTP 401'));
  const candidate = parseCapture(line('02', 'E', 'API', 'HTTP 403'));
  const result = compareCaptures(baseline, candidate);
  assert.equal(result.errorRegressions, 1);
  assert.deepEqual(new Set(result.groups.map(group => group.status)), new Set(['new', 'resolved']));
});

test('anchors independently, excludes earlier same-time lines and clips the comparison window', () => {
  const lines = [
    line('01', 'E', 'Noise', 'outside'), line('01', 'I', 'Run', 'ready'),
    line('02', 'W', 'Run', 'included'), line('03', 'E', 'Run', 'excluded'),
  ];
  const baseline = parseCapture(lines.join('\n'));
  const candidate = parseCapture(lines.join('\n').replaceAll('09:14:', '21:14:'));
  const result = compareCaptures(baseline, candidate, { anchor: 'ready', windowMs: 1000 });
  assert.deepEqual(result.groups.map(group => group.message), ['included', 'ready']);
  assert.equal(result.duration, 1000);
  assert.equal(result.timeline.reduce((sum, bin) => sum + bin.candidate, 0), 1);
  assert.throws(() => compareCaptures(baseline, candidate, { anchor: 'absent' }), /anchor was not found/);
});

test('retains elapsed milliseconds across a year boundary and handles out-of-order buffers', () => {
  const parsed = parseCapture([
    '12-31 23:59:59.900  11  11 I Demo: start',
    '01-01 00:00:00.100  11  11 W Demo: after',
    '12-31 23:59:59.950  11  11 W Demo: other buffer',
  ].join('\n'));
  assert.deepEqual(parsed.events.map(event => event.at - parsed.events[0].at), [0, 50, 200]);
});

test('report omits source text, tags, file names, and timestamps', () => {
  const report = makeReport(compareCaptures(...demo.map(text => parseCapture(text))));
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.changes.length, 8);
  assert.doesNotMatch(JSON.stringify(report), /SyncEngine|base-1|Surface detached|11-18|scenario_start/);
});

test('CLI distinguishes success, regressions, and invalid input', () => {
  const successful = spawnSync(process.execPath, [cli, '--demo'], { encoding: 'utf8' });
  assert.equal(successful.status, 0, successful.stderr);
  assert.equal(JSON.parse(successful.stdout).errorRegressions, 3);
  const failed = spawnSync(process.execPath, [cli, '--demo', '--fail-on-errors'], { encoding: 'utf8' });
  assert.equal(failed.status, 1);
  const invalid = spawnSync(process.execPath, [cli, '--demo', '--seconds', 'Infinity'], { encoding: 'utf8' });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /positive finite number/);
});

test('strict CLI rejects partial parses while returning the counts report', t => {
  const folder = mkdtempSync(join(tmpdir(), 'logwake-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const baseline = join(folder, 'baseline.log');
  const candidate = join(folder, 'candidate.log');
  writeFileSync(baseline, demo[0]);
  writeFileSync(candidate, demo[1] + '\nunsupported');
  const result = spawnSync(process.execPath, [cli, '--strict', baseline, candidate], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).candidate.skipped, 1);
});
