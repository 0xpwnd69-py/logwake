import { makeReport } from './core.mjs';

const byId = id => document.getElementById(id);
const levels = { V: 'Verbose', D: 'Debug', I: 'Info', W: 'Warning', E: 'Error', F: 'Fatal', A: 'Assert' };
const outcomes = { new: 'New', increased: 'Increased', resolved: 'Resolved', decreased: 'Decreased', unchanged: 'Unchanged' };
const pageSize = 10;
const number = new Intl.NumberFormat();
let results = null;
let page = 0;
let worker;
let seededAnchor = false;

function element(tag, label, className) {
  const node = document.createElement(tag);
  if (label !== undefined) node.textContent = label;
  if (className) node.className = className;
  return node;
}

function write(id, value) {
  byId(id).textContent = value;
}

function seconds(ms) {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(ms / 1000)} s`;
}

function evidence(point) {
  return point ? `line ${number.format(point.line)} · +${seconds(point.elapsed)}` : 'No matching event';
}

function rowFor(group, index) {
  const row = element('tr');
  const show = element('button');
  show.type = 'button';
  show.setAttribute('aria-expanded', 'false');
  show.append(element('span', group.tag || '(untagged)', 'tag'), element('span', group.message || '(empty message)', 'message'));
  const signal = element('td', undefined, 'signal');
  signal.append(show);
  const tone = 'EFA'.includes(group.level) ? 'error' : group.level === 'W' ? 'warning' : '';
  const sign = group.delta > 0 ? '+' : '';
  const deltaClass = group.delta > 0 ? 'regression' : group.delta < 0 ? 'improvement' : '';
  row.append(
    signal, element('td', levels[group.level], `severity ${tone}`),
    element('td', number.format(group.baseline), 'numeric'),
    element('td', number.format(group.candidate), 'numeric'),
    element('td', `${outcomes[group.status]} ${sign}${number.format(group.delta)}`, `numeric delta ${deltaClass}`),
  );
  const detail = element('tr', undefined, 'detail');
  detail.hidden = true;
  detail.id = `evidence-${index}`;
  const cell = element('td');
  cell.colSpan = 5;
  cell.append(element('div', `Baseline · ${evidence(group.firstBaseline)}`), element('div', `Candidate · ${evidence(group.firstCandidate)}`));
  detail.append(cell);
  show.setAttribute('aria-controls', detail.id);
  show.addEventListener('click', () => {
    detail.hidden = !detail.hidden;
    show.setAttribute('aria-expanded', String(!detail.hidden));
  });
  return [row, detail];
}

function renderRows() {
  const change = byId('change').value;
  const query = byId('search').value.trim().toLowerCase();
  const matching = results.groups.filter(group => {
    if (change === 'changed' && group.delta === 0) return false;
    if (change === 'regression' && group.delta <= 0) return false;
    if (change === 'resolved' && group.status !== 'resolved') return false;
    return !query || group.tag.toLowerCase().includes(query) || group.message.toLowerCase().includes(query);
  });
  page = Math.min(page, Math.max(0, Math.ceil(matching.length / pageSize) - 1));
  const start = page * pageSize;
  const visible = matching.slice(start, start + pageSize);
  const table = byId('signals-body');
  table.replaceChildren(...visible.flatMap((group, index) => rowFor(group, index)));
  if (visible.length === 0) {
    const empty = element('tr');
    const cell = element('td', 'No event groups match these filters.');
    cell.colSpan = 5;
    empty.append(cell);
    table.append(empty);
  }
  write('page-info', visible.length ? `${number.format(start + 1)}–${number.format(start + visible.length)} of ${number.format(matching.length)} groups` : '0 groups');
  byId('previous').disabled = page === 0;
  byId('next').disabled = start + pageSize >= matching.length;
}

function renderTimeline(comparison) {
  const peak = Math.max(1, ...comparison.timeline.flatMap(point => [point.baseline, point.candidate]));
  const baseline = comparison.timeline.reduce((total, point) => total + point.baseline, 0);
  const candidate = comparison.timeline.reduce((total, point) => total + point.candidate, 0);
  write('timeline-summary', `${number.format(baseline)} baseline · ${number.format(candidate)} candidate · ${seconds(comparison.bucketMs)} per interval`);
  write('axis-end', seconds(comparison.bucketMs * comparison.timeline.length));
  byId('chart').replaceChildren(...comparison.timeline.map((point, index) => {
    const bucket = element('div', undefined, 'bucket');
    bucket.title = `+${seconds(index * comparison.bucketMs)} · ${point.baseline} baseline, ${point.candidate} candidate`;
    for (const side of ['baseline', 'candidate']) {
      const bar = element('div', undefined, `bar ${side}${point[side] ? '' : ' empty'}`);
      bar.style.height = `${(point[side] / peak) * 100}%`;
      bucket.append(bar);
    }
    return bucket;
  }));
}

function render(comparison, sample, options) {
  results = comparison;
  const source = sample ? 'Sample captures' : 'Your captures';
  const alignment = options.anchor ? 'Aligned at the first matching message' : 'Aligned at the first event';
  const window = options.windowMs === Infinity ? '' : ` · ${seconds(options.windowMs)} window`;
  write('scope', `${source} · ${alignment}${window}`);
  write('regressions', number.format(comparison.errorRegressions));
  write('resolved', number.format(comparison.resolved));
  write('events', number.format(comparison.baseline.events + comparison.candidate.events));
  write('event-breakdown', `${number.format(comparison.baseline.events)} baseline · ${number.format(comparison.candidate.events)} candidate`);
  renderTimeline(comparison);
  byId('change').value = 'changed';
  byId('search').value = '';
  page = 0;
  renderRows();
  byId('results').hidden = false;
  const skipped = comparison.baseline.skipped + comparison.candidate.skipped;
  setStatus(skipped
    ? `Comparison ready. Skipped ${comparison.baseline.skipped} baseline and ${comparison.candidate.skipped} candidate input lines.`
    : 'Comparison ready.');
}

function setStatus(message, error = false) {
  write('status', message);
  byId('status').classList.toggle('error', error);
}

function compare(sample) {
  worker?.terminate();
  const anchor = byId('anchor').value.trim();
  const windowMs = byId('seconds').value === '' ? Infinity : byId('seconds').valueAsNumber * 1000;
  const options = { anchor, windowMs };
  byId('results').hidden = true;
  results = null;
  setStatus('Comparing captures…');
  let current;
  try {
    current = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  } catch {
    worker = undefined;
    setStatus('The comparison worker could not start. Open Logwake through a web server.', true);
    return;
  }
  worker = current;
  function finish(callback) {
    if (worker !== current) return;
    current.terminate();
    worker = undefined;
    callback();
  }
  current.addEventListener('message', ({ data }) => finish(() => {
    if (data.error) setStatus(data.error, true);
    else render(data.comparison, sample, options);
  }));
  current.addEventListener('error', () => finish(() => setStatus('The comparison worker could not start. Open Logwake through a web server.', true)));
  current.postMessage({
    sample,
    options,
    baseline: byId('baseline').files[0],
    candidate: byId('candidate').files[0],
  });
}

function loadDemo() {
  byId('anchor').value = 'scenario_start';
  byId('seconds').value = '';
  seededAnchor = true;
  compare(true);
}

function saveReport() {
  if (!results) return;
  const data = JSON.stringify(makeReport(results), null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = 'logwake-report.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

byId('capture').addEventListener('submit', event => {
  event.preventDefault();
  compare(false);
});
for (const id of ['baseline', 'candidate']) {
  byId(id).addEventListener('change', () => {
    if (seededAnchor) byId('anchor').value = '';
    seededAnchor = false;
    byId('compare').disabled = !(byId('baseline').files.length && byId('candidate').files.length);
  });
}
byId('anchor').addEventListener('input', () => { seededAnchor = false; });
byId('demo').addEventListener('click', loadDemo);
byId('export').addEventListener('click', saveReport);
for (const id of ['search', 'change']) {
  byId(id).addEventListener('input', () => { page = 0; renderRows(); });
}
byId('previous').addEventListener('click', () => { page--; renderRows(); });
byId('next').addEventListener('click', () => { page++; renderRows(); });
loadDemo();
