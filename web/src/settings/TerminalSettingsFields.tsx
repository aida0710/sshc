import type { LocalShellProfile } from "../api/settings";
import { defaultConversationTint, type ConversationView } from "../conversation/conversationView";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { AppearancePicker } from "../terminal/AppearancePicker";
import { BackgroundPicker } from "../terminal/BackgroundPicker";
import { OptionalColorField } from "./OptionalColorField";
import {
  defaultBrowserScrollbackLines,
  maxBrowserScrollbackLines,
  minBrowserScrollbackLines,
} from "../terminal/browserScrollback";
import { defaultRetainedTerminals, maxRetainedTerminals, minRetainedTerminals } from "../splitView/retainedSessions";
import { fonts } from "../ui/monospaceFonts";
import { palettes } from "../terminal/palettes";
import type { DescribableControlProps } from "../ui/describeControl";
import { useFieldError } from "../ui/fieldError";
import { FieldRow } from "../ui/FieldRow";
import { CheckboxField, control, sizedControl } from "../ui/form";
import type { FieldReset } from "../ui/ResetToDefaultButton";
import { SettingAnchor, SettingRow } from "./SettingRow";
import { useSettingAnchor } from "./settingSpotlight";
import { ChoiceSelect } from "./ChoiceSelect";
import { defaultFontSize, fontSizeRange } from "../terminal/fontSize";
import type { ProgramBackgroundFill } from "../terminal/programBackground";
import { changedFromDefault, defaultMaxSessions, defaultReplayBufferKiB, defaultsOf, maxSessionsRange, replayBufferKiBRange, backgroundNameChanged, type TerminalDraft, type TypedNumber } from "./terminalSettingsDraft";

// The rows of Settings > Terminal, in the groups the page shows together: on a computer each group (or two)
// is a tab, on a phone each is a card. All of them edit the one draft.

export type TerminalGroupProps = {
  draft: TerminalDraft;
  edit: (patch: Partial<TerminalDraft>) => void;
  // problems is what is wrong with a typed number, by its field.
  problems: Partial<Record<TypedNumber["field"], string>>;
};

const unitText = "text-xs text-ink-muted";

// fieldReset は、行の fields を既定に戻す操作（行の名前の右の戻すボタン）。戻した値も下書きに置き、［保存］まで適用しない。
export function fieldReset({ draft, edit }: TerminalGroupProps, fields: readonly (keyof TerminalDraft)[]): FieldReset {
  return { changed: changedFromDefault(draft, fields), onReset: () => edit(defaultsOf(fields)) };
}

// The colour scheme, font, size and background image.
export function TerminalLookFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit, problems } = props;
  return (
    <>
      <SettingRow setting="palette" reset={fieldReset(props, ["palette"])} label={t("terminal.paletteLabel")} hint={t("terminal.paletteHint")}>
        <AppearancePicker
          choices={palettes}
          value={draft.palette}
          onChange={(next) => edit({ palette: next })}
          unchosen={t("terminal.paletteFollowsTheme")}
        />
      </SettingRow>
      <SettingRow setting="font" reset={fieldReset(props, ["font"])} label={t("terminal.fontLabel")} hint={t("terminal.fontHint")}>
        <AppearancePicker
          choices={fonts}
          value={draft.font}
          onChange={(next) => edit({ font: next })}
          unchosen={t("terminal.fontFollowsSystem")}
        />
      </SettingRow>
      <SettingRow setting="font-size" reset={fieldReset(props, ["fontSize"])} label={t("terminal.fontSizeLabel")} hint={t("terminal.fontSizeHint", { size: defaultFontSize })} error={problems.fontSize}>
        <FontSizeInput value={draft.fontSize} onChange={(next) => edit({ fontSize: next })}
          label={t("terminal.fontSizeLabel")} range={fontSizeRange} placeholder={String(defaultFontSize)} />
      </SettingRow>
      <SettingRow setting="background-image" reset={fieldReset(props, ["background", "tint"])} label={t("terminal.backgroundLabel")} hint={t("terminal.backgroundHint")} interactiveChildren>
        <BackgroundPicker
          label={t("terminal.backgroundLabel")}
          value={draft.background}
          onChange={(next) => edit({ background: next })}
          tint={draft.tint}
          onTintChange={(next) => edit({ tint: next })}
          unchosen={t("terminal.backgroundNone")}
          onNameChange={(previous, next) => edit(backgroundNameChanged(draft, previous, next))}
        />
      </SettingRow>
      <SettingRow setting="background-color" reset={fieldReset(props, ["backgroundColor"])} label={t("terminal.backgroundColorLabel")} hint={t("terminal.backgroundColorHint")} interactiveChildren>
        <OptionalColorField
          label={t("terminal.backgroundColorLabel")}
          color={draft.backgroundColor === "" ? null : draft.backgroundColor}
          choiceLabels={{ standard: t("terminal.backgroundColor.palette"), custom: t("terminal.backgroundColor.custom") }}
          startFrom={{ variable: "--ui-term-bg", withoutStyles: "#14141a" }} // palette-exempt
          // 地の色は、その上に載る文字と見分けられないと困る。文字の色は、選んでいる配色のものと比べる。
          contrastAgainst="--ui-term-fg"
          contrastPalette={draft.palette}
          labels={{ picker: t("terminal.backgroundColor.picker"), code: t("terminal.backgroundColor.code"), lowContrast: t("terminal.backgroundColorLowContrast") }}
          onChange={(next) => edit({ backgroundColor: next ?? "" })}
        />
      </SettingRow>
      <ProgramBackgroundField {...props} />
    </>
  );
}

