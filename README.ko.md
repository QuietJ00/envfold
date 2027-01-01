# Envfold

AI가 읽을 수 있도록 여러 환경의 상태, 가능한 행동, 변경점을 텍스트와 JSON으로 정리합니다. 모델 호출 없이 로컬에서 실행됩니다.

[**웹에서 사용하기**](https://quietj00.github.io/envfold/) · [다운로드](https://github.com/QuietJ00/envfold/releases/latest) · [표준 입력 규격](docs/source.schema.json) · [English](README.md)

![Envfold 데모](docs/studio.png)

## 바로 실행하기

브라우저에서는 예제를 선택하거나 파일을 끌어 놓으세요. 비교 기준을 설정하고 원본을 바꾸면 변경점 탭에서 차이를 볼 수 있습니다. 릴리스의 HTML 파일을 저장해 인터넷 없이 열 수도 있습니다.

터미널은 Node.js 22.13 이상이 필요합니다.

```sh
npm install -g github:QuietJ00/envfold#v0.1.0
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
