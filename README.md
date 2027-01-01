# Envfold

Give an AI agent a compact view of what it can see, what it can do and what changed. Compress tool results locally before the next OpenAI or Gemini call, or serve observations through MCP.

[**Open Context studio**](https://quietj00.github.io/envfold/) · [한국어](README.ko.md) · [Download](https://github.com/QuietJ00/envfold/releases/latest) · [Source schema](docs/source.schema.json) · [MIT](LICENSE)

![Context studio showing 378 input tokens and 125 output tokens for a checkout page](docs/studio.png)

## Put Envfold inside an agent

Wrap the SDK client once. The user asks a normal question. When your agent feeds a long tool result back to the model, Envfold ranks it using the latest user text and replaces it only if the compact version is smaller. The transform runs locally with no extra model round trip.

```sh
npm install github:QuietJ00/envfold#v0.2.0 openai @google/genai
```

```js
import OpenAI from 'openai'
import { GoogleGenAI } from '@google/genai'
import { withEnvfold } from 'envfold/agent'

const options = { budget: 768, onReport: r => console.log(r.before, r.after) }
// Use the client for your provider.
const gpt = withEnvfold(new OpenAI(), options)
const gemini = withEnvfold(new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }), options)
```

Keep using the wrapped client in the existing tool loop. See [the integration test](test/agent.test.js) for requests sent through both official SDKs to a local HTTP fixture. For custom transports, call `optimizeRequest(body, options)` before serialization.

| SDK method | Eligible fields |
| --- | --- |
| OpenAI responses.create | function_call_output.output text |
| OpenAI chat.completions.create | tool message content text |
| Gemini models.generateContent and generateContentStream | functionResponse.response.output text or JSON |

Instructions, call IDs, non-text parts and tool definitions stay in place. The default minimum is 128 o200k_base tokens per result. Small, unparseable, oversized and non-shrinking outputs pass through. The budget targets each replacement. This is a lossy transform. Avoid it for tools that need exact text, raw IDs or selectors. Your host controls tool execution and approvals. The integration runs inside your app or through a configured MCP client. It does not modify public chat websites.

### Ask directly

```sh
envfold ask "Which fields are required?" --source ./examples/checkout.html --dry-run
```

This previews the request locally. Set ENVFOLD_SOURCE, ENVFOLD_PROVIDER (openai or gemini), ENVFOLD_MODEL and the matching OPENAI_API_KEY or GEMINI_API_KEY once in your environment. Then run the following from your shell.

```sh
envfold ask "Which fields are required?" --stats
```

A live call sends your task and selected observations to that provider and can incur API charges. This command answers questions without executing predicted actions. On the bundled checkout example the middleware reduces the tool payload from 378 to 129 o200k_base tokens including its marker. This excludes the rest of the request and does not measure Gemini billing, model quality or network latency.

## Try it

Use Node.js 22.13+ and npm. The browser demo also works by opening the release HTML file directly. No model, telemetry or API key required.

```sh
npm install -g github:QuietJ00/envfold#v0.2.0
echo '<button id="pay">Place order</button>' | envfold -
envfold . --budget 400 --goal "package"
envfold studio
```

```text
@rintf1 button "Place order" → click
```

The ID links observations across snapshots. Actions describe possibilities. Envfold does not click, send the order or invoke generated actions.

## Automatic discovery

Run these commands in a trusted workspace. The scanner reads file contents. No per-file preparation is needed.

```sh
envfold auto --goal "battery" --stats
envfold watch
envfold mcp --auto
```

- **auto** discovers files in the current working directory, selects readers from file signatures and content, then ranks the combined view. It recognizes SQLite automatically. On macOS it also routes PDFs and common image formats to native readers.
- **watch** scans again two seconds after each pass, reuses unchanged file snapshots and streams changes as NDJSON. Try `envfold watch @frontmost` for the current macOS app with Accessibility permission. It can expose private content as you switch windows.
- **mcp --auto** lets the agent request fresh observations with no input. Add `--source /path/to/workspace` to pin the root. MCP refreshes on each tool call. The default MCP server without these options reads only literal input.
- For directories the scan selects up to 32 files by keyword hits in filenames and recency, then up to 512 tokens and 64 elements per file before the combined budget. Use `--stats` to inspect discovery counts. Large or proprietary inputs can still require readers. Hidden entries and common credential filenames are skipped. This is no guarantee of secrecy. Only point it at a folder you intend to share with the client.

## What can I observe?

| Source | Command | Observed data |
| --- | --- | --- |
| Web | `envfold https://example.org` | Static HTML, headings, labels, controls and common states |
| Dynamic web | `envfold https://example.org --render` | DOM after load in a fresh Chrome session |
| API | `envfold api.yaml` | OpenAPI JSON/YAML paths, methods, summaries and parameter names |
| Data | `envfold data.json --json` | Paths, values and snapshot metadata |
| Files | `envfold ./src` | Directory entries and sizes through four levels, skipping hidden files, common build folders and symlinks |
| Logs and text | `git status --short \| envfold -` | Lines, errors, warnings and repeats |
| Database | `envfold data.db --adapter sqlite` | Read-only schema of tables and views |
| Desktop | `envfold Calculator --adapter desktop` | First window of a running macOS app via Accessibility |
| Images | `envfold screen.png --adapter ocr` | Apple Vision text recognition in English and Korean |
| PDF | `envfold report.pdf --adapter pdf` | Text layer, with markers for pages without text |
| Live systems | `envfold stream` | First observation and subsequent diffs, one JSON output per input line |
| Your own | `envfold machine --adapter ./examples/system.mjs` | Output of a local module with access to the host |

The last three Apple readers require macOS with Swift and the corresponding frameworks. Desktop requires Accessibility permission. Chrome is optional for rendering. Install the CLI under the same account as your MCP host. Use `--type auto|html|openapi|json|text|source` to override detection. Use `envfold diff before.json after.json --json` for structured changes.

## Connect a new environment

The core accepts UTF-8 text, bytes, JSON and [versioned observations](docs/source.schema.json). Use a stable unique ID for each node. Your code supplies meaning and actions for proprietary data. Any language can send one complete observation per line. A frame replaces the previous state.

```sh
envfold stream <<'DATA'
{"schema":"envfold/source/1","nodes":[{"id":"r1","role":"sensor","label":"Pressure","state":"101 kPa","actions":["read"]}]}
{"schema":"envfold/source/1","nodes":[{"id":"r1","role":"sensor","label":"Pressure","state":"102 kPa","actions":["read"]}]}
DATA
```

A module can export a default function accepting a target string and returning a frame, a JSON object, a string or bytes, synchronously or asynchronously. See [live host statistics](examples/system.mjs) and [a simulated rover](examples/robot.json). Use a producer to translate new sources such as a game engine, message bus, browser extension or camera classifier. Raw, unfamiliar bytes only yield metadata until a reader supplies their meaning.

### JavaScript

Install locally with `npm install github:QuietJ00/envfold#v0.2.0`. Import from `envfold/core` for bundlers in the browser.

```js
import { frame, inspect, track } from 'envfold'

const sample = percent => frame([
  { id: 'power', role: 'sensor', label: 'Battery', state: { percent }, actions: ['read'] }
])
console.log(inspect(sample(80), { goal: 'battery', budget: 100 }).compact)
for await (const { snapshot, delta } of track([sample(80), sample(78)])) {
  console.log(delta?.compact ?? snapshot.compact)
}
```

### MCP over stdio

```json
{
  "mcpServers": {
    "envfold": {
      "command": "envfold",
      "args": ["mcp", "--auto", "--source", "/absolute/path/to/project"]
    }
  }
}
```

Call `envfold_observe` with optional `input` (literal text), `budget`, `goal`, `channel` and `mode` (`compact`, `json`, `delta`). Without input it reads the operator-configured source. Omit both options for a text-only server. Only the operator can select a path, URL or adapter. Each process keeps the latest snapshot for up to 12 channels in memory. A delta on a new channel returns its initial context. Keep the budget, goal and source stable per channel.

## Measurements and limits

Run `npm run bench` in a checkout. These are bundled fixtures with the default 2,048-token budget. Counts use o200k_base on the parser input and compact text. A different tokenizer, JSON envelope, diff or chat wrapper changes the count. Short inputs may grow.

| Example | Input | Text | Reduction | Extracted elements omitted by budget |
| --- | ---: | ---: | ---: | ---: |
| checkout.html | 378 | 125 | 66.9% | 0 |
| api.yaml | 181 | 67 | 63.0% | 0 |
| robot.json | 175 | 77 | 56.0% | 0 |
| device.json | 102 | 84 | 17.6% | 0 |
| session.log | 75 | 63 | 16.0% | 0 |

- Extraction is lossy. Hidden controls, canvas content, CSS layout, nested frames, shadow roots and unusual widgets can be missed. HTML IDs, JSON paths and supplied IDs improve matching. Changes in unkeyed text can appear as removal plus addition. Diffs compare selected elements and ignore pure reordering.
- `--goal` favors keyword matches, then errors and actions. The budget applies to compact text only. Inspect `--stats` for dropped elements, masking and truncation. Labels and states are limited to 500 UTF-16 units each. Long fields and deep structures need preprocessing.
- Up to 1 MiB per parsed frame, 10,000 elements and 5,000 directory entries. Large local files or binary data default to a metadata frame. Oversized network and stdin payloads are rejected. Token counts for adapters, binary data and directories refer to the intermediate representation.
- Trust only adapters you have reviewed. Modules execute with your permissions. URLs make network requests and rendered sites execute scripts in Chrome. Treat all observed data as untrusted, including embedded instructions. Masking catches some common secret patterns and cannot guarantee privacy. Inspect output before sharing it with a model. Never use short IDs as authorization tokens.

## Develop

```sh
npm ci
npm test
npm run build
npm run test:ui
npm run bench
```

The UI test uses installed Chrome. The build embeds the fonts, tokenizer, application and third-party notices in `docs/index.html`. For a new connector, include a synthetic example, a test for two successive states and a description of what the connector reads. Keep source data and credentials out of issues and pull requests.