const programBackgroundChoices: readonly { value: ProgramBackgroundFill; label: MessageKey }[] = [
  { value: "off", label: "terminal.programBackground.off" },
  { value: "auto", label: "terminal.programBackground.auto" },
  { value: "always", label: "terminal.programBackground.always" },
];

// プログラムが塗った背景色を余白にも使うか（terminal/programBackground.ts）。ヘッダーを合わせるかは、使うときだけ選べる。
function ProgramBackgroundField(props: TerminalGroupProps) {
  const { draft, edit } = props;
  const t = useTranslate();
  return (
    <SettingRow setting="program-background" reset={fieldReset(props, ["programBackground", "programBackgroundHeader"])}
      label={t("terminal.programBackgroundLabel")} hint={t("terminal.programBackgroundHint")}
      actions={draft.programBackground === "off" ? undefined : (
        <CheckboxField label={t("terminal.programBackgroundHeaderLabel")} checked={draft.programBackgroundHeader}
          onChange={(checked) => edit({ programBackgroundHeader: checked })} />
      )}>
      <ChoiceSelect value={draft.programBackground}
        choices={programBackgroundChoices.map((choice) => ({ value: choice.value, label: t(choice.label) }))}
        onChange={(next) => edit({ programBackground: next })} />
    </SettingRow>
  );
}

// FontSizeInput は、フォントサイズの欄と単位である。FieldRow は渡した部品に説明を結び付けるので、説明を欄へ渡す。
// 単位を名前の一部として読ませないよう、欄は自分の名前（label）を持つ。placeholder は、空欄のときに使う大きさである。
export function FontSizeInput({ value, onChange, label, range, placeholder, ...description }: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  range: { readonly min: number; readonly max: number };
  placeholder: string;
} & DescribableControlProps) {
  return (
    <span className="flex items-center gap-2">
      <input
        type="number"
        min={range.min}
        max={range.max}
        aria-label={label}
        {...description}
        className={`${sizedControl("w-[110px]")} font-mono`}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <span aria-hidden="true" className={unitText}>px</span>
    </span>
  );
}

// The limits on one row. Reconnecting and the connection log are global settings (GeneralSettingsSection).
// screen は画面が持つ上限（ブラウザのスクロールバックと保持するターミナル）、engine は sshc エンジンが持つ上限
// （最大セッション数と再生バッファ）。
export function TerminalLimitFields({ limits, ...props }: TerminalGroupProps & { limits: "screen" | "engine" }) {
  const t = useTranslate();
  const { draft, edit, problems } = props;
  return (
    <FieldRow
      label={t("terminal.limitsLabel")}
      hint={limits === "screen" ? t("terminal.limitsHint") : undefined}
      reset={fieldReset(props, limits === "screen" ? ["browserScrollbackLines", "retainedTerminals"] : ["maxSessions", "scrollback"])}
      interactiveChildren
    >
      {limits === "screen"
        ? <ScreenLimitInputs draft={draft} edit={edit} problems={problems} />
        : <EngineLimitInputs draft={draft} edit={edit} problems={problems} />}
    </FieldRow>
  );
}

