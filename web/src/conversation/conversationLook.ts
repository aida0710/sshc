import type { components } from "../api/schema";

// チャットの見た目の設定（プリセットの terminal.conversationFontSize・conversationWidth・conversationFont・
// conversationSpacing）と、それをチャットの板に置く CSS 変数に変える式。

export type ConversationWidth = "narrow" | "standard" | "wide" | "full";
export type ConversationFont = "screen" | "terminal";
export type ConversationSpacing = "compact" | "standard" | "relaxed";

// ConversationLook は、プリセットで選んだチャットの見た目である。fontSize は、空欄なら undefined。
export type ConversationLook = {
  fontSize: number | undefined;
  width: ConversationWidth;
  font: ConversationFont;
  spacing: ConversationSpacing;
};

export const standardConversationLook = { fontSize: undefined, width: "standard", font: "screen", spacing: "standard" } as const satisfies ConversationLook;

type ConversationLookSettings = Pick<components["schemas"]["EmbeddedTerminal"], "conversationFontSize" | "conversationWidth" | "conversationFont" | "conversationSpacing">;

// conversationLookOf は、プリセットのターミナルの設定から、チャットの見た目を読む。書いていない項目は標準である。
export function conversationLookOf(settings: ConversationLookSettings): ConversationLook {
  return {
    fontSize: settings.conversationFontSize,
    width: settings.conversationWidth ?? standardConversationLook.width,
    font: settings.conversationFont ?? standardConversationLook.font,
    spacing: settings.conversationSpacing ?? standardConversationLook.spacing,
  };
}

// storedConversationLook は、look のうち標準と違う項目だけを、保存する形で返す。
export function storedConversationLook({ fontSize, width, font, spacing }: ConversationLook): ConversationLookSettings {
  return {
    ...(fontSize === undefined ? {} : { conversationFontSize: fontSize }),
    ...(width === standardConversationLook.width ? {} : { conversationWidth: width }),
    ...(font === standardConversationLook.font ? {} : { conversationFont: font }),
    ...(spacing === standardConversationLook.spacing ? {} : { conversationSpacing: spacing }),
  };
}

// conversationFontSizeRange は、sshc エンジンが受け取るチャットのフォントサイズ（px）である。画面の文字の段階の
// 下端（text-3xs の 10px）から上端（text-2xl の 24px）まで。
export const conversationFontSizeRange = { min: 10, max: 24 } as const;

// conversationWidths は、チャットの会話と入力欄の幅の上限（px）である。標準は max-w-3xl の 768px。画面いっぱいは
// 上限を置かない。
export const conversationWidths: Record<Exclude<ConversationWidth, "full">, number> = { narrow: 560, standard: 768, wide: 1100 };

type Layout = "desktop" | "mobile";

// standardConversationFontSize は、フォントサイズが空欄のときの返事の文の大きさ（px）である。PC は text-ui、
// スマホは text-base。
export const standardConversationFontSize: Record<Layout, number> = { desktop: 13, mobile: 16 };

// 空欄のときの返事の行の高さ（px）。行の高さの標準の倍率は、これとフォントサイズの比である。スマホは、行の間より
// 段落と発言の間を広く取り、文のまとまりが見えるようにする。
const standardReplyLineHeight: Record<Layout, number> = { desktop: 22, mobile: 26 };

// 詰める・ゆったりの、行の高さの倍率（行の高さ ÷ フォントサイズ）。
const lineHeightRatios: Record<Exclude<ConversationSpacing, "standard">, number> = { compact: 1.45, relaxed: 1.95 };

// 自分の発言の吹き出しの文は、返事の文と同じ大きさにする。小さくすると、読む人の発言が注記のように見える。
// 空欄のときの行の高さ（px）は下のとおり。行間の選択は返事にだけ効き、吹き出しはこの倍率のまま大きさに合わせる。
const standardPromptLineHeight: Record<Layout, number> = { desktop: 20, mobile: 26 };

// 返事の中で小さく出すもの（行内コード、表）は、空欄なら PC は text-xs の 12px、スマホは 14px。
// 文の中のコードが文よりずっと小さいと読みにくい。大きさを選ぶと、返事の文との今の比のまま大きくする。
const standardSmallTextSize: Record<Layout, number> = { desktop: 12, mobile: 14 };
// コードブロックは、空欄ならスマホでも 12px にする。コードは行を折り返さずに読むので、狭い画面では 1 行に入る
// 字の数を優先する。
const standardCodeBlockTextSize: Record<Layout, number> = { desktop: 12, mobile: 12 };
// 小さく出すものの下限。スマホのコードブロックの比（12/16）のまま小さい大きさを選ぶと、コードが 7.5px まで縮んで読めなくなる
// ので、画面の文字の段階の text-2xs（11px）で止める。
const minimumSmallTextSize = 11;

