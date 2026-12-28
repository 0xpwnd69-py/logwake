import { compareCaptures, decodeCapture, MAX_CAPTURE_BYTES, parseCapture } from './core.mjs';
import { demo } from './sample.mjs';

async function openCapture(file, label) {
  if (!file || file.size > MAX_CAPTURE_BYTES) {
    throw new Error(`${label} needs a log file no larger than 5 MiB.`);
  }
  return decodeCapture(new Uint8Array(await file.arrayBuffer()), label);
}

self.addEventListener('message', async ({ data }) => {
  try {
    const text = data.sample ? demo : await Promise.all([
      openCapture(data.baseline, 'Baseline'), openCapture(data.candidate, 'Candidate'),
    ]);
    const baseline = parseCapture(text[0], 'Baseline');
    const candidate = parseCapture(text[1], 'Candidate');
    self.postMessage({ comparison: compareCaptures(baseline, candidate, data.options) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
});