// One limit: its short name, its input and its unit. Below sm the limits stack, and their three parts line up in
// columns (the parent's grid) rather than starting wherever the name happens to end.
const limitLabel = "col-span-3 grid grid-cols-subgrid items-center sm:inline-flex sm:gap-2";

const limitRow = `grid grid-cols-[max-content_max-content_minmax(0,1fr)] items-center gap-x-2 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-[18px] ${unitText}`;

// 1行の数を、文のように並べる。欄の横の短い語は並べて初めて意味が通るので、どの欄も自分の名前を全部持ち、
// 行の説明を受け取る。
function EngineLimitInputs({ draft, edit, problems, ...description }: TerminalGroupProps & DescribableControlProps) {
  const t = useTranslate();
  const maxSessions = useFieldError(problems.maxSessions ?? "", description);
  const scrollback = useFieldError(problems.scrollback ?? "", description);
  const maxSessionsAnchor = useSettingAnchor<HTMLLabelElement>("max-sessions");
  const scrollbackAnchor = useSettingAnchor<HTMLLabelElement>("replay-buffer");
  return (
    <span className={limitRow}>
      <label {...maxSessionsAnchor} className={limitLabel}>
        {t("terminal.maxSessionsShort")}
        <input
          type="number"
          min={maxSessionsRange.min}
          max={maxSessionsRange.max}
          aria-label={t("terminal.maxSessionsLabel")}
          {...maxSessions}
          className={`${sizedControl("w-[72px]")} font-mono`}
          value={draft.maxSessions}
          placeholder={String(defaultMaxSessions)}
          onChange={(event) => edit({ maxSessions: event.target.value })}
        />
      </label>
      <label {...scrollbackAnchor} className={limitLabel}>
        {t("terminal.scrollbackShort")}
        <input
          type="number"
          min={replayBufferKiBRange.min}
          max={replayBufferKiBRange.max}
          aria-label={t("terminal.scrollbackLabel")}
          {...scrollback}
          className={`${sizedControl("w-[84px]")} font-mono`}
          value={draft.scrollback}
          placeholder={String(defaultReplayBufferKiB)}
          onChange={(event) => edit({ scrollback: event.target.value })}
        />
        KiB
      </label>
    </span>
  );
}

function ScreenLimitInputs({ draft, edit, problems, ...description }: TerminalGroupProps & DescribableControlProps) {
  const t = useTranslate();
  const browserScrollback = useFieldError(problems.browserScrollbackLines ?? "", description);
  const retainedTerminals = useFieldError(problems.retainedTerminals ?? "", description);
  const browserScrollbackAnchor = useSettingAnchor<HTMLLabelElement>("browser-scrollback");
  const retainedTerminalsAnchor = useSettingAnchor<HTMLLabelElement>("hidden-terminals");
  return (
    <span className={limitRow}>
      <label {...browserScrollbackAnchor} className={limitLabel}>
        {t("terminal.browserScrollbackShort")}
        <input
          type="number"
          min={minBrowserScrollbackLines}
          max={maxBrowserScrollbackLines}
          aria-label={t("terminal.browserScrollbackLabel")}
          {...browserScrollback}
          className={`${sizedControl("w-[84px]")} font-mono`}
          value={draft.browserScrollbackLines}
          placeholder={String(defaultBrowserScrollbackLines)}
          onChange={(event) => edit({ browserScrollbackLines: event.target.value })}
        />
        {t("terminal.linesUnit")}
      </label>
      <label {...retainedTerminalsAnchor} className={limitLabel}>
        {t("terminal.retainedTerminalsShort")}
        <input
          type="number"
          min={minRetainedTerminals}
          max={maxRetainedTerminals}
          aria-label={t("terminal.retainedTerminalsLabel")}
          {...retainedTerminals}
          className={`${sizedControl("w-[64px]")} font-mono`}
          value={draft.retainedTerminals}
          placeholder={String(defaultRetainedTerminals)}
          onChange={(event) => edit({ retainedTerminals: event.target.value })}
        />
      </label>
    </span>
  );
}

