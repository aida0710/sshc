import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { brightColorKeys, normalColorKeys, paletteColorKeys, paletteColorProperty, type PaletteColorKey, type PaletteColors } from "../terminal/paletteColors";

const colorLabels: Record<PaletteColorKey, MessageKey> = {
  background: "terminal.paletteColor.background",
  foreground: "terminal.paletteColor.foreground",
  cursor: "terminal.paletteColor.cursor",
  selection: "terminal.paletteColor.selection",
  black: "terminal.paletteColor.black",
  red: "terminal.paletteColor.red",
  green: "terminal.paletteColor.green",
  yellow: "terminal.paletteColor.yellow",
  blue: "terminal.paletteColor.blue",
  magenta: "terminal.paletteColor.magenta",
  cyan: "terminal.paletteColor.cyan",
  white: "terminal.paletteColor.white",
  brightBlack: "terminal.paletteColor.brightBlack",
  brightRed: "terminal.paletteColor.brightRed",
  brightGreen: "terminal.paletteColor.brightGreen",
  brightYellow: "terminal.paletteColor.brightYellow",
  brightBlue: "terminal.paletteColor.brightBlue",
  brightMagenta: "terminal.paletteColor.brightMagenta",
  brightCyan: "terminal.paletteColor.brightCyan",
  brightWhite: "terminal.paletteColor.brightWhite",
};

// 地・字・カーソル・選択範囲の4つは、名前と色のコードを横に書いたチップにする。ANSI の8色と明るい8色は、段に名前を
// 付けたタイルにして、同じ色の標準と明るいものを上下にそろえる。
const roleKeys = paletteColorKeys.slice(0, 4);
const tileRows: readonly { caption: MessageKey; keys: readonly PaletteColorKey[] }[] = [
  { caption: "terminal.paletteColorsNormal", keys: normalColorKeys },
  { caption: "terminal.paletteColorsBright", keys: brightColorKeys },
];

// タイルの吹き出しは、段の端のタイルでは段の内側へ寄せ、欄の外へはみ出さないようにする。スマホの組み方は4つずつ
// 2段に並べるので、端は 0・3・4・7 番目、PC は 0・7 番目である。
function tooltipPlace(index: number): string {
  const phone = index % 4 === 0 ? "mobile-layout:left-0 mobile-layout:translate-x-0" : index % 4 === 3 ? "mobile-layout:left-auto mobile-layout:right-0 mobile-layout:translate-x-0" : "";
  const computer = index === 0 ? "desktop-layout:left-0 desktop-layout:translate-x-0" : index === 7 ? "desktop-layout:left-auto desktop-layout:right-0 desktop-layout:translate-x-0" : "";
  return `${phone} ${computer}`;
}

type SwatchesProps = {
  // colors は、配色の 20 の色。用意した配色の色を読むまでは null で、コードを出さない。
  colors: PaletteColors | null;
  // onChange は、色を変えられる配色（自作）のときだけ渡す。無ければ、色を見せるだけにする。
  onChange?: ((colors: PaletteColors) => void) | undefined;
  disabled: boolean;
};

// PaletteColorSwatches は、配色の 20 の色。色の見た目は、外側の要素に当てた配色の CSS の変数で描くので、色を変えた
// 瞬間に見本と同じ色になる。変えられる配色では、どの色も押すと色を選ぶ画面が開く（中に重ねた input[type=color]）。
export function PaletteColorSwatches({ colors, onChange, disabled }: SwatchesProps) {
  const t = useTranslate();
  const swatch = (key: PaletteColorKey) => ({
    colorKey: key,
    label: t(colorLabels[key]),
    code: colors?.[key] ?? "",
    disabled,
    ...(onChange === undefined || colors === null ? {} : { onChange: (value: string) => onChange({ ...colors, [key]: value }) }),
  });
  return (
    <div role="group" aria-label={t("terminal.customPaletteColorsLabel")} className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {roleKeys.map((key) => <RoleChip key={key} {...swatch(key)} />)}
      </div>
      {tileRows.map((row) => (
        <div key={row.caption} className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-x-2.5 mobile-layout:grid-cols-1 mobile-layout:gap-y-1.5">
          <span className="text-xs text-ink-muted">{t(row.caption)}</span>
          <div className="grid max-w-[22rem] grid-cols-8 gap-1.5 mobile-layout:max-w-[13rem] mobile-layout:grid-cols-4">
            {row.keys.map((key, index) => <ColorTile key={key} {...swatch(key)} place={tooltipPlace(index)} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

type SwatchProps = {
  colorKey: PaletteColorKey;
  label: string;
  code: string;
  disabled: boolean;
  onChange?: (value: string) => void;
};

// RoleChip は、地・字・カーソル・選択範囲のチップ。変えられる配色ではチップ全体が色の欄の <label> で、どこを押しても色を選べる。
function RoleChip({ colorKey, label, code, disabled, onChange }: SwatchProps) {
  const body = (
    <>
      <span className="relative size-6 shrink-0">
        <SwatchColor colorKey={colorKey} />
        {onChange === undefined ? null : <ColorInput label={label} code={code} disabled={disabled} onChange={onChange} />}
      </span>
      <span className="text-xs text-ink">{label}</span>
      <span className="font-mono text-2xs text-ink-faint">{code}</span>
    </>
  );
  const chip = "flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1 pr-3";
  if (onChange === undefined) return <span className={chip}>{body}</span>;
  return <label className={`${chip} cursor-pointer transition-colors hover:border-control-line has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent`}>{body}</label>;
}

// ColorTile は、ANSI の色の1つのタイル。名前と色のコードは吹き出しで出す。PC は載せたときとキーボードで移ったときだけ
// 出す（押したタイルに残すと、ほかのタイルに載せた吹き出しと重なる）。スマホは載せられないので、押したタイルに出し、
// 色を選ぶ画面を閉じたあとも残す。
function ColorTile({ colorKey, label, code, disabled, onChange, place }: SwatchProps & { place: string }) {
  const readOnly = onChange === undefined;
  return (
    <span className="group/tile relative aspect-square rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent"
      {...(readOnly ? { role: "img", "aria-label": code === "" ? label : `${label} ${code}` } : {})}>
      <SwatchColor colorKey={colorKey} />
      {readOnly ? null : <ColorInput label={label} code={code} disabled={disabled} onChange={onChange} />}
      <span aria-hidden="true"
        className={`pointer-events-none absolute bottom-full left-1/2 z-10 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-sm bg-ink px-2 py-1 text-2xs text-canvas opacity-0 transition-opacity duration-fade group-hover/tile:opacity-100 group-has-[:focus-visible]/tile:opacity-100 mobile-layout:group-focus-within/tile:opacity-100 ${place}`}>
        {label} <span className="font-mono opacity-70">{code}</span>
      </span>
    </span>
  );
}

// SwatchColor は、色の見た目。外側に当てた配色の CSS の変数で塗り、地に紛れないよう内側に細い線を引く。
function SwatchColor({ colorKey }: { colorKey: PaletteColorKey }) {
  return <span aria-hidden="true" className="absolute inset-0 rounded-md ring-1 ring-line ring-inset" style={{ background: `var(${paletteColorProperty(colorKey)})` }} />;
}

// ColorInput は、色の見た目に重ねた見えない色の欄。押すと、ブラウザの色を選ぶ画面が開く。
function ColorInput({ label, code, disabled, onChange }: { label: string; code: string; disabled: boolean; onChange: (value: string) => void }) {
  return (
    <input type="color" aria-label={label} value={code} disabled={disabled}
      className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      onChange={(event) => onChange(event.target.value)} />
  );
}
