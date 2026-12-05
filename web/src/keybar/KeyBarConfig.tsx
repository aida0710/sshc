import { useEffect, useState } from "react";
import { useTranslate } from "../i18n/context";
import { maxKeyBarPresetNameLength, maxKeyBarPresets } from "../rules/keyBar.generated";
import { LibraryPresetChooser } from "../settings/LibraryPresetChooser";
import { refreshPresetLibraries } from "../settings/presetLibrary";
import { useDraftPart, useSettingsDraft } from "../settings/settingsDraftContext";
import { Icon } from "../ui/icons";
import { sameContents } from "../ui/jsonContents";
import { PageSection } from "../ui/page";
import { PanelState } from "../ui/PanelState";
import { Button, Notice } from "../ui/surface";
import { CustomKeyDialog, type CustomKey } from "./CustomKeyDialog";
import { paletteGroups } from "./keyBarCatalog";
import { defaultKeyBarLayout, insertKey, isPlaced, keyAt, moveKey, moveToOtherRow, removeKey, replaceKey, type KeyBarLayout, type KeySlot } from "./keyBarLayout";
import { builtInKeyBarPresets, keyBarPresetLibrary, saveKeyBarLayout, useKeyBarLayout, useKeyBarPresets } from "./keyBarPresets";
import { KeyBarPreview } from "./KeyBarPreview";
import { KeyFace, spokenKeyName } from "./KeyFace";
import type { KeyBarKey } from "./keySequences";

// Editing is a key the person is making, or the place of one being changed.
type Editing = { kind: "create" } | { kind: "edit"; slot: KeySlot };