// Where a local shell starts and which shell it is.
export function TerminalStartFields({ profiles, ...props }: TerminalGroupProps & { profiles: LocalShellProfile[] }) {
  const t = useTranslate();
  const { draft, edit } = props;
  return (
    <>
      <SettingRow setting="start-directory" reset={fieldReset(props, ["startDirectory"])} label={t("terminal.startLabel")} hint={t("terminal.startHint")}>
        <input
          type="text"
          className={`${control} font-mono`}
          value={draft.startDirectory}
          spellCheck={false}
          placeholder="~/"
          onChange={(event) => edit({ startDirectory: event.target.value })}
        />
      </SettingRow>
      <SettingRow setting="local-shell" reset={fieldReset(props, ["localShellProfile"])} label={t("terminal.localShellProfileLabel")} hint={t("terminal.localShellProfileHint")}>
        <select
          className={control}
          value={draft.localShellProfile}
          disabled={profiles.length === 0}
          onChange={(event) => edit({ localShellProfile: event.target.value })}
        >
          <option value="">{t("terminal.localShellProfileSystem")}</option>
          {profiles.filter((profile) => profile.id !== "default").map((profile) => (
            <option key={profile.id} value={profile.id}>{profile.label} — {profile.path}</option>
          ))}
        </select>
      </SettingRow>
    </>
  );
}

type Switch = "copyOnSelect" | "rightClickPaste" | "jisYenBackslash" | "composerEnterSends" | "webgl" | "ligatures" | "statusLine" | "commandMarks" | "stickyCommand" | "commandScrollbarMarks"
  | "scrollOnInput" | "altClickMovesCursor" | "macOptionIsMeta";

// In reading order: two to a row on a computer.
// setting は索引（settingsItems.ts）の項目の id。チェックボックスは押せば既定に戻るので、戻すボタンは出さない。
const switches: { key: Switch; setting: string; label: MessageKey; hint: MessageKey }[] = [
  { key: "copyOnSelect", setting: "copy-on-select", label: "terminal.copyOnSelectLabel", hint: "terminal.copyOnSelectHint" },
  { key: "rightClickPaste", setting: "right-click-paste", label: "terminal.rightClickPasteLabel", hint: "terminal.rightClickPasteHint" },
  { key: "jisYenBackslash", setting: "jis-yen-backslash", label: "terminal.jisYenBackslashLabel", hint: "terminal.jisYenBackslashHint" },
  { key: "composerEnterSends", setting: "composer-enter-sends", label: "terminal.composerEnterSendsLabel", hint: "terminal.composerEnterSendsHint" },
  { key: "webgl", setting: "webgl", label: "terminal.webglLabel", hint: "terminal.webglHint" },
  { key: "ligatures", setting: "ligatures", label: "terminal.ligaturesLabel", hint: "terminal.ligaturesHint" },
  { key: "statusLine", setting: "status-line", label: "terminal.statusLineLabel", hint: "terminal.statusLineHint" },
  { key: "commandMarks", setting: "command-marks", label: "terminal.commandMarksLabel", hint: "terminal.commandMarksHint" },
  { key: "stickyCommand", setting: "sticky-command", label: "terminal.stickyCommandLabel", hint: "terminal.stickyCommandHint" },
  { key: "commandScrollbarMarks", setting: "command-scrollbar-marks", label: "terminal.commandScrollbarMarksLabel", hint: "terminal.commandScrollbarMarksHint" },
  { key: "scrollOnInput", setting: "scroll-on-input", label: "terminal.scrollOnInputLabel", hint: "terminal.scrollOnInputHint" },
  { key: "altClickMovesCursor", setting: "alt-click-moves-cursor", label: "terminal.altClickMovesCursorLabel", hint: "terminal.altClickMovesCursorHint" },
  { key: "macOptionIsMeta", setting: "mac-option-is-meta", label: "terminal.macOptionIsMetaLabel", hint: "terminal.macOptionIsMetaHint" },
];

// The clipboard, keyboard and drawing switches, in two columns with a line between rows. The first row of
// each column has no line above it, as the first row of a form.
export function TerminalSwitches({ draft, edit }: TerminalGroupProps) {
  const t = useTranslate();
  return (
    <div className="grid lg:grid-cols-2 lg:gap-x-6">
      {switches.map(({ key, setting, label, hint }) => (
        <SettingAnchor key={key} setting={setting} className="border-t border-line py-3 first:border-t-0 first:pt-0.5 lg:[&:nth-child(2)]:border-t-0 lg:[&:nth-child(2)]:pt-0.5">
          <CheckboxField label={t(label)} hint={t(hint)} checked={draft[key]} onChange={(checked) => edit({ [key]: checked })} />
        </SettingAnchor>
      ))}
    </div>
  );
}

