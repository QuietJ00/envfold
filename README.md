# Envfold

Give an AI agent a compact view of what it can see, what it can do and what changed. Shrink tool results before they reach your model. Connect through a tool wrapper, a local HTTP proxy, an SDK or MCP.

[**Open Context studio**](https://quietj00.github.io/envfold/) · [한국어](README.ko.md) · [Download](https://github.com/QuietJ00/envfold/releases/latest) · [Source schema](docs/source.schema.json) · [MIT](LICENSE)

## Install once for supported agents

Use macOS or Linux with Node.js 22.13+, npm and Git. Run the following once.

```sh
npx --yes github:QuietJ00/envfold#v0.6.0 install
```

Restart detected clients. **In Codex, review and trust the hooks once in Settings → Hooks (desktop) or `/hooks` (CLI).** Respect any other client review prompts. Then ask normally. You can switch models inside the same client without changing the integration. Codex registers [SessionStart and PostToolUse hooks](https://developers.openai.com/codex/hooks). The startup hint suggests an 8,192-token output limit for full-file shell reads to reduce upstream truncation. Models may ignore it, and uncompressed reads can cost more.

Try asking your agent to use its shell to read examples/checkout.html and identify the required checkout fields. Once a supported tool returns a long HTML page, Envfold shortens it locally before the next inference request. Only eligible tool results can be compacted.

[Eight live CLI comparisons and test inputs](benchmarks/v0.6.0/README.md) · Token counts and response times can increase on individual tasks.

| Client | Eligible results | Default user config |
|---|---|---|
| Codex (desktop, CLI) | Bash | ~/.codex/hooks.json |
| Claude Code (local) | Bash stdout, WebFetch and selected MCP text | ~/.claude/settings.json |
| Gemini CLI | Shell and web text tool results | ~/.gemini/settings.json |
| [Antigravity](https://antigravity.google/docs/hooks/?tab=ide) (App, IDE, CLI) | Commands, file reads, web and selected MCP text | ~/.gemini/config/hooks.json |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/hooks-configuration) | Successful shell, view, web and selected MCP results | ~/.copilot/hooks/envfold.json |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/) | Local shell, file, web and selected MCP text | ~/.qwen/settings.json |
| [Cursor](https://cursor.com/docs/agent/hooks) | Local MCP text only | ~/.cursor/hooks.json |
| OpenCode | bash, webfetch, websearch | ~/.config/opencode/plugins/envfold.js |
| Pi | bash text | ~/.pi/agent/extensions/envfold.js |

Preview, inspect, or remove the integration with these commands.

```sh
npx --yes github:QuietJ00/envfold#v0.6.0 install --dry-run
npx --yes github:QuietJ00/envfold#v0.6.0 status
npx --yes github:QuietJ00/envfold#v0.6.0 uninstall
```

- Use `install --all` to prepare user settings for all nine clients, even those installed later. Use `--clients codex,claude` to target a subset during installation or removal. Setup preserves unrelated entries and stops on conflicting local edits.
- Automatic mode considers complete HTML pages, formatted JSON and repeated lines of at least 512 characters and 256 tokens. It only substitutes a result when the candidate saves over 64 tokens and at least 20%. The hook keeps HTML tags and attributes, factors verified CSS sequences into ranges and may show uniform JSON records as columns and rows. Whitespace and literal formatting can change. Launch a client with `ENVFOLD_OFF=1` for raw outputs.
- Codex and Gemini CLI use post-execution feedback to replace the original result. Clients may show a blocked-result notice. Nested code-mode calls can reject the feedback. No hook authorizes, modifies or prevents execution of the underlying command. Codex may log compact results as error text. Disable automatic mode when working with sensitive output.
- When Antigravity CLI truncates a successful command, the hook can read that step’s own output.txt (up to 1 MiB) under ~/.gemini/antigravity-cli/brain. It checks the conversation, step, file and preview before using it. The compact result can include text missing from the preview. Use `ENVFOLD_RAW=1` in the command or start the client with `ENVFOLD_OFF=1` to bypass it.
- Runtime files live in `~/.envfold/auto`. A local count log records client names and token counts only, capped at about 1 MiB. Status reports configuration and rewrite counts separately. Client trust and model billing are outside those counts.
- The installer does not affect standalone ChatGPT, Claude or Gemini chat apps, browser chats or unrelated API traffic. For clients you develop, use the SDK or proxy below.

**Verify a setup**  Run `status` to check configuration and runtime files. After trying the sample task, check that the compact result count increases. Each host controls trust. Antigravity surfaces share one global file, separate from Gemini CLI. Rerun the install command to update an older release.

**Other hosts**  If a tool runner can send results through a standard input/output program, register `envfold filter` once. Send one result per invocation. Binary data, inputs larger than 1 MiB and low-savings results pass through unchanged. Try `node src/cli.js filter < examples/checkout.html` from a checkout.

![Context studio showing 378 input tokens and 125 output tokens for a checkout page](docs/studio.png)

## Connect once, keep your model

Envfold sits between a tool and the next inference request. A user asks the agent a normal question. The app runs its tools, Envfold shortens eligible observations locally and the model receives the result. No extra inference step. Choose one integration below.

```sh
npm install github:QuietJ00/envfold#v0.6.0
```

### Wrap any text tool

The tool can feed a hosted, local or private model. Register the wrapped function in your existing agent.

```js
import { wrapTool } from 'envfold/agent'
import { readFile } from 'node:fs/promises'

const readPage = wrapTool(() => readFile('examples/checkout.html', 'utf8'), {
  budget: 768,
  onReport: ({before, after}) => console.log({before, after})
})
console.log(await readPage())
```

Use `compactToolResult(text, options)` for one string. The wrapper supports synchronous functions and promises. Non-string results pass through unchanged.

### Route an existing app through the local proxy

This works across languages when the client accepts a configurable API base URL. For example, with a local Ollama service running on port 11434, start this relay and set the app's host to `http://127.0.0.1:4318`. Keep the existing model ID, paths, request format and tool loop.

```sh
npx envfold proxy --upstream http://127.0.0.1:11434 --stats
```

For cloud services use the provider's HTTPS origin, such as `https://api.anthropic.com`. Use the client to supply credentials and preserve the API path, including any version segment. The relay forwards credentials to the configured origin. Only use a trusted destination. It binds to IPv4 loopback, accepts local non-browser clients, GET and uncompressed JSON POST up to 16 MiB, and streams responses including SSE. It does not follow redirects. Signed payloads, gRPC, WebSockets and browser requests need another integration. Use the SDK before signing when required.

### Match a private protocol

Model names are never used to decide which tool results to compress. For unknown JSON layouts, specify text paths once. A star matches elements in an array. Repeat `--field` for multiple fields. Explicit fields replace automatic selection. Unmatched fields are left alone. Choose only fields that hold tool output.

```sh
npx envfold proxy --upstream http://127.0.0.1:8000 --field 'events.*.observation'
npx envfold optimize --field 'events.*.observation' < request.json
```

### Wrap an SDK

```js
import { withEnvfold } from 'envfold/agent'

export function connect(client) {
  return withEnvfold(client, {budget: 768})
}

export function connectPrivate(client) {
  return withEnvfold(client, {
    methods: ['inference.send'],
    fields: ['events.*.observation']
  })
}
```

For a custom transport, call `optimizeRequest(body, options)` before serialization. For arbitrary nesting, pass a pure `transform(body, compact)` callback that returns a new request. Unknown schemas pass through by default.

| Automatic detection | Tool payload |
| --- | --- |
| Chat Completions, Ollama chat | tool and function message text |
| Responses | function_call_output.output text |
| Anthropic Messages | tool_result content, excluding flagged errors |
| Gemini generateContent | functionResponse.response.output text or JSON |
| Converse-shaped JSON | toolResult.content text before signing |

The default minimum is 128 o200k_base tokens per result. The budget targets each replacement. Small, unreadable or non-shrinking results pass through. Supply a synchronous `count(text)` in the SDK to verify savings with another tokenizer. Candidate selection still uses o200k_base. These are estimates, separate from provider billing.

Compression can lose detail. Preserve original tool results when exact text, selectors or IDs matter. Envfold leaves execution and approvals to your host. Closed chat sites require an integration they expose. [SDK fixtures](test/agent.test.js) and [proxy tests](test/universal.test.js) use local HTTP servers.

### Ask directly

```sh
npx envfold ask "Which fields are required?" --source ./examples/checkout.html --dry-run
npx envfold ask "Which fields are required?" --source ./examples/checkout.html --provider ollama --model "$MY_MODEL"
npx envfold ask "Which fields are required?" --source ./examples/checkout.html --endpoint http://127.0.0.1:8000/v1/chat/completions --model "$MY_MODEL"
```

Set MY_MODEL to a model served by your endpoint. Presets include openai, gemini, anthropic, ollama and chat. ENVFOLD_SOURCE, ENVFOLD_MODEL, ENVFOLD_PROVIDER and ENVFOLD_ENDPOINT can supply defaults. Use OPENAI_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY for the respective cloud SDK. The chat and Ollama transports send ENVFOLD_API_KEY as a bearer token if set. For any other inference protocol supply `--provider ./examples/provider.mjs` with a trusted [local module](examples/provider.mjs) exporting build and run. Even dry-run executes the module's build function.

Without dry-run the question and selected observations go to the provider and may incur API charges. The ask command answers questions without executing actions. On the checkout fixture the middleware reduces the tool payload from 378 to 129 o200k_base tokens including its marker. This excludes the rest of the request and says nothing about live model quality or latency.

## Try it

Use Node.js 22.13+ and npm. The browser demo also works by opening the release HTML file directly. No model, telemetry or API key required.

```sh
npm install -g github:QuietJ00/envfold#v0.6.0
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

Install locally with `npm install github:QuietJ00/envfold#v0.6.0`. Import from `envfold/core` for bundlers in the browser.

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
