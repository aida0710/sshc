import { describe, expect, it } from "vitest";
import { applicationSourceLines, applicationStylesheets, readStylesheet } from "../testing/applicationSources";

// 動きの段階は index.css の @theme だけが持つ。テストは一覧を写さず、そこから読む。
type MotionSteps = { durations: string[]; curves: string[] };

function stepsNamedInTheme(): MotionSteps {
  const stylesheet = readStylesheet();
  const named = (prefix: string) => [...stylesheet.matchAll(new RegExp(String.raw`^\s*--${prefix}-([a-z]+):`, "gm"))].map((found) => found[1] ?? "");
  return { durations: named("transition-duration"), curves: named("ease") };
}

function stepValues(prefix: string): Record<string, string> {
  return Object.fromEntries([...readStylesheet().matchAll(new RegExp(String.raw`^\s*--${prefix}-([a-z]+):\s*([^;]+);`, "gm"))].map((found) => [found[1], found[2]]));
}

// 前の行か同じ行にこの印と理由を書くと、その行（CSS では次の宣言か、次の規則のまとまり）を検査から外す。
const exemption = "motion-exempt";

// 一定の速さで進む動き（時計、重ねて入れ替えるフェード）は、曲線を持たないので linear と書いてよい。
const literalTime = /(?<![\w.$-])(\d*\.?\d+)(ms|s)(?![\w-])/g;
const curveFunction = /(?<![\w-])(?:cubic-bezier|steps|linear)\(/g;
const curveKeyword = /(?<![\w-])(?:ease|ease-in|ease-out|ease-in-out|step-start|step-end)(?![\w-])/g;

function literalMotionIn(code: string): string[] {
  const times = [...code.matchAll(literalTime)].filter((found) => Number(found[1]) !== 0).map((found) => found[0]);
  return [...times, ...(code.match(curveFunction) ?? []), ...(code.match(curveKeyword) ?? [])];
}

type CssFinding = { line: number; found: string };

// コメントを、行の数を変えずに空白へ置き換える。印を書いたコメントは、それが終わる行を覚える。
function withoutComments(css: string): { lines: string[]; markerLines: Set<number> } {
  const markerLines = new Set<number>();
  const code = css.replace(/\/\*[\s\S]*?\*\//g, (comment, offset: number) => {
    if (comment.includes(exemption)) markerLines.add(css.slice(0, offset + comment.length).split("\n").length - 1);
    return comment.replace(/[^\n]/g, " ");
  });
  return { lines: code.split("\n"), markerLines };
}

const count = (text: string, character: string) => text.split(character).length - 1;

// 外す範囲: 印のあとの最初の文が宣言なら、その宣言（; まで）。規則やキーフレームなら、そのまとまり（閉じる } まで）。
type Exempted = { until: "statement" } | { until: "block"; depth: number };

function cssMotionOutsideSteps(css: string): CssFinding[] {
  const { lines, markerLines } = withoutComments(css);
  const findings: CssFinding[] = [];
  let depth = 0;
  let themeDepth: number | null = null;
  let exempted: Exempted | null = null;
  let marked = false;
  lines.forEach((code, index) => {
    if (markerLines.has(index)) marked = true;
    if (code.trim() === "") return;
    if (marked && exempted === null) exempted = { until: "statement" };
    marked = false;
    const depthBefore = depth;
    if (/^\s*@theme\b/.test(code)) themeDepth = depthBefore;
    if (themeDepth === null && exempted === null) {
      for (const found of literalMotionIn(code)) findings.push({ line: index + 1, found });
    }
    depth += count(code, "{") - count(code, "}");
    if (themeDepth !== null && depth <= themeDepth) themeDepth = null;
    exempted = remainingExemption(exempted, { code, depthBefore, depth });
  });
  return findings;
}

function remainingExemption(exempted: Exempted | null, line: { code: string; depthBefore: number; depth: number }): Exempted | null {
  if (exempted === null) return null;
  if (exempted.until === "block") return line.depth <= exempted.depth ? null : exempted;
  const opensAt = line.code.indexOf("{");
  const endsAt = line.code.indexOf(";");
  if (opensAt >= 0 && (endsAt < 0 || opensAt < endsAt)) return line.depth > line.depthBefore ? { until: "block", depth: line.depthBefore } : null;
  return endsAt >= 0 || line.code.includes("}") ? null : exempted;
}

