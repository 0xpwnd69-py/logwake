# Logwake

Compare two Android log captures and see which failures appeared, grew more frequent, or went away. Logwake is for developers checking a device workflow after a change, including runs captured hours apart.

[Open the browser workspace](https://0xpwnd69-py.github.io/logwake/)

## Compare a run

Open the workspace to explore two synthetic captures, or choose your own baseline and candidate files. If both runs logged the same scenario marker, enter its exact text under **Start at message**. Logwake aligns at its first occurrence in each capture. You can limit the comparison to the same number of seconds after that point.

Capture logs with Android platform tools against a device you manage. Start the existing scenario before dumping the buffer.

```sh
adb logcat -d -v threadtime > baseline.log
# Repeat the scenario with the candidate build, then save the second capture.
adb logcat -d -v threadtime > candidate.log
```

The captures may contain earlier runs from the same buffer. Use separate captures or a marker unique to the scenario run in each file.

## Run from the CLI

Requires Node.js 22 or later. No dependency installation is needed.

```sh
npm run demo
node cli.mjs --anchor scenario_start --seconds 30 --strict --fail-on-errors baseline.log candidate.log > report.json
```

| Exit | Meaning |
| --- | --- |
| `0` | The comparison completed. |
| `1` | A new or increased error, fatal, or assert group was found with `--fail-on-errors`. |
| `2` | Input or arguments were invalid, or `--strict` found unsupported lines. |

The browser and CLI accept Logcat `threadtime` and `time` in UTF-8 or BOM-marked UTF-16, including captures written by Windows PowerShell. Each capture is limited to 5 MiB and 40,000 parsed events. Unsupported lines are counted. Inspect the counts before trusting a partial comparison. For a regression gate, use `--strict` so unsupported lines cause a failed run.

## What the comparison means

An event group is defined by severity, tag, and message. Logwake collapses whitespace and normalizes unquoted fields such as `request_id=abc-123`, `trace-id=abc-123`, and `session_id=abc-123`. Other numeric values are kept. The timeline bins warnings and errors from both runs against the same elapsed-time axis.

Different run lengths and device clocks can affect counts. A group marked **Resolved** is absent from the candidate window. A group marked **Increased** occurred more often in that window. Noise in the inputs and differences in capture length can produce changes. The comparison treats month-and-day timestamps as local time labels and can infer a New Year's rollover within a short capture. It has no time-zone data.

## Data handling

The web workspace reads selected files in a browser worker. It does not send or persist their contents. The JSON export omits log text, tags, file names, anchor text, and wall-clock timestamps. It retains counts and relative line and time positions. File names and log text are visible on screen while investigating.

## Develop

```sh
npm test
python -m http.server 8080 --bind 127.0.0.1
```

Visit `http://127.0.0.1:8080`. The browser UI and CLI share the parser, comparison engine, and versioned report format in `core.mjs`. Browser parsing runs in `worker.mjs`. The CLI and browser perform their own file I/O and call the same engine.

Android Studio's Logcat supports live filtering and split views. Perfetto imports Logcat for correlation with other trace data. Logwake focuses on baseline and candidate event-count deltas, with the same comparison available in a browser and as a CI command. [Android Studio Logcat](https://developer.android.com/studio/debug/logcat) · [Perfetto external trace formats](https://perfetto.dev/docs/getting-started/other-formats)

MIT licensed.
