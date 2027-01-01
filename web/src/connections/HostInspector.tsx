import { useCallback, useEffect, useState } from "react";
import type { HostDetail, HostMetadata } from "../api/config";
import { CheckboxField, control } from "../ui/form";
import { FieldRow, FieldRowNote } from "../ui/FieldRow";
import { Button, Notice } from "../ui/surface";
import { useTranslate } from "../i18n/context";
import { identityKey } from "./connectionBrowser";
import { DraftSaveBar } from "../ui/DraftSaveBar";
import {
  canonicalHostMetadata,
  formatTags,
  parseTags,
  sameHostMetadata,
  withOptionalChoice,
} from "./hostMetadataDraft";
import { EditorSection } from "./EditorSection";
import { useDraftSave } from "./useDraftSave";
import { useReportDirty } from "./useReportDirty";
import { useRestartOnChange } from "./useRestartOnChange";
import { useDraftHeldOnLock, useHeldDraft } from "../routing/useDraftAcrossLock";
import { AppearancePicker } from "../terminal/AppearancePicker";
import { BackgroundPicker } from "../terminal/BackgroundPicker";
import { chooseAppearance, resolveAppearance } from "../terminal/appearance";
import { useConnectionFontChoices } from "./useConnectionFontChoices";
import { operatingSystems, OperatingSystemIcon } from "../ui/OperatingSystemIcon";
import { customPaletteList, paletteChoices } from "../terminal/customPalettes";
import { ColorSourceChoice } from "../settings/ColorSourceChoice";
import { useScreenPreset } from "../settings/screenPreset";
import { usePaletteOnScreen } from "../settings/usePaletteOnScreen";

type HostInspectorProps = {
  detail: HostDetail;
  // onSave は、下書きを保存する。保存できなかったときは reject する。
  onSave: (metadata: HostMetadata) => Promise<void>;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
  onDiscardReady?: ((discard: (() => void) | null) => void) | undefined;
  disabled?: boolean | undefined;
};