// rulesThatResize は、大きさを変える（scale）宣言を持つ規則とキーフレームの名前を返す。
function rulesThatResize(css: string): string[] {
  const rules: string[] = [];
  const open: string[] = [];
  let text = "";
  const noteResizing = () => {
    if (!/(?<![\w-])scale(?:3d|X|Y)?(?![\w-])/.test(text)) return;
    const rule = open.find((name) => name.startsWith("@keyframes")) ?? open.at(-1) ?? "";
    if (!rules.includes(rule)) rules.push(rule);
  };
  for (const character of withoutComments(css).lines.join("\n")) {
    if (character === "{") {
      open.push(text.trim());
      text = "";
    } else if (character === "}" || character === ";") {
      noteResizing();
      if (character === "}") open.pop();
      text = "";
    } else {
      text += character;
    }
  }
  return rules;
}

// TypeScript の行で、段階を通さない動き: Tailwind の長さ・曲線・待ち・動きのクラス、文字列に書いた長さと曲線、
// スクリプトで動かす Web Animations（長さを段階から読めないので、使う所に理由を書く）。
const motionClass = /(?<![\w-])(?:duration|ease|delay|animate)-[\w.[\]()%,/-]+!?/g;
const webAnimation = /\.animate\??\.?\(/g;

function isCommentLine(line: string): boolean {
  const trimmed = line.trimStart();
  return ["//", "*", "/*", "{/*"].some((start) => trimmed.startsWith(start));
}

function scriptMotionOutsideSteps(line: string, steps: MotionSteps): string[] {
  if (isCommentLine(line)) return [];
  const allowedClass = new RegExp(String.raw`^(?:duration-(?:${steps.durations.join("|")})|ease-(?:${[...steps.curves, "linear"].join("|")}))!?$`);
  const classes = (line.match(motionClass) ?? []).filter((found) => !allowedClass.test(found));
  const quoted = /["'`]/.test(line) ? literalMotionIn(line).filter((found) => !/^ease/.test(found)) : [];
  return [...classes, ...quoted, ...(line.match(webAnimation) ?? [])];
}

describe("the motion steps", () => {
  it("keep the lengths and curves the user decided, and the colour change as the default", () => {
    expect(stepValues("transition-duration")).toEqual({
      color: "150ms", fade: "150ms", appear: "140ms", settle: "160ms", exit: "200ms", dim: "220ms", move: "320ms",
    });
    expect(stepValues("ease")).toEqual({
      standard: "cubic-bezier(0.4, 0, 0.2, 1)",
      enter: "ease-out",
      exit: "ease-in",
      move: "cubic-bezier(0.32, 0.72, 0, 1)",
    });
    expect(readStylesheet()).toMatch(/--default-transition-duration: var\(--transition-duration-color\);/);
    expect(readStylesheet()).toMatch(/--default-transition-timing-function: var\(--ease-standard\);/);
  });
});

describe("looking for motion outside the steps in a stylesheet", () => {
  it("reports a length and a curve written in a transition", () => {
    expect(cssMotionOutsideSteps(".a {\n  transition: opacity 200ms ease-out;\n}").map((finding) => finding.found)).toEqual(["200ms", "ease-out"]);
  });

  it("reports a curve function and a length in seconds in an animation", () => {
    expect(cssMotionOutsideSteps(".a { animation: grow 0.3s cubic-bezier(0.2, 0, 0, 1); }").map((finding) => finding.found)).toEqual(["0.3s", "cubic-bezier("]);
  });

  it("reports the line of each finding", () => {
    expect(cssMotionOutsideSteps(".a {\n  color: red;\n  transition-duration: 1.5s;\n}")).toEqual([{ line: 3, found: "1.5s" }]);
  });

  it("accepts the steps, linear, and no wait", () => {
    expect(cssMotionOutsideSteps(".a {\n  transition: opacity var(--transition-duration-fade) var(--ease-enter) 0s;\n  animation: fade var(--transition-duration-fade) linear both;\n}")).toEqual([]);
  });

  it("does not take a gradient or a word in a comment for a curve", () => {
    expect(cssMotionOutsideSteps(".a {\n  /* the cubic-bezier(0.5, 0, 0.3, 1) split in two,\n     ease-in-out over 2s */\n  background: linear-gradient(90deg, red, blue);\n}")).toEqual([]);
  });

  it("leaves the definitions of the steps in @theme alone", () => {
    expect(cssMotionOutsideSteps("@theme {\n  --transition-duration-move: 320ms;\n  --ease-move: cubic-bezier(0.32, 0.72, 0, 1);\n}\n.a { transition: scale 90ms; }")).toEqual([{ line: 5, found: "90ms" }]);
  });

  it("leaves out the next declaration after the exemption, and only that one", () => {
    const css = ".a {\n  /* motion-exempt: a reason */\n  animation: spin 3s ease-in-out infinite;\n  transition: color 100ms;\n}";
    expect(cssMotionOutsideSteps(css)).toEqual([{ line: 4, found: "100ms" }]);
  });

  it("leaves out a whole rule or keyframes after the exemption, also behind a selector on several lines", () => {
    const css = "/* motion-exempt: a reason */\n@keyframes turn {\n  50% { animation-timing-function: cubic-bezier(0.5, 0, 1, 1); }\n}\n/* motion-exempt: a reason */\n*,\n*::after {\n  animation-duration: 0.01ms;\n}\n.b { transition: color 100ms; }";
    expect(cssMotionOutsideSteps(css)).toEqual([{ line: 10, found: "100ms" }]);
  });

  it("leaves out a declaration with the exemption at its end", () => {
    expect(cssMotionOutsideSteps(".a { --wait: 400ms; /* motion-exempt: a reason */ }")).toEqual([]);
  });
});

describe("looking for growing and shrinking in a stylesheet", () => {
  it("reports the rule or the keyframes that change the size, and not the comments", () => {
    const css = ".a { transition: opacity 1s, scale 1s; }\n/* scale(0.9) */\n@keyframes grow {\n  from { transform: scale(0.9); }\n}\n@media (min-width: 1px) {\n  .b:active { scale: 0.93; }\n}\n.c { color: red; }";
    expect(rulesThatResize(css)).toEqual([".a", "@keyframes grow", ".b:active"]);
  });
});

describe("looking for motion outside the steps in a script", () => {
  const steps = { durations: ["color", "fade", "move"], curves: ["standard", "move"] };

  it("reports a Tailwind length, curve, wait or animation that the steps do not name", () => {
    expect(scriptMotionOutsideSteps('<div className="transition-colors duration-150 ease-in-out delay-100 animate-spin" />', steps)).toEqual(["duration-150", "ease-in-out", "delay-100", "animate-spin"]);
  });

  it("reports arbitrary values, also behind a variant", () => {
    expect(scriptMotionOutsideSteps('<div className="md:duration-[250ms] ease-[cubic-bezier(0.2,0,0,1)]" />', steps)).toEqual(["duration-[250ms]", "ease-[cubic-bezier(0.2,0,0,1)]", "250ms", "cubic-bezier("]);
  });

  it("accepts the steps, linear, and the default length of transition-*", () => {
    expect(scriptMotionOutsideSteps('<div className="transition-opacity duration-fade ease-move transition-transform ease-linear transition-none" />', steps)).toEqual([]);
  });

  it("reports a length and a curve written in a string for an inline style", () => {
    expect(scriptMotionOutsideSteps('const settle = "200ms cubic-bezier(0.2, 0, 0, 1)";', steps)).toEqual(["200ms", "cubic-bezier("]);
  });

  it("reports an animation started from a script", () => {
    expect(scriptMotionOutsideSteps("const lap = element.animate?.(keyframes, { duration: lapMilliseconds });", steps)).toEqual([".animate?.("]);
  });

  it("ignores names that only contain the words, and comments", () => {
    expect(scriptMotionOutsideSteps('<div data-split-release-target className="x" />', steps)).toEqual([]);
    expect(scriptMotionOutsideSteps("{ duration: formatDuration(seconds, t) }", steps)).toEqual([]);
    expect(scriptMotionOutsideSteps('const easeOut = "x";', steps)).toEqual([]);
    expect(scriptMotionOutsideSteps("// eases out over 200ms with ease-out", steps)).toEqual([]);
  });
});

describe("the application", () => {
  // 作業中の印だけは、大きさを変えて形を変える（ユーザーの判断、2026-12-04）。
  it("makes nothing grow, shrink or bounce when it appears, goes or is pressed", () => {
    const resized = applicationStylesheets().flatMap((file) => rulesThatResize(file.text).filter((rule) => !rule.includes("sshc-working-mark")));
    expect(resized).toEqual([]);
  });

  it("takes every motion length and curve in its stylesheets from the steps in index.css", () => {
    const offenders = applicationStylesheets().flatMap((file) =>
      cssMotionOutsideSteps(file.text).map((finding) => `${file.name}:${finding.line} ${finding.found}`),
    );

    expect(offenders, `use a step named in index.css, or write ${exemption} and the reason:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("takes every motion length and curve in its scripts from the steps in index.css", () => {
    const steps = stepsNamedInTheme();
    const lines = applicationSourceLines();
    const offenders = lines.flatMap((line, index) => {
      const previous = lines[index - 1];
      const exempted = line.text.includes(exemption) || (previous !== undefined && previous.where.split(":")[0] === line.where.split(":")[0] && previous.text.includes(exemption));
      return exempted ? [] : scriptMotionOutsideSteps(line.text, steps).map((found) => `${line.where} ${found}`);
    });

    expect(offenders, `use duration-* or ease-* named in index.css, or write ${exemption} and the reason on the line before:\n${offenders.join("\n")}`).toEqual([]);
  });
});
