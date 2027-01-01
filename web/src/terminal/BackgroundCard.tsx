import type { TerminalBackground } from "../api/settings";
import { useTranslate } from "../i18n/context";
import { ActionMenu } from "../ui/ActionMenu";
import { formatBytes } from "../ui/format";
import type { BackgroundLibrary } from "./backgroundImage";
import { BackgroundThumbnail } from "./BackgroundThumbnail";

type BackgroundCardProps = {
  background: TerminalBackground;
  imageLibrary: BackgroundLibrary;
  chosen: boolean;
  onChoose: () => void;
  onRename: () => void;
  onDelete: () => void;
};

// One saved image in the background library: pressing the card chooses it,
// and its "…" menu renames or deletes it.
export function BackgroundCard({ background, imageLibrary, chosen, onChoose, onRename, onDelete }: BackgroundCardProps) {
  const t = useTranslate();
  return (
    <li className={`relative overflow-hidden rounded-md bg-surface-subtle ring-1 ${chosen ? "ring-accent" : "ring-hairline"}`}>
      <button type="button" onClick={onChoose} className="block w-full text-left">
        <BackgroundThumbnail name={background.name} imageLibrary={imageLibrary} chosen={chosen} className="aspect-video w-full" />
        <span className="block px-2.5 pb-2.5 pt-2">
          <span title={background.name} className="block truncate text-sm font-medium text-ink">{background.name}</span>
          <span className="mt-0.5 block text-xs text-ink-faint">{formatBytes(background.bytes)}</span>
        </span>
      </button>
      <div className="absolute right-2 top-2">
        <ActionMenu
          label={t("terminal.backgroundActions", { name: background.name })}
          triggerSize="panel"
          triggerTone="plain"
          triggerGround="none"
          triggerClassName="bg-canvas/80 text-ink shadow-card hover:bg-card"
          items={[
            { label: t("terminal.backgroundRenameAction"), onSelect: onRename },
            { label: t("terminal.backgroundDeleteAction"), onSelect: onDelete, tone: "danger" },
          ]}
        />
      </div>
    </li>
  );
}
