import type { LocalShellProfile } from "../api/settings";
import { defaultConversationTint, type ConversationView } from "../conversation/conversationView";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { AppearancePicker } from "../terminal/AppearancePicker";
import { BackgroundPicker } from "../terminal/BackgroundPicker";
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
import { defaultFontSize, fontSizeRange } from "../terminal/fontSize";
import { defaultMaxSessions, defaultReplayBufferKiB, maxSessionsRange, replayBufferKiBRange, type TerminalDraft, type TypedNumber } from "./terminalSettingsDraft";

// The rows of Settings > Terminal, in the groups the page shows together: on a computer each group (or two)
// is a tab, on a phone each is a card. All of them edit the one draft.

export type TerminalGroupProps = {
  draft: TerminalDraft;
  edit: (patch: Partial<TerminalDraft>) => void;
  // problems is what is wrong with a typed number, by its field.
  problems: Partial<Record<TypedNumber["field"], string>>;
};

const unitText = "text-xs text-ink-muted";

// The colour scheme, font, size and background image.
export function TerminalLookFields({ draft, edit, problems }: TerminalGroupProps) {
  const t = useTranslate();
  return (
    <>
      <FieldRow label={t("terminal.paletteLabel")} hint={t("terminal.paletteHint")}>
        <AppearancePicker
          choices={palettes}
          value={draft.palette}
          onChange={(next) => edit({ palette: next })}
          unchosen={t("terminal.paletteFollowsTheme")}
        />
      </FieldRow>
      <FieldRow label={t("terminal.fontLabel")} hint={t("terminal.fontHint")}>
        <AppearancePicker
          choices={fonts}
          value={draft.font}
          onChange={(next) => edit({ font: next })}
          unchosen={t("terminal.fontFollowsSystem")}
        />
      </FieldRow>
      <FieldRow label={t("terminal.fontSizeLabel")} hint={t("terminal.fontSizeHint", { size: defaultFontSize })} error={problems.fontSize}>
        <FontSizeInput value={draft.fontSize} onChange={(next) => edit({ fontSize: next })} />
      </FieldRow>
      <FieldRow label={t("terminal.backgroundLabel")} hint={t("terminal.backgroundHint")} interactiveChildren>
        <BackgroundPicker
          value={draft.background}
          onChange={(next) => edit({ background: next })}
          tint={draft.tint}
          onTintChange={(next) => edit({ tint: next })}
          unchosen={t("terminal.backgroundNone")}
        />
      </FieldRow>
    </>
  );
}

// FontSizeInput is the size and its unit. FieldRow describes the control it is given, so the description is
// passed on to the input. The input keeps its own name so the unit is not read as part of it.
function FontSizeInput({ value, onChange, ...description }: { value: string; onChange: (value: string) => void } & DescribableControlProps) {
  const t = useTranslate();
  return (
    <span className="flex items-center gap-2">
      <input
        type="number"
        min={fontSizeRange.min}
        max={fontSizeRange.max}
        aria-label={t("terminal.fontSizeLabel")}
        {...description}
        className={`${sizedControl("w-[110px]")} font-mono`}
        value={value}
        placeholder={String(defaultFontSize)}
        onChange={(event) => onChange(event.target.value)}
      />
      <span aria-hidden="true" className={unitText}>px</span>
    </span>
  );
}