// 発言どうしの間、返事の中の段落の間、箇条書きの項目の間（px）。
type Gaps = { message: number; paragraph: number; listItem: number };
const chosenGaps: Record<Exclude<ConversationSpacing, "standard">, Gaps> = {
  compact: { message: 6, paragraph: 4, listItem: 4 },
  relaxed: { message: 24, paragraph: 14, listItem: 8 },
};
// 標準の間。PC は space-y-3・space-y-2・space-y-1。スマホは字が大きく1行が短いので、間を広く取る。
const standardGaps: Record<Layout, Gaps> = {
  desktop: { message: 12, paragraph: 8, listItem: 4 },
  mobile: { message: 22, paragraph: 12, listItem: 8 },
};

// スマホの入力欄の文は 16px より小さくしない。16px より小さい欄にフォーカスすると、画面を拡大するブラウザが
// ある（index.css の入力欄の決まりと同じ）。
const minimumMobileFieldSize = 16;
// 入力欄の行の高さは、フォントサイズの 1.5 倍（スマホの今の 16px で 24px）。PC の今の 13px でも 24px を保つよう、
// 24px を下限にする。
const composerLineHeightRatio = 1.5;
const minimumComposerLineHeight = 24;
// 1行の入力欄の高さ。タッチの決まりの 44px で、送信の丸と同じ高さに行の真ん中を置く。上下の余白はその残り。
const composerRowHeight = 44;

// px は、長さを 0.01px に丸めた CSS の値にする。割り算の端数（22/13 × 13 など）で、空欄と同じ大きさを入れたのに
// 0.000001px ずれるのを避ける。
function px(value: number): string {
  return `${Math.round(value * 100) / 100}px`;
}

// 返事の文との今の比のまま、小さく出すものの大きさを決める。
function smallerThanReply({ replySize, standardSize, layout }: { replySize: number; standardSize: number; layout: Layout }): string {
  return px(Math.max(minimumSmallTextSize, (replySize * standardSize) / standardConversationFontSize[layout]));
}

function replyLineHeightRatio(spacing: ConversationSpacing, layout: Layout): number {
  if (spacing !== "standard") return lineHeightRatios[spacing];
  return standardReplyLineHeight[layout] / standardConversationFontSize[layout];
}

// conversationLookVariables は、チャットの見た目を、チャットの板に置く CSS 変数にする。会話の文、吹き出し、
// 入力欄はこの変数を読む。mobile は、画面がスマホの組み方（mobileViewportQuery）か。terminalFontStack は、ターミナルが
// 描くフォントの並び（terminalFontChoice.ts）である。
export function conversationLookVariables({ look, mobile, terminalFontStack }: { look: ConversationLook; mobile: boolean; terminalFontStack: string }) {
  const layout: Layout = mobile ? "mobile" : "desktop";
  const replySize = look.fontSize ?? standardConversationFontSize[layout];
  const gaps = look.spacing === "standard" ? standardGaps[layout] : chosenGaps[look.spacing];
  const composerSize = mobile ? Math.max(minimumMobileFieldSize, replySize) : replySize;
  const composerLineHeight = Math.max(minimumComposerLineHeight, composerSize * composerLineHeightRatio);
  return {
    "--conversation-text-size": px(replySize),
    "--conversation-line-height": px(replySize * replyLineHeightRatio(look.spacing, layout)),
    "--conversation-prompt-line-height": px((replySize * standardPromptLineHeight[layout]) / standardConversationFontSize[layout]),
    "--conversation-small-text-size": smallerThanReply({ replySize, standardSize: standardSmallTextSize[layout], layout }),
    "--conversation-code-block-text-size": smallerThanReply({ replySize, standardSize: standardCodeBlockTextSize[layout], layout }),
    "--conversation-font": look.font === "terminal" ? terminalFontStack : "var(--app-font-family)",
    "--conversation-message-gap": px(gaps.message),
    "--conversation-paragraph-gap": px(gaps.paragraph),
    "--conversation-list-item-gap": px(gaps.listItem),
    "--conversation-width": look.width === "full" ? "none" : px(conversationWidths[look.width]),
    "--conversation-composer-text-size": px(composerSize),
    "--conversation-composer-line-height": px(composerLineHeight),
    "--conversation-composer-padding": px((composerRowHeight - composerLineHeight) / 2),
  };
}

// replyTextClass は、Claude の返事の文の大きさ・行の高さ・字体である。書き終えた返事と、書きかけの返事で同じにする。
export const replyTextClass = "text-(length:--conversation-text-size) leading-(--conversation-line-height) font-(family-name:--conversation-font)";
