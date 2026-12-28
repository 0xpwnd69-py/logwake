#!/usr/bin/env node
import { open } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { CaptureError, MAX_CAPTURE_BYTES, compareCaptures, decodeCapture, makeReport, parseCapture } from './core.mjs';
import { demo } from './sample.mjs';

const usage = `Usage: node cli.mjs [--anchor TEXT] [--seconds N] [--strict] [--fail-on-errors] BASELINE CANDIDATE
       node cli.mjs --demo [--anchor TEXT] [--seconds N] [--fail-on-errors]

Writes a JSON comparison to stdout without log text, tags or file names.
Exit status: 0 completed, 1 error regression with --fail-on-errors, 2 invalid input.`;

async function readCapture(path) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_CAPTURE_BYTES) {
      throw new CaptureError('Each capture must be a regular file no larger than 5 MiB.');
    }
    const buffer = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== info.size) throw new CaptureError('A capture changed size while it was read. Retry with a stable file.');
    return decodeCapture(buffer.subarray(0, size));
  } finally {
    await file.close();
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      anchor: { type: 'string' },
      seconds: { type: 'string' },
      'fail-on-errors': { type: 'boolean' },
      strict: { type: 'boolean' },
      demo: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(usage);
  } else {
    if (positionals.length !== (values.demo ? 0 : 2)) {
      throw new CaptureError('Supply two capture files or use --demo.');
    }
    const windowMs = values.seconds === undefined ? Infinity : Number(values.seconds) * 1000;
    if (values.seconds !== undefined && (!Number.isFinite(windowMs) || windowMs <= 0)) {
      throw new CaptureError('--seconds expects a positive finite number.');
    }
    const text = values.demo ? demo : await Promise.all(positionals.map(readCapture));
    const comparison = compareCaptures(parseCapture(text[0], 'Baseline'), parseCapture(text[1], 'Candidate'), {
      anchor: values.anchor,
      windowMs,
    });
    console.log(JSON.stringify(makeReport(comparison), null, 2));
    if (values.strict && (comparison.baseline.skipped || comparison.candidate.skipped)) {
      console.error('Strict mode found unsupported input lines. See the counts in the report.');
      process.exitCode = 2;
    } else if (values['fail-on-errors'] && comparison.errorRegressions) {
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(error instanceof CaptureError ? error.message : error.code?.startsWith('ERR_PARSE_ARGS')
    ? error.message : 'Could not read the two capture files.');
  process.exitCode = 2;
}