// The limits on one row. Reconnecting and the connection log are global settings (GeneralSettingsSection).
// screen は画面が持つ上限（ブラウザのスクロールバックと保持するターミナル）、engine は sshc エンジンが持つ上限
// （最大セッション数と再生バッファ）。
export function TerminalLimitFields({ draft, edit, problems, limits }: TerminalGroupProps & { limits: "screen" | "engine" }) {
  const t = useTranslate();
  return (
    <FieldRow
      label={t("terminal.limitsLabel")}
      hint={limits === "screen" ? t("terminal.limitsHint") : undefined}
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
  return (
    <span className={limitRow}>
      <label className={limitLabel}>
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
      <label className={limitLabel}>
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
  return (
    <span className={limitRow}>
      <label className={limitLabel}>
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
      <label className={limitLabel}>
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
export function TerminalStartFields({ draft, edit, profiles }: TerminalGroupProps & { profiles: LocalShellProfile[] }) {
  const t = useTranslate();
  return (
    <>
      <FieldRow label={t("terminal.startLabel")} hint={t("terminal.startHint")}>
        <input
          type="text"
          className={`${control} font-mono`}
          value={draft.startDirectory}
          spellCheck={false}
          placeholder="~/"
          onChange={(event) => edit({ startDirectory: event.target.value })}
        />
      </FieldRow>
      <FieldRow label={t("terminal.localShellProfileLabel")} hint={t("terminal.localShellProfileHint")}>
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
      </FieldRow>
    </>
  );
}

type Switch = "copyOnSelect" | "rightClickPaste" | "jisYenBackslash" | "composerEnterSends" | "webgl" | "ligatures" | "statusLine" | "commandMarks" | "stickyCommand" | "commandScrollbarMarks";

// In reading order: two to a row on a computer.
const switches: { key: Switch; label: MessageKey; hint: MessageKey }[] = [
  { key: "copyOnSelect", label: "terminal.copyOnSelectLabel", hint: "terminal.copyOnSelectHint" },
  { key: "rightClickPaste", label: "terminal.rightClickPasteLabel", hint: "terminal.rightClickPasteHint" },
  { key: "jisYenBackslash", label: "terminal.jisYenBackslashLabel", hint: "terminal.jisYenBackslashHint" },
  { key: "composerEnterSends", label: "terminal.composerEnterSendsLabel", hint: "terminal.composerEnterSendsHint" },
  { key: "webgl", label: "terminal.webglLabel", hint: "terminal.webglHint" },
  { key: "ligatures", label: "terminal.ligaturesLabel", hint: "terminal.ligaturesHint" },
  { key: "statusLine", label: "terminal.statusLineLabel", hint: "terminal.statusLineHint" },
  { key: "commandMarks", label: "terminal.commandMarksLabel", hint: "terminal.commandMarksHint" },
  { key: "stickyCommand", label: "terminal.stickyCommandLabel", hint: "terminal.stickyCommandHint" },
  { key: "commandScrollbarMarks", label: "terminal.commandScrollbarMarksLabel", hint: "terminal.commandScrollbarMarksHint" },
];

// The clipboard, keyboard and drawing switches, in two columns with a line between rows. The first row of
// each column has no line above it, as the first row of a form.
export function TerminalSwitches({ draft, edit }: TerminalGroupProps) {
  const t = useTranslate();
  return (
    <div className="grid lg:grid-cols-2 lg:gap-x-6">
      {switches.map(({ key, label, hint }) => (
        <div key={key} className="border-t border-line py-3 first:border-t-0 first:pt-0.5 lg:[&:nth-child(2)]:border-t-0 lg:[&:nth-child(2)]:pt-0.5">
          <CheckboxField label={t(label)} hint={t(hint)} checked={draft[key]} onChange={(checked) => edit({ [key]: checked })} />
        </div>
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
export function ConversationViewField({ draft, edit }: TerminalGroupProps) {
  const t = useTranslate();
  return (
    <FieldRow label={t("terminal.conversationViewLabel")} hint={t("terminal.conversationViewHint")}>
      <select className={control} value={draft.conversationView}
        onChange={(event) => edit({ conversationView: conversationViews.find((view) => view.value === event.target.value)?.value ?? "terminal" })}>
        {conversationViews.map((view) => <option key={view.value} value={view.value}>{t(view.label)}</option>)}
      </select>
    </FieldRow>
  );
}

// Claude Code のチャットの後ろに、ターミナルの背景の画像を出すかと、その上にかぶせる濃さ。画像はターミナルで選んだ
// ものを使う。濃さをターミナルと別にするのは、チャットの文が画像のすぐ上に載るためである。
export function ConversationBackgroundField({ draft, edit }: TerminalGroupProps) {
  const t = useTranslate();
  const tint = draft.conversationTint ?? defaultConversationTint;
  return (
    <div className="flex flex-col gap-2 border-t border-line py-3">
      <CheckboxField label={t("terminal.conversationBackgroundLabel")} hint={t("terminal.conversationBackgroundHint")} checked={draft.conversationBackground}
        onChange={(checked) => edit({ conversationBackground: checked })} />
      {draft.conversationBackground ? (
        <label className="flex flex-col gap-1 pl-7">
          <span className="text-xs text-ink-muted">{t("terminal.conversationTintLabel")} · {tint}</span>
          <input type="range" min={0} max={100} step={5} value={tint} onChange={(event) => edit({ conversationTint: Number(event.target.value) })} />
        </label>
      ) : null}
    </div>
  );
}

// 動いているコマンドの名前をセッションの名前に出すかは、sshc エンジンが読む。
export function RunningCommandTitleField({ draft, edit }: TerminalGroupProps) {
  const t = useTranslate();
  return (
    <CheckboxField label={t("terminal.runningCommandTitleLabel")} hint={t("terminal.runningCommandTitleHint")}
      checked={draft.runningCommandTitle} onChange={(checked) => edit({ runningCommandTitle: checked })} />
  );
}