// HostInspector は、接続エディタの「表示とターミナル」のタブである。sshc だけが使う接続ごとの設定
// （一覧での見え方、ターミナル）を下書きとして編集し、保存を押したときにまとめて保存する。
export function HostInspector({
  detail,
  onSave,
  onDirtyChange,
  onDiscardReady,
  disabled = false,
}: HostInspectorProps) {
  const t = useTranslate();
  // 自作の配色は、このマシンの一覧から選ぶ。リモートセッションの接続先でも、画面はこのマシンの一覧で描く。
  const customPalettes = customPaletteList.useList().presets;
  const saved = detail.metadata;
  // resetKey が変わったとき（保存したあとと、別の所で変わったとき）は、下書きを保存済みの値からやり直す。同じ値を
  // 読み直しただけでは下書きを消さない。
  const resetKey = `${identityKey(detail.form.entry.identity)}\u0000${canonicalHostMetadata(saved)}`;
  const draftName = `connection-look:${resetKey}`;
  const held = useHeldDraft<HostMetadata>(draftName);
  const [draft, setDraft] = useState<HostMetadata>(held ?? saved);
  const fontChoices = useConnectionFontChoices(draft.appearance?.font ?? "");
  // この接続のターミナルの見た目。接続が選んでいないものは、プリセットのものになる。
  const appearance = resolveAppearance(draft.appearance, useScreenPreset().terminal?.appearance);
  const palette = usePaletteOnScreen(appearance);
  // tagsText は、タグの入力欄の文字列である。入力途中のカンマや空白を消さないよう、
  // 下書きのタグとは別に持つ。
  const [tagsText, setTagsText] = useState(() => formatTags(draft.tags));
  const { saving, written, saveFailed, save: saveDraft, dismissFailure } = useDraftSave({ draft, saved });
  const dirty = !written && !sameHostMetadata(draft, saved);

  const discard = useCallback(() => {
    setDraft(saved);
    setTagsText(formatTags(saved.tags));
  }, [saved]);

  useRestartOnChange(resetKey, discard);

  useReportDirty(dirty, onDirtyChange);
  useDraftHeldOnLock(draftName, dirty ? draft : null);

  useEffect(() => {
    onDiscardReady?.(discard);
    return () => onDiscardReady?.(null);
  }, [discard, onDiscardReady]);

  function save() {
    if (!dirty || saving || disabled) return;
    void saveDraft(() => onSave(draft));
  }

  return (
    <div className="flex flex-col">
      <fieldset disabled={disabled || saving} className="flex min-w-0 flex-col">
        <EditorSection title={t("inspector.lookHeading")}>
          <FieldRow
            density="editor"
            label={t("host.colour")}
            actions={draft.colour === undefined || draft.colour === "" ? undefined : (
              <Button small onClick={() => setDraft({ ...draft, colour: "" })}>
                {t("host.clearColour")}
              </Button>
            )}
          >
            <input
              type="color"
              value={
                draft.colour === undefined || draft.colour === ""
                  ? "#8e8e93" /* palette-exempt: ネイティブコントロール自身の中立色 */
                  : draft.colour
              }
              onChange={(event) => setDraft({ ...draft, colour: event.target.value })}
              className="h-8 w-14 rounded-md border border-control-line bg-control mobile-layout:h-11"
            />
          </FieldRow>

          <FieldRow density="editor" label={t("host.os")} interactiveChildren>
            <div className="flex items-center gap-2">
              <OperatingSystemIcon os={draft.os || draft.detectedOS || ""} />
              <select aria-label={t("host.os")} value={draft.os ?? ""}
                onChange={(event) => setDraft({ ...draft, os: event.target.value as NonNullable<HostMetadata["os"]> })}
                className={control}>
                <option value="">{t("host.osAutomatic")}</option>
                {operatingSystems.map(([value, label]) => <option key={value} value={value}>{value === "server" ? t("host.osGeneric") : label}</option>)}
              </select>
            </div>
          </FieldRow>

          <FieldRow density="editor" label={t("host.tags")}>
            <input
              value={tagsText}
              onChange={(event) => {
                setTagsText(event.target.value);
                setDraft({ ...draft, tags: parseTags(event.target.value) });
              }}
              className={control}
            />
          </FieldRow>

          <FieldRow density="editor" label={t("host.displayOrderLabel")} hint={t("host.displayOrderHint")}>
            <input
              type="number"
              value={String(draft.order ?? 0)}
              onChange={(event) => setDraft({ ...draft, order: Number(event.target.value) || 0 })}
              className={`${control} w-28`}
            />
          </FieldRow>
        </EditorSection>

        <EditorSection title={t("inspector.terminalHeading")} meta={t("inspector.terminalFollowsApp")}>
          <FieldRow density="editor" label={t("connection.paletteLabel")}>
            <AppearancePicker
              label={t("connection.paletteLabel")}
              choices={paletteChoices(customPalettes)}
              value={draft.appearance?.palette ?? ""}
              onChange={(chosen) => setDraft(chooseAppearance(draft, { palette: chosen }))}
              unchosen={t("terminal.paletteFollowsOverall")}
            />
          </FieldRow>

          <FieldRow density="editor" label={t("connection.fontLabel")}>
            <AppearancePicker
              label={t("connection.fontLabel")}
              choices={fontChoices}
              value={draft.appearance?.font ?? ""}
              onChange={(chosen) => setDraft(chooseAppearance(draft, { font: chosen }))}
              unchosen={t("terminal.fontFollowsOverall")}
            />
          </FieldRow>

          <FieldRow density="editor" label={t("connection.backgroundLabel")} interactiveChildren>
            <BackgroundPicker
              label={t("connection.backgroundLabel")}
              value={draft.appearance?.background ?? ""}
              onChange={(chosen) => setDraft(chooseAppearance(draft, { background: chosen }))}
              tint={draft.appearance?.backgroundTint}
              onTintChange={(chosen) => setDraft(chooseAppearance(draft, { backgroundTint: chosen }))}
              unchosen={t("terminal.backgroundFollowsOverall")}
            />
          </FieldRow>

          <FieldRow density="editor" label={t("connection.backgroundColorLabel")} hint={t("terminal.backgroundColorHint")} interactiveChildren>
            <div className="flex flex-wrap items-center gap-3">
              <ColorSourceChoice
                label={t("connection.backgroundColorLabel")}
                color={draft.appearance?.backgroundColor ?? null}
                choiceLabels={{ standard: t("terminal.backgroundColorFollowsOverall"), custom: t("terminal.backgroundColor.custom") }}
                startFrom={{ variable: "--ui-term-bg", withoutStyles: "#14141a" }} // palette-exempt
                startColor={appearance.backgroundColor}
                palette={palette}
                onChange={(chosen) => setDraft(chooseAppearance(draft, { backgroundColor: chosen ?? "" }))}
              />
              {draft.appearance?.backgroundColor === undefined ? null : (
                <input
                  type="color"
                  aria-label={t("terminal.backgroundColor.picker")}
                  value={draft.appearance.backgroundColor}
                  onChange={(event) => setDraft(chooseAppearance(draft, { backgroundColor: event.target.value }))}
                  className="h-8 w-14 rounded-md border border-control-line bg-control mobile-layout:h-11"
                />
              )}
            </div>
          </FieldRow>

          <FieldRow density="editor" label={t("connection.encodingLabel")} hint={t("connection.encodingHint")}>
            <select
              value={draft.encoding ?? ""}
              onChange={(event) =>
                setDraft(withOptionalChoice(draft, "encoding", event.target.value as NonNullable<HostMetadata["encoding"]> | ""))}
              className={control}
            >
              <option value="">{t("connection.encodingUTF8")}</option>
              <option value="shift_jis">{t("connection.encodingShiftJIS")}</option>
              <option value="euc-jp">{t("connection.encodingEUCJP")}</option>
              <option value="iso-2022-jp">{t("connection.encodingISO2022JP")}</option>
            </select>
          </FieldRow>

          <FieldRowNote density="editor">
            <CheckboxField
              className="pt-1.5"
              label={t("connection.tmuxLabel")}
              hint={t("connection.tmuxHint")}
              checked={draft.tmux === true}
              onChange={(checked) => setDraft({ ...draft, tmux: checked })}
            />
          </FieldRowNote>
        </EditorSection>
      </fieldset>

      {saveFailed ? <Notice tone="danger" onDismiss={dismissFailure}>{t("inspector.hostSaveFailed")}</Notice> : null}
      {dirty ? <DraftSaveBar
        saving={saving}
        saveDisabled={disabled}
        discardDisabled={disabled}
        onDiscard={discard}
        onSave={save}
      /> : null}
    </div>
  );
}