const conversationViews: { value: ConversationView; label: MessageKey }[] = [
  { value: "terminal", label: "conversation.viewTerminal" },
  { value: "split", label: "conversation.viewSplit" },
  { value: "conversation", label: "conversation.viewConversation" },
];

// Claude Code が動いているターミナルを、初めにどの形で出すか。
export function ConversationViewField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  return (
    <SettingRow setting="conversation-view" reset={fieldReset(props, ["conversationView"])} label={t("terminal.conversationViewLabel")} hint={t("terminal.conversationViewHint")}>
      <ChoiceSelect value={draft.conversationView} choices={conversationViews.map((view) => ({ value: view.value, label: t(view.label) }))}
        onChange={(next) => edit({ conversationView: next })} />
    </SettingRow>
  );
}

// Claude Code のチャットの後ろに背景の画像を出すか、どの画像を出すか、その上にかぶせる濃さと、チャットの地の色。
// 画像を選ばなければ、ターミナルで選んだものを使う。濃さをターミナルと別にするのは、チャットの文が画像のすぐ上に
// 載るためである。
export function ConversationBackgroundField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const tint = draft.conversationTint ?? defaultConversationTint;
  return (
    <>
      <SettingAnchor setting="conversation-background" className="flex flex-col gap-2 border-t border-line py-3">
        <CheckboxField label={t("terminal.conversationBackgroundLabel")} hint={t("terminal.conversationBackgroundHint")} checked={draft.conversationBackground}
          onChange={(checked) => edit({ conversationBackground: checked })} />
        {draft.conversationBackground ? (
          <div className="flex flex-col gap-3 pl-7">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-ink-muted">{t("terminal.conversationImageLabel")}</span>
              <BackgroundPicker
                label={t("terminal.conversationImageLabel")}
                value={draft.conversationBackgroundImage}
                onChange={(next) => edit({ conversationBackgroundImage: next })}
                unchosen={t("terminal.conversationImageSameAsTerminal")}
              onNameChange={(previous, next) => edit(backgroundNameChanged(draft, previous, next))}
              />
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-ink-muted">{t("terminal.conversationTintLabel")} · {tint}</span>
              <input type="range" min={0} max={100} step={5} value={tint} onChange={(event) => edit({ conversationTint: Number(event.target.value) })} />
            </label>
          </div>
        ) : null}
      </SettingAnchor>
      <SettingRow setting="conversation-background-color" reset={fieldReset(props, ["conversationBackgroundColor"])} label={t("terminal.conversationColorLabel")} interactiveChildren>
        <OptionalColorField
          label={t("terminal.conversationColorLabel")}
          color={draft.conversationBackgroundColor === "" ? null : draft.conversationBackgroundColor}
          choiceLabels={{ standard: t("terminal.conversationColor.theme"), custom: t("terminal.backgroundColor.custom") }}
          startFrom={{ variable: "--ui-canvas", withoutStyles: "#14141a" }} // palette-exempt
          // 地の色は、その上に載る文字と見分けられないと困る。
          contrastAgainst="--ui-ink"
          labels={{ picker: t("terminal.conversationColor.picker"), code: t("terminal.conversationColor.code"), lowContrast: t("terminal.conversationColorLowContrast") }}
          onChange={(next) => edit({ conversationBackgroundColor: next ?? "" })}
        />
      </SettingRow>
    </>
  );
}

// チャットの操作: PC の入力欄で Enter が送るかと、さかのぼったときに前の発言を自動で読み込むか。
export function ConversationBehaviourFields({ draft, edit }: TerminalGroupProps) {
  const t = useTranslate();
  return (
    <div className="flex flex-col gap-3 border-t border-line py-3">
      <SettingAnchor setting="conversation-enter-sends">
        <CheckboxField label={t("terminal.conversationEnterSendsLabel")} hint={t("terminal.conversationEnterSendsHint")} checked={draft.conversationEnterSends}
          onChange={(checked) => edit({ conversationEnterSends: checked })} />
      </SettingAnchor>
      <SettingAnchor setting="conversation-load-earlier">
        <CheckboxField label={t("terminal.conversationAutoLoadEarlierLabel")} hint={t("terminal.conversationAutoLoadEarlierHint")} checked={draft.conversationAutoLoadEarlier}
          onChange={(checked) => edit({ conversationAutoLoadEarlier: checked })} />
      </SettingAnchor>
    </div>
  );
}

