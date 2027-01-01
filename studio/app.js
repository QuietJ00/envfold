import { registry } from "../src/clients.js";
import { version } from "../package.json";
import { fold, diff, MAX_BYTES, decodeBytes } from "../src/core.js";
import {
  createElement,
  CodeXml,
  Globe,
  ArrowUpRight,
  ArrowDownRight,
  ArrowUpRight as Grow,
  Layers,
  Upload,
  ChevronDown,
  RotateCcw,
  Trash2,
  Maximize2,
  Minimize2,
  Sparkles,
  Copy,
  Download,
  Pin,
  ScanSearch,
  Gauge,
  ShieldCheck,
  X,
  Moon,
  Sun,
  BookOpen,
} from "lucide";
const icons = {
  CodeXml,
  Globe,
  ArrowUpRight,
  Layers,
  Upload,
  ChevronDown,
  RotateCcw,
  Trash2,
  Maximize2,
  Sparkles,
  Copy,
  Download,
  Pin,
  ScanSearch,
  Gauge,
  ShieldCheck,
  X,
  Moon,
  BookOpen,
};
const $ = (s) => document.querySelector(s),
  each = (s, f) => document.querySelectorAll(s).forEach(f);
const icon = (name, size = 17) =>
  createElement(name, { width: size, height: size, "stroke-width": 1.8 });
each("[data-i]", (el) =>
  el.append(
    icon(icons[el.dataset.i], el.dataset.i === "ChevronDown" ? 14 : 17),
  ),
);
const dictionary = {
  studio: ["Playground", "플레이그라운드"],
  guide: ["Install & guide", "설치 및 가이드"],
  theme: ["Toggle theme", "테마 전환"],
  title: ["Context studio", "컨텍스트 스튜디오"],
  subtitle: [
    "Turn raw environments into compact context for AI agents.",
    "다양한 환경에서 AI 에이전트에 필요한 정보만 추려 보세요.",
  ],
  examples: ["Load an example", "예제 불러오기"],
  import: ["Import file", "파일 열기"],
  input: ["Input tokens", "입력 토큰"],
  output: ["Output tokens", "출력 토큰"],
  saved: ["Tokens saved", "토큰 절감률"],
  extra: ["Token increase", "토큰 증가율"],
  elements: ["Elements", "요소 수"],
  source: ["Source", "원본"],
  context: ["AI context", "AI 컨텍스트"],
  type: ["Input type", "입력 유형"],
  clear: ["Clear", "비우기"],
  reset: ["Restore input", "원본 복원"],
  full: ["Toggle full screen", "화면 확대 또는 축소"],
  compact: ["Text", "텍스트"],
  diff: ["Diff", "변경점"],
  copy: ["Copy", "복사"],
  download: ["Download", "다운로드"],
  baseline: ["Set baseline", "비교 기준 설정"],
  goal: [
    "Prioritize a task or keyword (e.g. shipping address)",
    "우선할 작업이나 키워드 입력 (예: shipping address)",
  ],
  budget: ["Token budget", "토큰 한도"],
  local: ["Processed locally in your browser", "브라우저에서만 처리됩니다"],
  close: ["Close", "닫기"],
  ready: ["Up to date", "변환 완료"],
  chars: ["chars", "자"],
  invalid: ["Check input", "입력 확인"],
  unchanged: [
    "Set a baseline, then edit the source to see changes.",
    "비교 기준을 설정한 뒤 원본을 수정하면 변경점이 표시됩니다.",
  ],
  pin: ["Baseline saved", "비교 기준을 설정했습니다"],
  copied: ["Copied", "복사했습니다"],
  empty: [
    "Paste text or import a file to get started.",
    "텍스트를 붙여 넣거나 파일을 여세요.",
  ],
  small: [
    "No elements fit this budget or input.",
    "입력 또는 토큰 한도에 맞는 요소가 없습니다.",
  ],
  omitted: ["omitted", "개 생략"],
  custom: ["Custom input", "직접 입력"],
  nomatch: ["No exact keyword hits", "키워드 일치 없음"],
  masked: ["masked", "개 가림"],
  clipped: ["shortened", "개 축약"],
  partial: ["Partial diff", "일부 비교"],
  meta: ["Metadata only", "메타데이터만 표시"],
  fail: ["Could not read this file", "파일을 읽을 수 없습니다"],
  manual: [
    "Select the output and copy manually",
    "결과를 선택하고 직접 복사해 주세요",
  ],
  auto: ["Auto", "자동"],
  "checkout.html": ["HTML page", "HTML 페이지"],
  "api.yaml": ["OpenAPI spec", "OpenAPI 명세"],
  "device.json": ["JSON data", "JSON 데이터"],
  "session.log": ["Terminal log", "터미널 로그"],
  "robot.json": ["Custom device", "사용자 장치"],
};
let lang = navigator.language.startsWith("ko") ? 1 : 0,
  name = "checkout.html",
  original = SAMPLES[name],
  baseline = original,
  mode = "compact",
  current = "",
  timer,
  toastTimer;
