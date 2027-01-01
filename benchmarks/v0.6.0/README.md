# Envfold v0.6.0 live CLI benchmark

We made 196 measured CLI runs, paired off and on. The main comparison uses 96. The other 100 cover development iterations, a longer workload, and a repeat check. All use real model inference on synthetic files. Setup, diagnostics and warmups are excluded. These are small descriptive samples.

## Four original tasks

Off → on. Each pair starts two fresh CLI conversations. A hit means the hook produced at least one compact candidate. Field counts include refusals and runs where no compaction occurred.

| CLI | Pairs | Hook hits | Total tokens | Change | Mean seconds | Change | Correct fields | Perfect answers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Antigravity | 8 | 8 | 315,864 → 298,349 | -5.55% | 8.468 → 8.846 | +4.47% | 30 → 30 / 30 | 8 → 8 |
| Codex | 16 | 16 | 448,784 → 445,933 | -0.64% | 5.330 → 5.391 | +1.15% | 58 → 60 / 60 | 15 → 16 |
| Claude Code | 4 | 3 | 26,569 → 22,817 | -14.12% | 4.266 → 2.392 | -43.94% | 9 → 9 / 15 | 2 → 2 |
| Gemini CLI | 4 | 3 | 45,022 → 41,129 | -8.65% | 7.314 → 3.699 | -49.42% | 8 → 9 / 15 | 1 → 2 |
| Copilot CLI | 4 | 3 | 32,397 → 28,653 | -11.56% | 7.392 → 5.103 | -30.96% | 9 → 9 / 15 | 2 → 2 |
| Qwen Code | 4 | 2 | 40,914 → 32,437 | -20.72% | 10.977 → 4.044 | -63.16% | 6 → 6 / 15 | 1 → 1 |
| OpenCode | 4 | 4 | 33,745 → 28,451 | -15.69% | 5.814 → 2.827 | -51.38% | 10 → 12 / 15 | 1 → 2 |
| Pi | 4 | 3 | 10,043 → 6,297 | -37.30% | 2.940 → 1.287 | -56.22% | 9 → 9 / 15 | 2 → 2 |
| All | 48 | 42 | 953,338 → 904,066 | -5.17% | 6.413 → 4.884 | -23.84% | 139 → 144 / 180 | 32 → 35 |

The cloud clients got more fields right in aggregate but took slightly longer. The overall speedup came from six clients using the same local model. The median across the 48 measurements per arm was 5.67 → 5.13 seconds. The overall total weights runs equally, so clients with more repeats have more influence.

The Qwen Code log baseline took 28.085 s and used four inference requests vs three with the hook. Removing that whole pair gives -4.42% tokens, -17.24% time, 135 → 140 of 176 fields. A separate full Qwen repeat with reversed ordering gave -6.38% tokens, -28.41% time, 6 → 6 of 15 fields. The original pair stays in the table.

## Long input stress test

These two additional tasks use 132 JSON records and a log with three times as many repeated lines. One pair per task per client. These are separate from the original tasks.

| CLI | Pairs | Hook hits | Total tokens | Change | Mean seconds | Change | Correct fields | Perfect answers |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Antigravity | 2 | 2 | 83,606 → 76,002 | -9.10% | 9.850 → 8.967 | -8.96% | 6 → 8 / 8 | 1 → 2 |
| Codex | 2 | 2 | 57,184 → 54,813 | -4.15% | 5.399 → 5.856 | +8.47% | 6 → 8 / 8 | 1 → 2 |

Antigravity CLI truncated the middle of the log before invoking the hook. Before recovery, the two tasks scored 6/8 in both arms. The new hook checks the host-provided conversation and step, current output file, byte counts and preview boundaries before compacting the full command output. Codex uses a startup hint to leave more room for full-file reads. Neither integration can guarantee that every tool result is available.

## Measurement

- Antigravity 1.6.7 used Claude Sonnet 5.5 Low (`claude-sonnet-5-5-low`) with `--no-server`. Codex 0.177.3 used `gpt-6-luna` with low reasoning, read-only sandbox and ephemeral sessions. Both used project hooks in isolated test directories.
- Claude Code 2.1.358, Gemini CLI 0.74.1, Copilot CLI 1.0.129, Qwen Code 0.36.0, OpenCode 1.19.6 and Pi 1.12.0 used Qwen3-4B-Instruct-2507 Q4_K_M on a local llama.cpp server (Apple Silicon, b13887, single slot, context 32768, temperature 0, seed 42, 512-token completion cap). A local relay collected server usage and translated Gemini API messages. These results do not measure the clients' native cloud models. No GUI or Cursor inference was tested.
- Run from a fresh directory containing only the task's [sample.txt](fixtures/page/sample.txt) and an empty Git repository. Give the CLI the adjacent prompt with the [client-specific options](fixtures/cli-options.txt). Use identical permissions, system instructions and model on both sides. Enable Envfold only in the on arm. Allow the shell to read the fixture. Keep expected answers outside the test directory. Local clients got a separate warmup, with one local client running at a time. Some cloud runs overlapped local work. Caches were not flushed.
- Task order was page, log, data, markup. The first task starts off for odd repetitions and on for even repetitions, alternating by task. Long runs start off for data, then on for log. Order, startup time, network, model behavior and cache state affect time. No statistical significance is implied.
- Score the first JSON object in the final answer against [expected fields](fixtures/). Compare exact values, distinguish booleans, strings and numbers, and sort arrays before comparison. Extra keys are ignored. Invalid answers score zero. A perfect answer matches all expected fields. These tests measure extraction accuracy only. The local model sometimes declined to read the file or selected the wrong row.
- Time covers launching the CLI through process exit. Tokens include prompt context, cache reads and generated output across calls, including reported thinking where applicable. Antigravity adds cache reads to reported input. Codex already includes cached input. Local numbers use the inference server's usage fields. Models use different tokenizers. Totals are workload counts, not a billing estimate. Hook-side token counts use o200k_base and can differ.
- [runs.json](runs.json) contains the numeric measurements and pass/fail flags. It omits transcripts, account IDs, machine paths and model answers. Run `node benchmarks/v0.6.0/verify.mjs` from the repository root to recompute the totals and check the released compressor on the fixtures.

## Iterations

Each row is paired against its own off baseline. The main set includes Antigravity repetitions 5–6, Codex 5–8 and local clients' first full run (3). The other groups are kept separate so that superseded implementations and stress tests do not change the main totals.

| Group | Pairs | Off → on |
|---|---:|---|
| markup-repair | 16 | -4.70% tokens, +1.62% time, 60 → 58 of 60 fields |
| table-and-truncation | 16 | -4.80% tokens, +2.22% time, 60 → 58 of 60 fields |
| main | 48 | -5.17% tokens, -23.84% time, 139 → 144 of 180 fields |
| codex-continue-trial | 8 | +0.30% tokens, +12.44% time, 30 → 30 of 30 fields |
| long-before-recovery | 2 | -5.50% tokens, -10.96% time, 6 → 6 of 8 fields |
| long | 4 | -7.09% tokens, -2.79% time, 12 → 16 of 16 fields |
| qwen-repeat | 4 | -6.38% tokens, -28.41% time, 6 → 6 of 15 fields |

The first pass restored form markup. The second added reversible record tables and a guard for upstream truncation. Codex still missed log fields until the startup hint. A subsequent Codex trial using a different result signal increased total tokens and elapsed time, so the shipped integration keeps post-execution feedback. The longer Antigravity test prompted the current-step recovery fix.
