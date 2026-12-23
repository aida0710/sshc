import type { IDisposable, Terminal } from "@xterm/xterm";
import { kittyPlaceholder } from "./kittyPlaceholderText";

// xterm.js の内部のうち、ここが触るところ。DOM の描き方だけが、字の幅の控え（_widthCache）を持つ。
type WidthCache = { get(characters: string, bold: boolean | number, italic: boolean | number): number };
type Renderer = { _widthCache?: WidthCache };
type RenderService = { _renderer?: { value?: Renderer }; setRenderer(renderer: Renderer): void };
type InternalTerminal = { _core?: { _renderService?: RenderService } };

const blank = " ";

function measurePlaceholdersAsBlank(renderer: Renderer | undefined) {
  const widths = renderer?._widthCache;
  if (widths === undefined) return;
  const get = widths.get;
  widths.get = (characters, bold, italic) =>
    get.call(widths, characters.codePointAt(0) === kittyPlaceholder ? blank : characters, bold, italic);
}

// alignKittyPlaceholders は、DOM で描くときに、置き場所文字の後ろの文字を正しい列に並べる。xterm.js は見えない文字の
// 代わりに空白を置くが、1マスとの幅の差は元の文字ではかって埋める。置き場所文字は書体に無く、幅が1マスと違うので、
// 行の残りがずれる。空白の幅ではからせる。
//
// WebGL と DOM は途中で入れ替わる（webgl.ts）ので、描き方が替わるたびに当て直す。
export function alignKittyPlaceholders(view: Terminal): IDisposable {
  const renderService = (view as unknown as InternalTerminal)._core?._renderService;
  if (renderService === undefined) return { dispose: () => undefined };
  const setRenderer = renderService.setRenderer;
  measurePlaceholdersAsBlank(renderService._renderer?.value);
  renderService.setRenderer = (renderer) => {
    measurePlaceholdersAsBlank(renderer);
    setRenderer.call(renderService, renderer);
  };
  return {
    dispose() {
      renderService.setRenderer = setRenderer;
    },
  };
}
