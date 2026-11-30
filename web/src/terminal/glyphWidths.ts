// GlyphAdvance は、層の字体での字の幅である。はかれない字（描かれていない層、jsdom）は undefined になる。
export type GlyphAdvance = (chars: string) => number | undefined;

export type GlyphWidths = {
  // advanceFor は、characters のうちまだはかっていない字をはかり、font での字の幅を返す。
  advanceFor(characters: Iterable<string>, font: string): GlyphAdvance;
  // forget は、はかった幅を捨てる。字体の読み込みが済むと、字体の名前は同じまま字の幅が変わる。
  forget(): void;
};

// createGlyphWidths は、層（選択用の層）の中で字を1つずつ並べて、その字体での幅をはかり、字体が変わるまで覚える。
// 層と同じ要素の中ではかるので、字体に無い字（日本語、罫線）も、層で使われる代わりの字体の幅になる。
export function createGlyphWidths(layer: HTMLElement): GlyphWidths {
  const document = layer.ownerDocument;
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;white-space:pre;letter-spacing:0";
  let measuredFont = "";
  const widths = new Map<string, number>();
  return {
    advanceFor(characters, font) {
      if (font !== measuredFont) {
        widths.clear();
        measuredFont = font;
      }
      const unmeasured = [...new Set(characters)].filter((chars) => !widths.has(chars));
      if (unmeasured.length > 0) {
        // 並べてから読むので、はかるための配置は1回で済む。
        const samples = unmeasured.map((chars) => {
          const sample = document.createElement("span");
          sample.textContent = chars;
          return sample;
        });
        probe.replaceChildren(...samples);
        layer.appendChild(probe);
        samples.forEach((sample, index) => widths.set(unmeasured[index]!, sample.getBoundingClientRect().width));
        probe.remove();
      }
      return (chars) => {
        const width = widths.get(chars);
        return width === undefined || width <= 0 ? undefined : width;
      };
    },
    forget() {
      widths.clear();
    },
  };
}