// KeyBarConfig arranges the phone's key bar of a settings preset (the one being edited): a tap selects a key
// in the order shown, the buttons under it move it, and a tap on a key on offer puts it after the selected one.
// Saving keeps the order in the key bar preset the settings preset chose, or in a new one when it chose the default
// layout or a built-in one.
export function KeyBarConfig({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document } = useSettingsDraft();
  const library = useKeyBarPresets(presetId, document);
  const savedLayout = useKeyBarLayout(presetId, document);
  // draft is the order as edited, or null while it is as saved.
  const [draft, setDraft] = useState<KeyBarLayout | null>(null);
  const layout = draft ?? savedLayout;
  const edited = draft !== null && !sameContents(draft, savedLayout);
  const [selected, setSelected] = useState<KeySlot | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState("");
  const unavailable = library.loading || library.busy || library.error;
  const selectedKey = selected === null ? undefined : keyAt(layout, selected);
  const slot = selectedKey === undefined ? null : selected;
  const builtIn = builtInKeyBarPresets.find((preset) => preset.id === library.selected);

  // Another key bar preset is another order: what was selected in the last one means nothing in it.
  useEffect(() => { setSelected(null); }, [library.selected, presetId]);

  useDraftPart({
    dirty: edited,
    save: async () => {
      if (draft === null) return;
      await saveKeyBarLayout(draft, builtIn === undefined ? t("keyBar.newPresetName") : t("keyBar.newPresetNameFrom", { name: builtIn.name }), presetId);
      // What was changed while it was being saved is still to be saved.
      setDraft((current) => current === draft ? null : current);
      // Saving in a new key bar preset chooses it, which clears the selection; the order is the same one.
      setSelected(selected);
    },
    discard: () => { setDraft(null); setSelected(null); setError(""); },
  });

  function change(next: KeyBarLayout, nextSelected: KeySlot | null) {
    setError("");
    setDraft(next);
    setSelected(nextSelected);
  }

  function place(key: KeyBarKey) {
    const placed = insertKey(layout, slot, key);
    if (placed === null) { setError(t("keyBar.rowFull")); return; }
    change(placed.layout, placed.slot);
  }

  function keepCustomKey(key: CustomKey) {
    const current = editing;
    setEditing(null);
    if (current?.kind === "edit") change(replaceKey(layout, current.slot, key), current.slot);
    else place(key);
  }

  const moved = slot === null ? null : moveToOtherRow(layout, slot);
  const editedKey = editing?.kind === "edit" ? keyAt(layout, editing.slot) : undefined;
  return (
    <div data-key-bar-editor className="flex flex-col gap-5">
      {library.error ? <Notice tone="danger" actions={<Button small onClick={() => { void refreshPresetLibraries(); }}>{t("keyBar.reload")}</Button>}>{t("keyBar.reloadRequired")}</Notice> : null}
      {library.loading ? <PanelState tone="loading" title={t("keyBar.loading")} /> : null}
      <PageSection heading={t("keyBar.preset")}>
        <LibraryPresetChooser
          library={keyBarPresetLibrary}
          builtIn={builtInKeyBarPresets}
          settingsPresetId={presetId}
          labels={{
            name: t("keyBar.preset"),
            defaultName: t("keyBar.defaultPreset"),
            unsavedHint: (name) => t("keyBar.unsavedPresetHint", { name }),
            reset: t("keyBar.reset"),
            renameHeading: t("keyBar.renameHeading"),
            deleteHeading: t("keyBar.confirmDelete"),
            saveFailed: t("keyBar.saveFailed"),
          }}
          limits={{ presets: maxKeyBarPresets, nameLength: maxKeyBarPresetNameLength }}
          copyNamed={(id, name) => ({ id, name, ...layout })}
          edited={edited}
          onReset={() => change(defaultKeyBarLayout, null)}
          onError={setError}
        />
        <p className="mb-1.5 mt-3 text-xs text-ink-faint">{t("keyBar.orderHint")}</p>
        <KeyBarPreview layout={layout} selected={slot} onSelect={setSelected} disabled={unavailable} />
        <div className="mt-3 flex flex-wrap gap-2">
          <Button small disabled={unavailable || slot === null || slot.index === 0} onClick={() => {
            if (slot === null) return;
            const result = moveKey(layout, slot, -1);
            change(result.layout, result.slot);
          }}><span className="inline-flex items-center gap-1"><Icon name="arrowLeft" className="size-3.5" />{t("keyBar.moveBack")}</span></Button>
          <Button small disabled={unavailable || slot === null || slot.index === layout[slot.row].length - 1} onClick={() => {
            if (slot === null) return;
            const result = moveKey(layout, slot, 1);
            change(result.layout, result.slot);
          }}><span className="inline-flex items-center gap-1">{t("keyBar.moveForward")}<Icon name="arrowRight" className="size-3.5" /></span></Button>
          <Button small disabled={unavailable || moved === null} onClick={() => { if (moved !== null) change(moved.layout, moved.slot); }}>
            {slot?.row === "moreKeys" ? t("keyBar.toKeys") : t("keyBar.toMore")}
          </Button>
          {selectedKey !== undefined && selectedKey.key === undefined && slot !== null ? (
            <Button small disabled={unavailable} onClick={() => setEditing({ kind: "edit", slot })}>{t("keyBar.edit")}</Button>
          ) : null}
          <Button small disabled={unavailable || slot === null} onClick={() => { if (slot !== null) change(removeKey(layout, slot), null); }}>
            {/* The small button sets its own text colour; the span gives removing the danger colour, as drawn. */}
            <span className="text-danger">{t("keyBar.remove")}</span>
          </Button>
        </div>
      </PageSection>
      <PageSection heading={t("keyBar.paletteHeading")}>
        <div className="flex flex-col gap-3">
          {paletteGroups.map((group) => (
            <div key={group.heading} role="group" aria-label={t(group.heading)} className="flex flex-col gap-1.5">
              <span className="text-xs text-ink-faint">{t(group.heading)}</span>
              <div className="flex flex-wrap gap-1.5">
                {group.keys.map((key) => (
                  <button data-press-shrink="" key={key.key ?? key.text} type="button" disabled={unavailable || isPlaced(layout, key)}
                    aria-label={spokenKeyName(t, key)} onClick={() => place(key)}
                    className="flex h-9 min-w-10 items-center justify-center rounded-md border border-line bg-card px-2 font-mono text-xs text-ink">
                    <KeyFace barKey={key} iconClassName="size-[15px]" />
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div role="group" aria-label={t("keyBar.groupCustom")} className="flex flex-col gap-1.5">
            <span className="text-xs text-ink-faint">{t("keyBar.groupCustom")}</span>
            <div>
              <button data-press-shrink="" type="button" disabled={unavailable} onClick={() => setEditing({ kind: "create" })}
                className="flex h-9 items-center gap-1.5 rounded-md border border-dashed border-line px-3 text-xs text-accent">
                <Icon name="plus" className="size-3.5" />{t("keyBar.createCustom")}
              </button>
            </div>
          </div>
        </div>
      </PageSection>
      {editing === null ? null : (
        <CustomKeyDialog
          {...(editedKey === undefined ? {} : { initial: editedKey })}
          onSubmit={keepCustomKey}
          onCancel={() => setEditing(null)}
        />
      )}
      <div aria-live="polite">{error === "" ? null : <Notice tone="danger">{error}</Notice>}</div>
    </div>
  );
}