// 開き直すときに Claude Code を同じ会話で起動し直すかを選ばせるかは、sshc エンジンが読む。
export function RestartProgramsField({ draft, edit }: TerminalGroupProps) {
  const t = useTranslate();
  return (
    <SettingAnchor setting="restart-programs">
      <CheckboxField label={t("terminal.restartProgramsLabel")} hint={t("terminal.restartProgramsHint")}
        checked={draft.restartPrograms} onChange={(checked) => edit({ restartPrograms: checked })} />
    </SettingAnchor>
  );
}

// 閉じたセッションを戻せる時間の選択肢。値は秒で、"" は既定（sshc エンジンの既定の 30 秒）。
const undoCloseChoices: readonly { value: string; label: MessageKey }[] = [
  { value: "", label: "terminal.undoCloseDefault" },
  { value: "0", label: "terminal.undoCloseOff" },
  { value: "10", label: "terminal.undoClose10Seconds" },
  { value: "60", label: "terminal.undoClose1Minute" },
  { value: "120", label: "terminal.undoClose2Minutes" },
  { value: "300", label: "terminal.undoClose5Minutes" },
];

// 閉じたセッションを戻せる時間は、sshc エンジンが読む（そのあいだ、閉じたセッションのプロセスを止めずに持つ）。
export function UndoCloseTimeField(props: TerminalGroupProps) {
  const { draft, edit } = props;
  const t = useTranslate();
  // 選択肢に無い秒数（設定のファイルを手で書いたもの）も、その値のまま選んでいるように見せる。
  const current = draft.undoCloseSeconds === undefined ? "" : String(draft.undoCloseSeconds);
  const choices = undoCloseChoices.some((choice) => choice.value === current)
    ? undoCloseChoices.map((choice) => ({ value: choice.value, label: t(choice.label) }))
    : [...undoCloseChoices.map((choice) => ({ value: choice.value, label: t(choice.label) })), { value: current, label: t("terminal.undoCloseSeconds", { seconds: current }) }];
  return (
    <SettingRow setting="undo-close" reset={fieldReset(props, ["undoCloseSeconds"])} label={t("terminal.undoCloseLabel")} hint={t("terminal.undoCloseHint")}>
      <ChoiceSelect value={current} choices={choices}
        onChange={(next) => edit({ undoCloseSeconds: next === "" ? undefined : Number(next) })} />
    </SettingRow>
  );
}

// sessionTitleChoices は、セッションの名前の付け方である。保存するのは2つのスイッチ（前面のプログラムを読むか、
// シェルの名前より作った名前を先に出すか）で、読まないときは先に出すかを問わないので、3つから選ぶ形にする。
const sessionTitleChoices = [
  { value: "program", label: "terminal.sessionTitleProgram", settings: { runningCommandTitle: true, preferGeneratedTitle: true } },
  { value: "shellWithCommand", label: "terminal.sessionTitleShellWithCommand", settings: { runningCommandTitle: true, preferGeneratedTitle: false } },
  { value: "shell", label: "terminal.sessionTitleShell", settings: { runningCommandTitle: false, preferGeneratedTitle: true } },
] as const satisfies readonly { value: string; label: MessageKey; settings: Pick<TerminalDraft, "runningCommandTitle" | "preferGeneratedTitle"> }[];

function sessionTitleChoiceOf(draft: Pick<TerminalDraft, "runningCommandTitle" | "preferGeneratedTitle">): string {
  if (!draft.runningCommandTitle) return "shell";
  return draft.preferGeneratedTitle ? "program" : "shellWithCommand";
}

// セッションの名前の付け方は、sshc エンジンが読む。
export function SessionTitleField(props: TerminalGroupProps) {
  const { draft, edit } = props;
  const t = useTranslate();
  return (
    <SettingRow setting="session-title" reset={fieldReset(props, ["runningCommandTitle", "preferGeneratedTitle"])} label={t("terminal.sessionTitleLabel")} hint={t("terminal.sessionTitleHint")}>
      <ChoiceSelect value={sessionTitleChoiceOf(draft)}
        choices={sessionTitleChoices.map((choice) => ({ value: choice.value, label: t(choice.label) }))}
        onChange={(next) => {
          const chosen = sessionTitleChoices.find((choice) => choice.value === next);
          if (chosen !== undefined) edit(chosen.settings);
        }} />
    </SettingRow>
  );
}
