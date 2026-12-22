import { useTranslate } from "../i18n/context";
import type { DescribableControlProps } from "../ui/describeControl";
import { sizedControl } from "../ui/form";
import { isImeComposing } from "../ui/imeComposition";
import { Button } from "../ui/surface";
import { shortcutKey, type ShortcutAction } from "./bindings";
import { shortcutActionLabels } from "./shortcutActionLabels";
import { shortcutLabel } from "./shortcutLabel";

// ShortcutKeyControl は、1つの操作のキーを出し、押したキーを受け取る欄と、割り当てを解除するボタンである。押したキーを
// 割り当ててよいかは呼び手が決める。割り当て済みで断った理由は行（FieldRow の error）に出るので、その説明を受け取って
// 欄に結び付ける。欄は button で、aria-invalid を持てないので、枠の色は conflicted で付ける。
export function ShortcutKeyControl({ action, keys, recording, conflicted, onRecord, onStop, onKey, onClear, "aria-describedby": describedBy }: Pick<DescribableControlProps, "aria-describedby"> & {
  action: ShortcutAction;
  keys: readonly string[];
  recording: boolean;
  conflicted: boolean;
  onRecord: () => void;
  onStop: () => void;
  onKey: (key: string) => void;
  onClear: () => void;
}) {
  const t = useTranslate();
  const name = t(shortcutActionLabels[action]);
  // The key and its clear button stay together on one line.
  return <div className="flex items-center gap-2">
    <button type="button" aria-label={t("shortcuts.assign", { action: name })} aria-describedby={describedBy}
      className={`${sizedControl("w-full max-w-xs")} text-left ${conflicted ? "border-danger!" : ""}`}
      onClick={onRecord}
      onBlur={onStop}
      onKeyDown={(event) => {
        if (!recording || isImeComposing(event)) return;
        if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) { onStop(); return; }
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") { onStop(); return; }
        if (event.repeat) return;
        const key = shortcutKey(event.nativeEvent);
        if (key !== null) onKey(key);
      }}>
      {recording ? t("shortcuts.recording") : keys.map(shortcutLabel).join(" / ") || t("shortcuts.unassigned")}
    </button>
    <Button small onClick={onClear} disabled={keys.length === 0} aria-label={t("shortcuts.clearAction", { action: name })}>{t("shortcuts.clear")}</Button>
  </div>;
}
