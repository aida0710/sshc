import { useLayoutEffect, useState, type RefObject } from "react";

// ComposerLayout は、チャットの入力欄の形である。stacked は、ボタンを欄の下の段に分けるか。overflowing は、文が欄の
// 上限の行数を超えていて、欄の中でスクロールして読むか。
export type ComposerLayout = { stacked: boolean; overflowing: boolean };

const singleRow: ComposerLayout = { stacked: false, overflowing: false };

// useComposerLayout は、入力欄の文とカードの幅から、欄の高さを決めて欄に書き、欄の形を返す。カードの幅か、欄の字の
// 大きさが変わったときも測り直す。欄の高さを auto に戻して測ると、高さの動きが毎回そこから始まって動かなくなるので、
// 見えない写しの欄（mirror）に文と幅を入れて測る。写しは、欄と同じ字の大きさと余白を持つ。
export function useComposerLayout({ card, field, mirror, text, maximumLines, textSize }: {
  card: RefObject<HTMLElement | null>;
  field: RefObject<HTMLTextAreaElement | null>;
  mirror: RefObject<HTMLTextAreaElement | null>;
  // text は、測る文である。欄が空のときは、欄に出す案内を渡す。
  text: string;
  maximumLines: number;
  // textSize は、欄の字の大きさ（CSS の値）である。高さは描いた欄から測るので値は使わないが、設定で変わったら
  // 測り直す。
  textSize: string;
}): ComposerLayout {
  const [layout, setLayout] = useState(singleRow);

  useLayoutEffect(() => {
    const cardElement = card.current;
    const fieldElement = field.current;
    const mirrorElement = mirror.current;
    if (cardElement === null || fieldElement === null || mirrorElement === null) return;
    // カードの大きさは、欄が伸び縮みするあいだ毎回変わる。測り直すのは、幅が変わったときだけでよい。
    let measuredWidth: number | null = null;
    const measure = () => {
      if (cardElement.clientWidth === measuredWidth) return;
      measuredWidth = cardElement.clientWidth;
      const measured = measureComposer({ cardElement, fieldElement, mirrorElement, text, maximumLines });
      if (measured === null) return;
      fieldElement.style.height = `${measured.height}px`;
      setLayout((current) => current.stacked === measured.stacked && current.overflowing === measured.overflowing
        ? current
        : { stacked: measured.stacked, overflowing: measured.overflowing });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(cardElement);
    return () => observer.disconnect();
  }, [card, field, mirror, text, maximumLines, textSize]);

  return layout;
}

// measureComposer は、文を写しの欄に入れて測り、欄の高さ（px、枠を含む）と形を返す。カードが描かれていないなど、
// 測れないときは null を返す。
function measureComposer({ cardElement, fieldElement, mirrorElement, text, maximumLines }: {
  cardElement: HTMLElement;
  fieldElement: HTMLTextAreaElement;
  mirrorElement: HTMLTextAreaElement;
  text: string;
  maximumLines: number;
}): (ComposerLayout & { height: number }) | null {
  const fieldStyle = getComputedStyle(fieldElement);
  const cardStyle = getComputedStyle(cardElement);
  const lineHeight = Number.parseFloat(fieldStyle.lineHeight);
  // ボタンの幅は index.css の .sshc-composer-card が決める。
  const buttonSlot = Number.parseFloat(cardStyle.getPropertyValue("--composer-button-slot"));
  const fullWidth = cardElement.clientWidth - Number.parseFloat(cardStyle.paddingLeft) - Number.parseFloat(cardStyle.paddingRight);
  if (!Number.isFinite(lineHeight) || !Number.isFinite(buttonSlot) || fullWidth <= 0) return null;
  const padding = Number.parseFloat(fieldStyle.paddingTop) + Number.parseFloat(fieldStyle.paddingBottom);
  // 欄の高さは枠線を含む（border-box）が、scrollHeight は含まない。
  const border = Number.parseFloat(fieldStyle.borderTopWidth) + Number.parseFloat(fieldStyle.borderBottomWidth);
  const contentHeight = (width: number) => {
    mirrorElement.style.width = `${width}px`;
    // 空の写しは 0 行に測れるので、1行ぶんの文字を入れる。
    mirrorElement.value = text === "" ? " " : text;
    return mirrorElement.scrollHeight;
  };
  const oneLine = lineHeight + padding;
  // ボタンのあいだの幅で1行に収まらなければ、2段にする。
  const stacked = contentHeight(fullWidth - 2 * buttonSlot) > oneLine + lineHeight / 2;
  const content = stacked ? contentHeight(fullWidth) : oneLine;
  const tallest = maximumLines * lineHeight + padding;
  return { height: Math.min(content, tallest) + border, stacked, overflowing: content > tallest };
}