const t = (key) => dictionary[key]?.[lang] ?? key;
const raw = $("#raw"),
  type = $("#type"),
  sample = $("#sample"),
  result = $("#result");
function localize() {
  document.documentElement.lang = lang ? "ko" : "en";
  $("#lang").textContent = lang ? "EN" : "한국어";
  each("[data-t]", (e) => (e.textContent = t(e.dataset.t)));
  each("[data-tip]", (e) => {
    e.title = t(e.dataset.tip);
    e.setAttribute("aria-label", e.title);
  });
  $("#goal").placeholder = t("goal");
  const selected = type.value || "auto";
  type.replaceChildren(
    ...["auto", "html", "json", "openapi", "text", "source"].map(
      (k) => new Option(k === "auto" ? t("auto") : k.toUpperCase(), k),
    ),
  );
  type.value = selected;
  sample.replaceChildren(
    ...Object.keys(SAMPLES).map((k) => new Option(t(k), k)),
  );
  sample.selectedIndex = -1;
  $("#instructions").innerHTML = lang
    ? "<h3>1. 입력하기</h3><p>예제를 고르거나 파일을 열고 원본을 편집하세요. 자동 감지와 형식 선택을 지원합니다. 1 MiB를 넘는 파일과 바이너리는 메타데이터만 처리합니다.</p><h3>2. 우선순위와 한도</h3><p>키워드가 일치하는 요소가 앞에 옵니다. 토큰 수와 한도는 텍스트 결과 기준입니다. JSON과 변경점에는 추가 정보가 들어갑니다. 민감한 값은 직접 확인하세요.</p><h3>3. 변경점 비교</h3><p>비교 기준 설정 후 원본을 수정하고 변경점을 누르세요. 장치 예제의 nodes에 원하는 환경을 정의할 수 있습니다. 행동은 설명만 제공됩니다.</p>"
    : "<h3>1. Bring your data</h3><p>Pick a sample, paste text or open a file. Override auto detection beside Source. Binary files and files over 1 MiB get metadata only.</p><h3>2. Choose what matters</h3><p>Keyword matches rank first. Counts and budget apply to Text. JSON and Diff add detail. Review sensitive values before sharing.</p><h3>3. Track change</h3><p>Set a baseline, edit the source and switch to Diff. Use the custom device sample to describe your own environment. Actions are descriptive only.</p>";
  const panel = document.createElement("section");
  panel.id = "setup";
  const names = Object.values(registry)
    .map((client) => client.label)
    .join(", ");
  panel.innerHTML = lang
    ? `<h3>도구 결과 자동 압축</h3><p>macOS와 Linux에서 Node.js 22.13 이상, npm과 Git이 필요합니다. 아래 명령을 한 번 실행하면 다음 도구 중 감지된 앱에 연결됩니다.</p><p>${names}</p>`
    : `<h3>Automatic tool compression</h3><p>Run once on macOS or Linux with Node.js 22.13+, npm and Git. Setup connects the following clients when detected.</p><p>${names}</p>`;
  const code = document.createElement("code");
  code.textContent = `npx --yes github:QuietJ00/envfold#v${version} install`;
  const copy = document.createElement("button");
  copy.id = "copyInstall";
  copy.className = "primary";
  copy.append(icon(Copy, 15), lang ? "설치 명령 복사" : "Copy install command");
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      copy.textContent = t("copied");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      copy.textContent = t("manual");
    }
  };
  const note = document.createElement("p");
  note.textContent = lang
    ? "앱을 다시 열고 Codex 설정의 Hooks 또는 /hooks에서 한 번 승인하세요. 웹 채팅과 일반 데스크톱 채팅에는 적용되지 않습니다."
    : "Restart your clients. Review the hook once in Codex via Settings → Hooks or /hooks. Standalone chat websites and desktop chat apps are unaffected.";
  panel.append(code, copy, note);
  $("#instructions").prepend(panel);
  render();
}
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function highlight(text, output = false) {
  if (text.length > 60000 || /[^\n]{1500}/.test(text)) return escape(text);
  return text
    .split("\n")
    .map((line, i) => {
      let res = "",
        start = 0;
      const re = output
        ? /@[a-z0-9]{6}|"[^"]*"|\[[^\]]*\]|→ .+|\b(?:button|link|checkbox|textbox|endpoint|heading|option|sensor|error|warning)\b/g
        : /<\/?[\w!-]+|\/?>|"[^"]*"|'[^']*'|[\w:-]+(?==|:)|\b(?:true|false|null|required|checked)\b/g;
      for (const m of line.matchAll(re)) {
        const value = m[0];
        const kind =
          value.startsWith("@") || value.startsWith("[")
            ? "ref"
            : /^["']/.test(value)
              ? line[m.index + value.length] === ":"
                ? "key"
                : "val"
              : /^[<>/]/.test(value)
                ? "tag"
                : value.startsWith("→")
                  ? "accent"
                  : "key";
        res +=
          escape(line.slice(start, m.index)) +
          '<b class="' +
          kind +
          '">' +
          escape(value) +
          "</b>";
        start = m.index + value.length;
      }
      res += escape(line.slice(start));
      if (output && mode === "diff")
        return (
          '<span class="' +
          (line.startsWith("+") ? "add" : "del") +
          '">' +
          escape(line) +
          "</span>"
        );
      return (output ? "" : '<span class="num">' + (i + 1) + "</span>") + res;
    })
    .join("\n");
}
function flow(ratio) {
  const spread = Math.min(39, Math.max(5, ratio * 42));
  let svg =
    '<defs><linearGradient id="orange"><stop stop-color="#ffae63"/><stop offset=".45" stop-color="#ff5b18"/><stop offset="1" stop-color="#ff8548"/></linearGradient></defs>';
  for (let i = 0; i < 34; i++) {
    const k = (i - 16.5) / 16.5;
    const d =
      "M0 " +
      (57 + 42 * k) +
      " C100 " +
      (55 + 64 * k) +
      " 121 " +
      (41 - 65 * k) +
      " 220 " +
      (55 - 28 * k) +
      " S350 " +
      (63 + 48 * k) +
      " 408 " +
      (57 + spread * k) +
      " S470 " +
      (56 + spread * k) +
      " 500 " +
      (56 + spread * k);
    svg +=
      '<path d="' +
      d +
      '" stroke="url(#orange)" stroke-width="1.15" stroke-opacity=".82" fill="none"/>';
  }
  $("#flow").innerHTML = svg;
}
function toast(s) {
  clearTimeout(toastTimer);
  $("#toast").textContent = s;
  $("#toast").style.display = "block";
  toastTimer = setTimeout(() => ($("#toast").style.display = "none"), 1900);
}
function paint() {
  $("#paint").innerHTML = highlight(raw.value) + "\n";
  raw.style.paddingLeft =
    raw.value.length > 60000 || /[^\n]{1500}/.test(raw.value) ? "16px" : "57px";
  raw.onscroll();
}
raw.onscroll = () => {
  $("#paint").scrollTop = raw.scrollTop;
  $("#paint").scrollLeft = raw.scrollLeft;
};
function render() {
  clearTimeout(timer);
  const value = raw.value;
  $("#sampleName").textContent = t(
    value === original && Object.hasOwn(SAMPLES, name) ? name : "custom",
  );
  $("#filename").textContent = name;
  $("#length").textContent = value.length.toLocaleString() + " " + t("chars");
  each("[data-mode]", (e) =>
    e.setAttribute("aria-pressed", mode === e.dataset.mode),
  );
  $("#status").className = "";
  const options = {
    type: type.value,
    goal: $("#goal").value,
    budget: Number($("#budget").value),
  };
  try {
    const snap = fold(value, options),
      s = snap.stats;
    $("#kind").textContent = snap.type.toUpperCase();
    $("#in").textContent = s.input.toLocaleString();
    $("#out").textContent = s.output.toLocaleString();
    $("#count").textContent = snap.elements.length.toLocaleString();
    $("#savedLabel").textContent = t(s.saved < 0 ? "extra" : "saved");
    $("#saved").replaceChildren(
      icon(s.saved < 0 ? Grow : ArrowDownRight, 25),
      Math.abs(s.saved).toFixed(1) + "%",
    );
    flow(s.output / (s.input || 1));
    const delta =
      mode === "diff"
        ? diff(fold(baseline, { ...options, type: "auto" }), snap)
        : null;
    current = delta
      ? delta.compact
      : mode === "json"
        ? JSON.stringify(snap, null, 2)
        : snap.compact;
    result.innerHTML = current
      ? highlight(current, true)
      : escape(t(!value ? "empty" : delta ? "unchanged" : "small"));
    const messages = ["omitted", "masked", "clipped"]
      .filter((k) => s[k])
      .map((k) => s[k] + " " + t(k));
    if (delta?.partial) messages.push(t("partial"));
    if (options.goal && !s.matched) messages.push(t("nomatch"));
    if (snap.elements.some((e) => e.role === "binary"))
      messages.push(t("meta"));
    $("#status").textContent = messages.join(" · ") || t("ready");
    if (messages.length) $("#status").className = "invalid";
  } catch (err) {
    current = "";
    for (const id of ["in", "out", "count", "saved"])
      $("#" + id).textContent = "—";
    $("#kind").textContent = type.value.toUpperCase();
    $("#status").className = "invalid";
    $("#status").textContent = t("invalid");
    result.textContent = err.message;
  }
  $("#copy").disabled = $("#download").disabled = !current;
}
function load(file, value) {
  name = file;
  raw.value = original = baseline = value;
  type.value = "auto";
  mode = "compact";
  $("#goal").value = "";
  $("#budget").value = 2048;
  raw.scrollTop = raw.scrollLeft = result.scrollTop = 0;
  paint();
  render();
}
raw.oninput = () => {
  paint();
  clearTimeout(timer);
  current = "";
  $("#copy").disabled = $("#download").disabled = true;
  timer = setTimeout(render, 110);
};
$("#budget").oninput = $("#goal").oninput = type.onchange = render;
sample.onchange = () => {
  load(sample.value, SAMPLES[sample.value]);
  sample.selectedIndex = -1;
};
$("#language").onclick = () => {
  lang = 1 - lang;
  localize();
};
$("#help").onclick = () => $("dialog").showModal();
$("#close").onclick = () => $("dialog").close();
$("#theme").onclick = () =>
  $("#theme").replaceChildren(
    icon(document.body.classList.toggle("dark") ? Sun : Moon),
  );
