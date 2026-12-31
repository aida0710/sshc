import { refreshPresets, savePresetBindings, shortcutPresetLibrary, useBindings, usePresets } from "./presets";
import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { Button, Notice } from "../ui/surface";
import { FieldRow } from "../ui/FieldRow";
import { PageSection } from "../ui/page";
import { PanelState } from "../ui/PanelState";
import { shortcutLabel } from "./shortcutLabel";
import { defaultBindings, shortcutActions, type Bindings, type ShortcutAction } from "./bindings";
import { ShortcutKeyControl } from "./ShortcutKeyControl";
import { shortcutActionLabels } from "./shortcutActionLabels";
import { maxShortcutPresetNameLength, maxShortcutPresets } from "../rules/shortcuts.generated";
import { LibraryPresetChooser } from "../settings/LibraryPresetChooser";
import { useDraftPart, useSettingsDraft } from "../settings/settingsDraftContext";
import { sameContents } from "../ui/jsonContents";

// KeyConflict は、action に割り当てようとした key が、owner に割り当て済みで断られたことを表す。
type KeyConflict = { action: ShortcutAction; key: string; owner: ShortcutAction };

// presetId is the settings preset being edited: the shortcut preset chosen here is the one it uses.
export function KeyConfig({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document } = useSettingsDraft();
  const savedBindings = useBindings(presetId, document);
  const library = usePresets(presetId, document);
  const unavailable = library.loading || library.busy || library.error;
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  // conflict は、断った行に出し続ける。割り当てている側の行へ解除しに行くあいだも、どのキーのことかを読めるようにする。
  const [conflict, setConflict] = useState<KeyConflict | null>(null);
  const [error, setError] = useState("");
  // draft is the shortcuts as edited, or null while they are as saved.
  const [draft, setDraft] = useState<Bindings | null>(null);
  const bindings = draft ?? savedBindings;
  const edited = draft !== null && !sameContents(draft, savedBindings);
  useDraftPart({
    dirty: edited,
    save: async () => {
      if (draft === null) return;
      await savePresetBindings(draft, t("shortcuts.newPresetName"), presetId);
      // What was changed while it was being saved is still to be saved.
      setDraft((current) => current === draft ? null : current);
      // 断ったキーは割り当てずに保存したので、断りはもう今の割り当てのことを言っていない。
      setConflict(null);
    },
    discard: () => { setDraft(null); setConflict(null); setError(""); },
  });

  function change(next: Bindings) {
    setError("");
    setConflict(null);
    setRecording(null);
    setDraft(next);
  }

  function assign(action: ShortcutAction, key: string) {
    const owner = shortcutActions.find((other) => other !== action && bindings[other].includes(key));
    if (owner !== undefined) { setConflict({ action, key, owner }); return; }
    change({ ...bindings, [action]: [key] });
  }

  function conflictMessage({ key, owner }: KeyConflict): string {
    return t("shortcuts.conflict", { key: shortcutLabel(key), action: t(shortcutActionLabels[owner]) });
  }

  return <div data-shortcut-editor className="flex flex-col gap-5">
    {library.error ? <Notice tone="danger" actions={<Button small onClick={() => { void refreshPresets(); }}>{t("shortcuts.reload")}</Button>}>{t("shortcuts.reloadRequired")}</Notice> : null}
    {library.loading ? <PanelState tone="loading" title={t("shortcuts.loading")} /> : null}
    <PageSection heading={t("shortcuts.preset")}>
      <LibraryPresetChooser
        library={shortcutPresetLibrary}
        settingsPresetId={presetId}
        labels={{
          name: t("shortcuts.preset"),
          defaultName: t("shortcuts.defaultPreset"),
          unsavedHint: (name) => t("shortcuts.unsavedPresetHint", { name }),
          reset: t("shortcuts.reset"),
          renameHeading: t("shortcuts.renameHeading"),
          deleteHeading: t("shortcuts.confirmDelete"),
          saveFailed: t("shortcuts.saveFailed"),
        }}
        limits={{ presets: maxShortcutPresets, nameLength: maxShortcutPresetNameLength }}
        copyNamed={(id, name) => ({ id, name, bindings })}
        edited={edited}
        onReset={() => change(defaultBindings)}
        onError={setError}
      />
      <p className="mb-1 mt-3 text-xs leading-[18px] text-ink-faint">{t("shortcuts.hint")}</p>
      <fieldset disabled={unavailable}>
        {shortcutActions.map((action) => <FieldRow key={action} label={t(shortcutActionLabels[action])} error={conflict?.action === action ? conflictMessage(conflict) : undefined} interactiveChildren>
          <ShortcutKeyControl
            action={action}
            keys={bindings[action]}
            recording={recording === action}
            conflicted={conflict?.action === action}
            onRecord={() => { setRecording(action); setConflict(null); }}
            onStop={() => setRecording(null)}
            onKey={(key) => assign(action, key)}
            onClear={() => change({ ...bindings, [action]: [] })}
          />
        </FieldRow>)}
      </fieldset>
    </PageSection>
    <div aria-live="polite">{error ? <Notice tone="danger">{error}</Notice> : null}</div>
  </div>;
}
