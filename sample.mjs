function session(clock, rows) {
  return rows.map(([offset, level, tag, message]) =>
    `11-18 ${clock}:${String(offset).padStart(2, '0')}.000  2261  2267 ${level} ${tag.padEnd(14)}: ${message}`
  ).join('\n');
}

export const demo = [
  session('09:14', [
    [0, 'I', 'Capture', 'scenario_start boot_resume'],
    [1, 'I', 'Launch', 'Restoring workspace'],
    [2, 'W', 'Catalog', 'Using cached index'],
    [3, 'I', 'Network', 'Connected'],
    [4, 'E', 'SyncEngine', 'Request deadline exceeded request_id=base-1'],
    [5, 'I', 'Render', 'First frame'],
    [6, 'W', 'Cache', 'Evicted stale entry'],
    [8, 'E', 'Storage', 'Legacy index unreadable'],
    [9, 'I', 'Capture', 'scenario_end'],
  ]),
  session('12:47', [
    [0, 'I', 'Capture', 'scenario_start boot_resume'],
    [1, 'I', 'Launch', 'Restoring workspace'],
    [2, 'W', 'Catalog', 'Using cached index'],
    [3, 'E', 'SyncEngine', 'Request deadline exceeded request_id=candidate-1'],
    [4, 'E', 'SyncEngine', 'Request deadline exceeded request_id=candidate-2'],
    [5, 'W', 'Catalog', 'Using cached index'],
    [6, 'E', 'Render', 'Surface detached before first frame'],
    [7, 'E', 'SyncEngine', 'Request deadline exceeded request_id=candidate-3'],
    [9, 'F', 'FrameLoop', 'Frame producer stopped'],
    [10, 'I', 'Capture', 'scenario_end'],
  ]),
];
