# Envfold

AI가 읽을 수 있도록 여러 환경의 상태, 가능한 행동, 변경점을 텍스트와 JSON으로 정리합니다. 모델 호출 없이 로컬에서 실행됩니다.

[**웹에서 사용하기**](https://quietj00.github.io/envfold/) · [다운로드](https://github.com/QuietJ00/envfold/releases/latest) · [표준 입력 규격](docs/source.schema.json) · [English](README.md)

## 한 번 설치하고 평소처럼 요청하기

macOS 또는 Linux에서 Node.js 22.13 이상, npm과 Git이 필요합니다. 터미널에서 한 번 실행하세요.

```sh
npx --yes github:QuietJ00/envfold#v0.6.0 install
```

설치된 클라이언트를 찾아 사용자 설정에 로컬 훅 또는 플러그인을 등록합니다. 앱을 다시 여세요. **Codex는 데스크톱의 설정 → Hooks 또는 CLI의 `/hooks`에서 새 훅을 검토하고 한 번 신뢰해야 합니다.** 다른 앱도 승인 요청이 표시되면 확인하세요. 이후에는 평소처럼 질문하면 됩니다. 모델을 바꿔도 같은 클라이언트의 연결은 유지됩니다. Codex에는 [세션 시작과 도구 실행 후 훅](https://developers.openai.com/codex/hooks)이 등록됩니다. 전체 파일을 읽을 때 출력이 먼저 잘리지 않도록 모델에 8,192토큰 한도를 권합니다. 모델이 따르지 않거나 압축 대상이 아닌 파일에서 사용량이 늘 수 있습니다.

예를 들어 결제 페이지가 있는 폴더에서 “터미널로 checkout.html을 읽고 결제에 필요한 항목을 알려 줘”라고 요청하세요. 지원하는 도구가 긴 HTML을 반환하면 모델에 전달하기 전에 압축합니다. 도구를 쓰지 않은 대화에는 압축할 결과가 없습니다.

[실제 CLI 8종 비교와 테스트 입력](benchmarks/v0.6.0/README.md) · 토큰과 응답 시간은 모델과 작업에 따라 늘어날 수도 있습니다.

| 클라이언트 | 자동 적용 대상 | 사용자 설정 위치 |
|---|---|---|
| Codex (desktop, CLI) | Bash 결과 | ~/.codex/hooks.json |
| Claude Code (local) | Bash 표준 출력, WebFetch, 일부 MCP 텍스트 | ~/.claude/settings.json |
| Gemini CLI | 셸과 웹 도구 등의 문자열 결과 | ~/.gemini/settings.json |
| [Antigravity](https://antigravity.google/docs/hooks/?tab=ide) (App, IDE, CLI) | 명령 실행, 파일 읽기, 웹 및 일부 MCP 텍스트 | ~/.gemini/config/hooks.json |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/hooks-configuration) | 셸, 파일 보기, 웹 등 성공한 텍스트 결과 | ~/.copilot/hooks/envfold.json |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/) | 로컬 셸, 파일, 웹 등의 텍스트 결과 | ~/.qwen/settings.json |
| [Cursor](https://cursor.com/docs/agent/hooks) | 로컬 MCP 텍스트만 지원 | ~/.cursor/hooks.json |
| OpenCode | bash, webfetch, websearch | ~/.config/opencode/plugins/envfold.js |
| Pi | bash 텍스트 결과 | ~/.pi/agent/extensions/envfold.js |

설치 전 대상 확인, 상태 확인, 제거 명령입니다.

```sh
npx --yes github:QuietJ00/envfold#v0.6.0 install --dry-run
npx --yes github:QuietJ00/envfold#v0.6.0 status
npx --yes github:QuietJ00/envfold#v0.6.0 uninstall
```

- `install --all`은 설치 여부와 무관하게 지원하는 아홉 도구의 설정을 준비합니다. `install --clients codex,claude`처럼 선택할 수도 있습니다. 제거도 `--clients`를 지원합니다. 수정한 등록 항목은 덮어쓰지 않습니다.
- 자동 모드는 512자 및 256토큰 이상인 결과 중 전체 HTML 문서, 들여쓰기 된 JSON, 반복 로그를 처리합니다. 최소 20% 줄어들고 64토큰 넘게 절약되는 경우에만 교체합니다. HTML 태그와 속성을 보존하고 규칙적으로 반복되는 CSS는 범위로 표시합니다. 동일한 구조의 JSON 레코드는 열 이름과 행으로 표현할 수 있습니다. 공백이나 원문 표기가 달라질 수 있습니다. 코드 원문을 확인하려면 앱을 `ENVFOLD_OFF=1` 환경 변수와 함께 시작하세요.
- Codex와 Gemini CLI는 완료된 도구의 원문을 훅 피드백으로 대체합니다. 클라이언트에 따라 차단 메시지가 표시되거나 코드 모드에서 중첩 호출이 실패할 수 있습니다. 도구 실행이나 권한 요청을 사전에 차단하지 않습니다. Codex에서는 압축 결과가 오류 로그에 표시될 수 있으므로 민감한 원문을 다룰 때는 자동 모드를 끄세요.
- Antigravity CLI가 성공한 명령 결과를 자르면 훅이 ~/.gemini/antigravity-cli/brain 아래에서 같은 대화와 실행 단계의 output.txt를 최대 1 MiB까지 읽습니다. 경로와 미리보기 양끝을 대조한 뒤 압축하므로 미리보기에 없던 내용이 모델에 전달될 수 있습니다. 명령에 `ENVFOLD_RAW=1`을 붙이거나 `ENVFOLD_OFF=1`로 앱을 시작하면 건너뜁니다.
- 실행 파일은 `~/.envfold/auto`에 있습니다. 로컬 통계 파일은 클라이언트 이름, 교체 전후 토큰 수만 최대 약 1 MiB까지 기록합니다. `status`의 configured는 등록 상태입니다. 실제 교체 횟수는 별도로 표시되며 제공자 과금액을 뜻하지 않습니다.
- 일반 웹 채팅과 별도 ChatGPT, Claude, Gemini 데스크톱 앱, 임의의 API 프로그램에는 자동 적용되지 않습니다. 앱이 공식적으로 제공하는 연결 지점이 필요합니다. 아래 프록시나 SDK는 직접 운영하는 앱용입니다.

**적용 여부 확인**  `status`에서 설정과 실행 파일이 일치하는지 확인하세요. 실제 압축은 앱에서 위 예시를 실행한 뒤 `compact results`가 증가하는지 확인할 수 있습니다. 훅 실행 허용 여부는 각 앱에서 관리합니다. Antigravity는 세 앱이 같은 전역 파일을 사용합니다. Gemini CLI와는 별개로 등록됩니다. 이전 버전은 같은 설치 명령을 다시 실행하면 갱신됩니다.

**목록에 없는 도구**  도구 결과를 표준 입력으로 받아 표준 출력으로 돌려주는 프로그램을 등록할 수 있다면 `envfold filter`를 한 번 연결하세요. 한 번에 결과 하나를 처리하며, 바이너리, 1 MiB 초과 입력, 압축 효과가 작은 결과는 그대로 돌려줍니다. 직접 테스트하려면 이 저장소에서 `node src/cli.js filter < examples/checkout.html`을 실행하세요.

![Envfold 데모](docs/studio.png)

## 모델과 무관하게 연결하기

사용자가 평소처럼 요청하면 앱이 도구를 실행하고, Envfold가 긴 결과를 로컬에서 줄여 다음 모델 호출에 전달합니다. 압축을 위한 모델 호출은 없습니다. 아래 세 가지 방법 중 앱에 맞는 한 가지를 연결하면 매번 사용자가 데이터를 가공할 필요가 없습니다.

```sh
npm install github:QuietJ00/envfold#v0.6.0
```

### 1. 도구 자체에 연결

가장 범용적인 방식입니다. 기존 에이전트에 등록할 도구 함수를 감싸세요. 로컬, 클라우드, 사내 모델 모두 같은 함수를 쓸 수 있습니다.

```js
import { wrapTool } from 'envfold/agent'
import { readFile } from 'node:fs/promises'

const readPage = wrapTool(() => readFile('examples/checkout.html', 'utf8'), {
  budget: 768,
  onReport: ({before, after}) => console.log({before, after})
})
console.log(await readPage())
```

동기 함수와 Promise를 지원합니다. 문자열이 아닌 반환값은 유지합니다. 문자열 하나만 처리할 때는 `compactToolResult(text, options)`를 쓰세요.

### 2. 앱의 API 주소만 변경

Python 등 다른 언어로 만든 앱에서도 API 주소를 바꿀 수 있다면 로컬 프록시를 사용할 수 있습니다. 예를 들어 Ollama가 11434 포트에서 실행 중이면 다음 명령을 실행하고 앱의 호스트를 `http://127.0.0.1:4318`로 설정하세요. 모델 이름과 API 경로는 그대로 유지합니다.

```sh
npx envfold proxy --upstream http://127.0.0.1:11434 --stats
```

클라우드 서비스는 `https://api.anthropic.com`처럼 신뢰하는 HTTPS 서버의 주소를 지정하세요. 버전 경로는 클라이언트 쪽에 유지합니다. 클라이언트의 인증 헤더가 지정한 서버로 전달됩니다. 프록시는 로컬 IPv4에서 일반 API 클라이언트의 GET과 최대 16 MiB의 비압축 JSON POST를 받으며 SSE를 포함한 응답을 스트리밍합니다. 브라우저 요청, WebSocket, gRPC는 이 경로에서 지원하지 않습니다. 요청에 서명하는 서비스라면 서명 전에 SDK에서 처리하세요.

자체 JSON 규격은 도구 결과가 들어가는 경로만 한 번 지정하세요. 별표는 배열의 각 항목입니다. `--field`를 여러 번 지정할 수 있습니다. 지정한 경우 자동 감지를 대신하며, 일치하지 않는 필드는 건드리지 않습니다.

```sh
npx envfold proxy --upstream http://127.0.0.1:8000 --field 'events.*.observation'
npx envfold optimize --field 'events.*.observation' < request.json
```

### 3. 기존 SDK 감싸기

```js
import { withEnvfold } from 'envfold/agent'

export function connect(client) {
  return withEnvfold(client, { budget: 768 })
}

export function connectPrivate(client) {
  return withEnvfold(client, {
    methods: ['inference.send'],
    fields: ['events.*.observation']
  })
}
```

기본 감지 대상은 Chat Completions와 Ollama의 도구 메시지, Responses의 function_call_output, Claude Messages의 tool_result, Gemini의 functionResponse.response.output, Converse 형식의 toolResult 텍스트입니다. 자체 요청은 전송 전 `optimizeRequest(body, options)`에 넣거나 `transform(body, compact)`로 처리할 필드를 지정할 수 있습니다. 모델 이름은 감지에 사용하지 않습니다.

기본적으로 128토큰 이상인 결과에서 축약본이 작을 때만 교체합니다. 기본 계산은 o200k_base 기준이며, SDK에 동기 `count(text)`를 넣으면 다른 토크나이저로 최종 절감 여부를 비교할 수 있습니다. 후보 선택은 o200k_base를 씁니다. 한도는 결과 항목별 목표입니다. 정확한 원문, 좌표, 선택자나 ID가 필요한 작업은 원본을 유지하세요. 실행 권한과 승인은 앱이 관리합니다. 일반 채팅 웹사이트는 해당 서비스가 허용하는 연결 방식이 있어야 합니다.

### 명령 하나로 질문하기

```sh
npx envfold ask "결제할 때 어떤 항목이 필수야?" --source ./examples/checkout.html --dry-run
npx envfold ask "필수 항목은?" --source ./examples/checkout.html --provider ollama --model "$MY_MODEL"
npx envfold ask "필수 항목은?" --source ./examples/checkout.html --endpoint http://127.0.0.1:8000/v1/chat/completions --model "$MY_MODEL"
```

MY_MODEL은 해당 서버의 모델 이름으로 설정하세요. 기본 제공 방식은 openai, gemini, anthropic, ollama, chat입니다. ENVFOLD_SOURCE, ENVFOLD_MODEL, ENVFOLD_PROVIDER, ENVFOLD_ENDPOINT로 기본값을 정할 수 있습니다. 클라우드 SDK는 각 서비스의 API 키를 사용합니다. chat과 ollama는 ENVFOLD_API_KEY가 설정돼 있으면 해당 키를 서버로 전송합니다. 독자 프로토콜은 build와 run을 구현한 [제공자 예제](examples/provider.mjs)를 참고해 `--provider ./examples/provider.mjs`로 연결하세요. 미리보기에서도 모듈의 build 함수가 실행되므로 신뢰하는 코드만 사용하세요.

미리보기 옵션을 빼면 질문과 추려낸 정보가 지정한 서비스에 전송되고 API 사용료가 발생할 수 있습니다. 이 명령은 질문에 답하는 용도입니다. 예제 결제 화면의 도구 결과는 378에서 129토큰으로 줄었습니다. 전체 요청이나 실제 과금액과는 다릅니다. [기본 SDK 테스트](test/agent.test.js)와 [범용 연결 테스트](test/universal.test.js)는 로컬 모의 서버로 검증합니다.

## 바로 실행하기

브라우저에서는 예제를 선택하거나 파일을 끌어 놓으세요. 비교 기준을 설정하고 원본을 바꾸면 변경점 탭에서 차이를 볼 수 있습니다. 릴리스의 HTML 파일을 저장해 인터넷 없이 열 수도 있습니다.

터미널은 Node.js 22.13 이상이 필요합니다.

```sh
npm install -g github:QuietJ00/envfold#v0.6.0
echo '<button id="pay">결제하기</button>' | envfold -
envfold https://example.org --budget 512 --stats
envfold . --goal "package" --json
envfold studio
```

## 사람의 전처리 없이 연결하기

파일 내용을 읽으므로 AI에 제공해도 되는 작업 폴더에서 실행하세요.

```sh
envfold auto --goal "battery" --stats
envfold watch
envfold mcp --auto
```

- **auto**는 현재 폴더의 파일을 탐색하고 내용과 파일 서명으로 리더를 선택합니다. SQLite를 자동 인식하며 macOS에서는 PDF와 일반적인 이미지도 자동으로 처리합니다.
- **watch**는 스캔이 끝난 뒤 2초마다 다시 확인하고, 바뀌지 않은 파일은 캐시를 쓰며 변경분을 한 줄씩 내보냅니다. macOS에서 손쉬운 사용 권한을 부여한 경우 `envfold watch @frontmost`로 현재 앱 전환도 따라갑니다. 다른 창의 민감한 내용이 포함될 수 있습니다.
- **mcp --auto**는 AI가 입력 없이 도구를 호출할 때마다 작업 폴더를 새로 읽습니다. `--source /path/to/workspace`로 대상을 고정할 수 있습니다. 기본 MCP 서버는 두 옵션이 없으면 직접 넣은 텍스트만 읽습니다.
- 폴더에서는 파일명 키워드와 최근 수정 순으로 최대 32개 파일을 선택합니다. 파일마다 최대 512토큰, 64요소를 종합한 뒤 최종 한도를 적용합니다. `--stats`로 누락 수를 확인하세요. 숨김 항목과 일반적인 인증 파일명은 제외하지만 모든 민감 정보를 걸러내진 못합니다.

## 지원 범위

| 환경 | 명령 | 결과 |
|---|---|---|
| 웹 | `envfold URL` | 제목, 텍스트, 입력란과 버튼의 상태. 설치된 Chrome으로 렌더링하려면 신뢰하는 URL에 `--render` 사용 |
| API 및 데이터 | `envfold api.yaml` 또는 `envfold data.json` | OpenAPI 명세의 메서드와 매개변수, JSON 경로별 값 |
| 파일과 로그 | `envfold ./src` 또는 `git status --short \| envfold -` | 디렉터리 4단계의 이름과 크기, 텍스트와 반복 로그 |
| SQLite | `envfold app.db --adapter sqlite` | 테이블과 뷰 구조 |
| macOS 앱 | `envfold Calculator --adapter desktop` | 실행 중인 앱의 첫 창에 노출된 접근성 정보 |
| 이미지와 PDF | `envfold screen.png --adapter ocr` 또는 `envfold file.pdf --adapter pdf` | 한영 OCR 또는 PDF 텍스트 레이어 |
| 연속 관측 | `envfold stream` | 표준 입력 한 줄마다 첫 상태 또는 변경분 |
| 사용자 환경 | `envfold machine --adapter ./examples/system.mjs` | 직접 작성한 프로그램이 읽은 상태 |

앱, 이미지, PDF 전용 리더는 Swift가 설치된 macOS에서 사용합니다. 앱을 읽으려면 터미널의 손쉬운 사용 권한이 필요합니다. 행동은 설명으로만 표시됩니다.

## 새로운 환경 연결하기

어떤 언어로든 아래와 같은 JSON을 한 줄씩 표준 출력으로 보내고 `envfold stream`에 연결하세요. 각 줄은 해당 시점의 전체 상태입니다. 동일한 대상에는 고유하고 변하지 않는 id를 사용하세요.

```sh
envfold stream <<'DATA'
{"schema":"envfold/source/1","nodes":[{"id":"r1","role":"센서","label":"온도","state":"21°C","actions":["측정"]}]}
{"schema":"envfold/source/1","nodes":[{"id":"r1","role":"센서","label":"온도","state":"22°C","actions":["측정"]}]}
DATA
```

게임 엔진, 장치, 사내 시스템도 관측값을 이 규격으로 내보내면 연결할 수 있습니다. [로봇 예제](examples/robot.json)와 [실제 시스템 자원 어댑터](examples/system.mjs)를 참고하세요. 전용 포맷은 내용을 해석할 리더가 필요합니다. 시스템 접근 권한은 사용자가 가진 범위 그대로입니다.

## MCP 연결하기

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

경로를 실제 디렉터리로 바꾼 뒤 `envfold_observe`를 호출하세요. `input`은 직접 넣는 텍스트입니다. 생략하면 실행 시 지정한 대상만 읽습니다. `mode`는 compact, json, delta 중 선택하며 `channel`로 최대 12개 비교 기준을 메모리에 보관합니다. 같은 조건으로 두 번 호출하면 delta에서 차이를 확인할 수 있습니다.

## 수치와 한계

- 예제 결제 화면은 378 → 125토큰으로 66.9% 줄었습니다. 동봉 예제 5개의 절감률은 16~66.9%이며 짧은 입력은 늘어날 수도 있습니다. 저장소에서 `npm ci` 후 `npm run bench`로 재현하세요.
- 토큰 수는 o200k_base로 계산합니다. 기본 한도 2,048은 텍스트 결과에만 적용합니다. JSON, 변경점과 MCP 부가 정보는 별도입니다. 어댑터는 중간 데이터 기준입니다.
- 키워드 일치, 오류, 행동 순으로 우선합니다. 축약 과정에서 정보가 사라질 수 있습니다. 원본의 CSS, 캔버스, iframe, 특수 UI 등을 모두 해석하지는 못합니다. `--stats`로 생략 수를 확인하세요.
- 입력 프레임은 1 MiB, 추출 요소는 1만 개, 디렉터리는 5천 항목으로 제한됩니다. 라벨과 상태는 각각 UTF-16 기준 500단위까지 표시합니다. 대형 로컬 파일과 미지원 바이너리는 메타데이터만 표시합니다.
- 마스킹은 일부 비밀값만 감지합니다. 공유 전 결과를 검토하세요. 외부에서 읽은 지시문은 신뢰하지 마세요. 어댑터는 사용자 권한으로 실행되므로 검토한 코드만 사용하세요. URL을 주면 네트워크 요청이 발생합니다.
