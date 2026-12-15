import { useId, useState } from "react";
import type { DownloadableFont } from "../api/fonts";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { formatBytes } from "../ui/format";
import { fieldErrorText } from "../ui/form";
import { ProgressLine } from "../ui/ProgressLine";
import { Button } from "../ui/surface";
import { fontLibrary } from "./fontLibrary";
import { fontSampleImage, fontSamples } from "./fontSample";
import { useDownloadedFont } from "./useFontLibrary";

// FontChoice は、カード1枚分の選択肢。download を持つものは、ダウンロードするまで選べない。
export type FontChoice = {
  name: string;
  label: string;
  // stack は、見本を描くフォントの並び。
  stack: string;
  download?: DownloadableFont;
};

const failureKeys: Record<NonNullable<DownloadableFont["failure"]>, MessageKey> = {
  unreachable: "font.failedUnreachable",
  mismatch: "font.failedMismatch",
  not_stored: "font.failedNotStored",
};

// FontCards は、フォントを、そのフォントで描いた見本つきのカードから選ぶ欄。まだダウンロードしていないフォントの
// カードには、大きさと［ダウンロード］を出す。選ぶのは radio で、矢印キーで隣へ移れる。
export function FontCards({ value, choices, use, label, hintId, onChange }: {
  value: string;
  choices: readonly FontChoice[];
  use: DownloadableFont["use"];
  label: string;
  hintId?: string;
  onChange: (name: string) => void;
}) {
  const group = useId();
  return (
    <div role="radiogroup" aria-label={label} aria-describedby={hintId} className="grid grid-cols-1 gap-2.5 @md:grid-cols-2 @3xl:grid-cols-3">
      {choices.map((choice) => (
        <FontCard key={choice.name} group={group} choice={choice} checked={value === choice.name} sample={fontSamples[use]} onChoose={() => onChange(choice.name)} />
      ))}
    </div>
  );
}

function FontCard({ group, choice, checked, sample, onChoose }: {
  group: string;
  choice: FontChoice;
  checked: boolean;
  sample: string;
  onChoose: () => void;
}) {
  const { download } = choice;
  const here = download === undefined || download.status === "downloaded";
  // 見本を描くのに要るので、このマシンにあるフォントは、選んでいなくても読み込む。
  useDownloadedFont(download?.status === "downloaded" ? download.name : "");
  return (
    <div className="flex min-w-0 flex-col rounded-inset border border-line bg-card transition-colors has-[:checked]:border-accent has-[:checked]:ring-1 has-[:checked]:ring-accent has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-accent">
      <label className={`flex min-w-0 flex-1 flex-col gap-1.5 p-3 ${here ? "cursor-pointer" : ""}`}>
        <input type="radio" name={group} value={choice.name} checked={checked} disabled={!here && !checked} onChange={onChoose} className="peer sr-only" />
        <span className="truncate text-ui text-ink-muted peer-checked:font-medium peer-checked:text-ink" title={choice.label}>{choice.label}</span>
        {here
          ? <span aria-hidden="true" className="truncate text-base text-ink" style={{ fontFamily: choice.stack, fontVariantLigatures: "none" }}>{sample}</span>
          : <FontSampleImage name={choice.name} />}
      </label>
      {download === undefined ? null : <FontDownload font={download} chosen={checked} />}
    </div>
  );
}

// FontSampleImage は、まだダウンロードしていないフォントの見本。絵の字の形だけを、文字の色で塗る。
function FontSampleImage({ name }: { name: string }) {
  const image = `url("${fontSampleImage(name)}")`;
  return (
    <span aria-hidden="true" className="flex h-6 items-center text-base">
      <span className="h-[1.25em] w-full bg-ink" style={{ maskImage: image, maskSize: "auto 100%", maskRepeat: "no-repeat" }} />
    </span>
  );
}

// FontDownload は、カードの下の、ダウンロード・進み具合・削除の帯。選んでいるフォントも削除できる。選択は同期され、
// ほかのマシンやほかのプリセットも同じ名前を指すので、削除では変えず、このマシンにフォントが無いことを伝える。
function FontDownload({ font, chosen }: { font: DownloadableFont; chosen: boolean }) {
  const t = useTranslate();
  const [requestFailed, setRequestFailed] = useState(false);
  const size = formatBytes(font.bytes);
  const here = font.status === "downloaded";
  const problem = requestFailed ? t("font.requestFailed") : font.failure === undefined ? "" : t(failureKeys[font.failure]);

  function ask(request: Promise<void>) {
    setRequestFailed(false);
    void request.catch(() => setRequestFailed(true));
  }

  return (
    <div className="flex flex-col gap-1.5 px-3 pb-3">
      {font.status === "downloading" ? (
        <DownloadProgress font={font} size={size} onCancel={() => ask(fontLibrary.remove(font.name))} />
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-ink-faint">{size}</span>
          {here
            ? <Button small aria-label={t("font.removeOf", { name: font.label })} onClick={() => ask(fontLibrary.remove(font.name))}>{t("font.remove")}</Button>
            : <Button small aria-label={t("font.downloadOf", { name: font.label, size })} onClick={() => ask(fontLibrary.download(font.name))}>{t("font.download")}</Button>}
        </div>
      )}
      {chosen && !here ? <span className="text-xs text-ink-muted">{t("font.notOnThisMachine")}</span> : null}
      {problem === "" ? null : <span role="alert" className={fieldErrorText}>{problem}</span>}
    </div>
  );
}

function DownloadProgress({ font, size, onCancel }: { font: DownloadableFont; size: string; onCancel: () => void }) {
  const t = useTranslate();
  const percent = Math.floor((font.receivedBytes / font.bytes) * 100);
  return (
    <div className="flex flex-col gap-2">
      <span className="text-accent"><ProgressLine label={t("font.downloadingOf", { name: font.label })} percent={percent} /></span>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs tabular-nums text-ink-muted">{t("font.progress", { percent, received: formatBytes(font.receivedBytes), size })}</span>
        <Button small aria-label={t("font.cancelOf", { name: font.label })} onClick={onCancel}>{t("font.cancel")}</Button>
      </div>
    </div>
  );
}
