// 画面に出す文を JSX に直接書かない。AGENTS.md の「画面に出す文字列は web/src/i18n/messages/ja.ts と en.ts に
// 置きます」を、JSX の文字と、読み上げや入力欄に出る属性の文字列で見る。直接書いた文は、日本語と英語の
// どちらか一方でしか出ない（翻訳の漏れ）。
//
// 英字が2字以上並ぶか、かな・漢字を含む文を咎める。記号と数字だけの文（「·」「:」「52」）は咎めない。
// どの言語でも同じに書く入力例や名前は、oxlint-disable-next-line に理由を添えて外す。

// 文が画面に出たり読み上げられたりする属性。
const uiTextAttributes = new Set([
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "title",
  "placeholder",
  "alt",
  "label",
]);

// 中の文がコマンドやキーの名前で、どの言語でも同じに書く要素。
const codeElements = new Set(["code", "kbd", "pre", "samp"]);

// どの言語でも同じに書く語。単位と、規格の名前。
const languageNeutralTexts = new Set(["px", "KiB", "MiB", "OSC 52"]);

const wordLike = /[A-Za-z]{2}|[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

function isUiText(text) {
  const trimmed = text.trim();
  return wordLike.test(trimmed) && !languageNeutralTexts.has(trimmed);
}

// literalTexts は、式のうち文字列のリテラルの部分を { node, text } の並びで返す。三項演算子と論理演算子は、
// どちらの枝も画面に出うるので両方を見る。
function literalTexts(expression) {
  switch (expression.type) {
    case "Literal":
      return typeof expression.value === "string" ? [{ node: expression, text: expression.value }] : [];
    case "TemplateLiteral":
      return expression.quasis.map((quasi) => ({ node: quasi, text: quasi.value.cooked ?? "" }));
    case "ConditionalExpression":
      return [...literalTexts(expression.consequent), ...literalTexts(expression.alternate)];
    case "LogicalExpression":
      return [...literalTexts(expression.left), ...literalTexts(expression.right)];
    default:
      return [];
  }
}

function isCodeElement(node) {
  return node.type === "JSXElement" && node.openingElement.name.type === "JSXIdentifier" && codeElements.has(node.openingElement.name.name);
}

function insideCodeElement(node) {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (isCodeElement(ancestor)) return true;
  }
  return false;
}

export const noLiteralUiText = {
  meta: {
    type: "suggestion",
    messages: {
      literal:
        "画面に出す文「{{text}}」を直接書かない。web/src/i18n/messages/ja.ts と en.ts に置き、t() で引く。どの言語でも同じに書く入力例や名前なら、oxlint-disable-next-line に理由を添えて外す。",
    },
  },
  create(context) {
    const report = ({ node, text }) => {
      if (isUiText(text)) context.report({ node, messageId: "literal", data: { text: text.trim() } });
    };
    return {
      JSXText(node) {
        if (!insideCodeElement(node)) report({ node, text: node.value });
      },
      JSXExpressionContainer(node) {
        // 属性の値は JSXAttribute で見る。ここで見るのは子として置いた {"…"} である。
        if (node.parent.type === "JSXAttribute" || insideCodeElement(node)) return;
        literalTexts(node.expression).forEach(report);
      },
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || !uiTextAttributes.has(node.name.name) || node.value === null) return;
        const value = node.value.type === "JSXExpressionContainer" ? node.value.expression : node.value;
        literalTexts(value).forEach(report);
      },
    };
  },
};