$("#reset").onclick = () => load(name, original);
$("#empty").onclick = () => {
  raw.value = "";
  paint();
  render();
  raw.focus();
};
$("#baseline").onclick = () => {
  baseline = raw.value;
  render();
  toast(t("pin"));
};
each(
  "[data-mode]",
  (b) =>
    (b.onclick = () => {
      mode = b.dataset.mode;
      render();
      result.scrollTop = 0;
    }),
);
each(
  ".full",
  (b) =>
    (b.onclick = () => {
      b.replaceChildren(
        icon(
          b.closest("article").classList.toggle("expanded")
            ? Minimize2
            : Maximize2,
        ),
      );
    }),
);
document.onkeydown = (e) => {
  if (e.key === "Escape" && !$("dialog").open) $(".expanded .full")?.click();
};
$("#import").onclick = () => $("#file").click();
async function open(file) {
  if (!file) return;
  try {
    load(
      file.name,
      decodeBytes(
        new Uint8Array(await file.slice(0, MAX_BYTES).arrayBuffer()),
        file.size,
      ),
    );
  } catch {
    toast(t("fail"));
  }
}
$("#file").onchange = (e) => {
  open(e.target.files[0]);
  e.target.value = "";
};
document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  open(e.dataTransfer.files[0]);
};
$("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(current);
    toast(t("copied"));
  } catch {
    toast(t("manual"));
  }
};
$("#download").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([current], { type: "text/plain;charset=utf-8" }),
  );
  a.download = "envfold." + (mode === "compact" ? "txt" : mode);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
};
raw.value = original;
paint();
localize();
