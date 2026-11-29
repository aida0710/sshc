// 待ち時間を数値のまま書かない。AGENTS.md の「意味のある数値、待ち時間…は名前付きの定数にし、なぜその値かを1行の
// コメントに書きます」を、setTimeout・setInterval の待ち時間と Playwright の waitForTimeout の引数で見る。名前の
// 無い固定の待ちは、何を待っているのかが読めず、e2e が不安定になるもとにもなる。0 は「今の処理のあと」の意味で、
// 待ち時間ではないので咎めない。

const timers = new Set(["setTimeout", "setInterval"]);
// window.setTimeout のように、持ち主を付けて呼ぶ形。
const timerOwners = new Set(["window", "globalThis", "self"]);

// waitedDelay は、node が待ち時間を渡す呼び出しなら、その待ち時間の引数を返す。
function waitedDelay(node) {
  const callee = node.callee;
  if (callee.type === "Identifier") return timers.has(callee.name) ? node.arguments[1] : undefined;
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return undefined;
  if (callee.property.name === "waitForTimeout") return node.arguments[0];
  const owner = callee.object;
  return owner.type === "Identifier" && timerOwners.has(owner.name) && timers.has(callee.property.name) ? node.arguments[1] : undefined;
}

export const noBareWait = {
  meta: {
    type: "suggestion",
    messages: { bare: "待ち時間 {{value}} を数値のまま書かない。何を待つのかが分かる名前の定数にし、なぜその値かをコメントに書く。" },
  },
  create(context) {
    return {
      CallExpression(node) {
        const delay = waitedDelay(node);
        if (delay?.type === "Literal" && typeof delay.value === "number" && delay.value !== 0) {
          context.report({ node: delay, messageId: "bare", data: { value: String(delay.value) } });
        }
      },
    };
  },
};
