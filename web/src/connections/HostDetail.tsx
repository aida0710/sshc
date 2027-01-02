import { useEngineApis } from "../shell/engineApis";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FieldEdit, HostDetail, HostMetadata, SavePreview, UpdateConnectionRequest } from "../api/config";
import type { VPNProfile } from "../api/vpn";
import type { Problem } from "../api/client";
import { type DiagnosticsApi } from "../api/diagnostics";
import { type ConnectionSecretsApi } from "./secretsApi";
import { useTranslate } from "../i18n/context";
import { scrollFade, useScrollGoesOn } from "../ui/useScrollGoesOn";
import type { GeneratedPrivateKeyHandoff } from "../keys/workflow";
import {
  type AdvancedArea,
  type ConnectionPanel,
} from "../routing/connectionRoute";
import { AdvancedSettings } from "./AdvancedSettings";
import { ConnectionAnalysis } from "./ConnectionAnalysis";
import { ConnectionBasicForm } from "./ConnectionBasicForm";
import { ConnectionChecks } from "./ConnectionChecks";
import type { ConnectionSavedState } from "./connectionSavedState";
import { SavePreviewPanel } from "./SavePreview";
import { NoticeList } from "./NoticeList";
import { draftResetKey } from "./draftResetKey";
import { HostInspector } from "./HostInspector";
import type { InheritedForward } from "./inheritedForwards";
import { useReportDirty } from "./useReportDirty";
import { activateTabFromKeyboard } from "../ui/tabKeyboard";
import { editorContainer } from "../ui/FieldRow";


// The detail view checks a host and edits its secrets, so it is handed both.
export type HostDetailApi = DiagnosticsApi & ConnectionSecretsApi;

type HostDetailPanelProps = {
  detail: HostDetail;
  savedState: ConnectionSavedState;
  preview: SavePreview | null;
  problem: Problem | null;
  onDismissProblem: () => void;
  // onFieldEdits と onBlockRaw は、Advancedタブの下書きを保存する。保存できなかったときは reject する。
  onFieldEdits: (edits: FieldEdit[]) => Promise<void>;
  onBlockRaw: (raw: string) => Promise<void>;
  onBasicSave: (request: UpdateConnectionRequest) => Promise<void>;
  // onMetadataSave は、sshcタブの下書きを保存する。保存できなかったときは reject する。
  onMetadataSave: (metadata: HostMetadata) => Promise<void>;
  integrations?: HostDetailApi;
  panel?: ConnectionPanel;
  advanced?: AdvancedArea;
  onLocationChange?: (panel: ConnectionPanel, advanced: AdvancedArea) => void;
  preferredKey?: GeneratedPrivateKeyHandoff | null | undefined;
  onPreferredKeyApplied?: (() => void) | undefined;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
  // onDiscardReady は、すべてのタブの下書きを破棄する関数を受け取る。
  onDiscardReady?: ((discard: (() => void) | null) => void) | undefined;
  disabled?: boolean | undefined;
  savedRevision?: number | undefined;
  // vpnProfiles は、この接続を通せるVPNプロファイルである。
  vpnProfiles?: VPNProfile[] | undefined;
  // savedAliases は保存した接続先の名前で、経由する接続先に選べる。
  savedAliases?: readonly string[] | undefined;
  // groupJump は、この接続先のグループの既定の踏み台である。無ければ ""。
  groupJump?: string | undefined;
  // inheritedForwards は、この接続先がグループの設定や Host * などから継承する転送である。
  inheritedForwards?: readonly InheritedForward[] | undefined;
};

// The tabs go from what every connection needs to what only some do, and end with the values the
// settings come to.
const areas: { area: ConnectionPanel; label: "conn.areaBasic" | "conn.areaAnalysis" | "conn.areaAdvanced" | "conn.areaSshc" }[] = [
  { area: "Basic", label: "conn.areaBasic" },
  { area: "Advanced", label: "conn.areaAdvanced" },
  { area: "Sshc", label: "conn.areaSshc" },
  { area: "Analysis", label: "conn.areaAnalysis" },
];
const areaNames = areas.map((item) => item.area);

// 下書きを持つタブ。Analysis は読むだけなので下書きを持たない。
type DraftArea = Exclude<ConnectionPanel, "Analysis">;

export function HostDetailPanel({
  detail,
  savedState,
  preview,
  problem,
  onDismissProblem,
  onFieldEdits,
  onBlockRaw,
  onBasicSave,
  onMetadataSave,
  integrations: integrationsOverride,
  panel: controlledPanel,
  advanced: controlledAdvanced,
  onLocationChange,
  preferredKey,
  onPreferredKeyApplied,
  onDirtyChange,
  onDiscardReady,
  disabled = false,
  savedRevision = 0,
  vpnProfiles = [],
  savedAliases = [],
  groupJump = "",
  inheritedForwards = [],
}: HostDetailPanelProps) {
  const t = useTranslate();
  const engineApis = useEngineApis();
  const integrations = integrationsOverride ?? engineApis.hostDetail;
  const [localPanel, setLocalPanel] = useState<ConnectionPanel>("Basic");
  const [lastAdvanced, setLastAdvanced] = useState<AdvancedArea>("Settings");
  const [basicDirty, setBasicDirty] = useState(false);
  const [advancedDirty, setAdvancedDirty] = useState(false);
  const [sshcDirty, setSshcDirty] = useState(false);
  const draftDiscards = useRef(new Map<DraftArea, () => void>());
  const panel = controlledPanel ?? localPanel;
  const advancedArea = panel === "Advanced" ? (controlledAdvanced ?? lastAdvanced) : lastAdvanced;
  const dirty = basicDirty || advancedDirty || sshcDirty;
  const identity = detail.form.entry.identity;
  const resetKey = `${draftResetKey(identity, detail.file.contents)}\u0000${savedRevision}`;

  useEffect(() => {
    if (panel === "Advanced") setLastAdvanced(advancedArea);
  }, [advancedArea, panel]);

  useEffect(() => {
    if (controlledPanel === undefined) setLocalPanel("Basic");
    setLastAdvanced("Settings");
    // Runs only when the host, file revision or saved revision behind resetKey
    // changes; the controlled panel prop is read, not watched, so a parent
    // toggling it does not move the tabs. The dirty marks are not touched here:
    // each tab starts its own draft over on its own condition and reports the
    // mark itself (useReportDirty), so a mark never disagrees with its draft.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useReportDirty(dirty, onDirtyChange);

  // タブごとに、下書きを破棄する関数を受け取る。どのタブで編集していても、ページが
  // 「変更を破棄」を確定したときにまとめて破棄できるようにする。
  const discardReceivers = useMemo(() => {
    const receiverFor = (area: DraftArea) => (discard: (() => void) | null) => {
      if (discard === null) draftDiscards.current.delete(area);
      else draftDiscards.current.set(area, discard);
    };
    return { Basic: receiverFor("Basic"), Advanced: receiverFor("Advanced"), Sshc: receiverFor("Sshc") };
  }, []);

  useEffect(() => {
    onDiscardReady?.(() => draftDiscards.current.forEach((discard) => discard()));
    return () => onDiscardReady?.(null);
  }, [onDiscardReady]);

  function selectArea(area: ConnectionPanel) {
    if (onLocationChange !== undefined) onLocationChange(area, advancedArea);
    else setLocalPanel(area);
  }

  // On a phone the four tabs do not fit; the row scrolls, and fades at the right while a tab is still past it.
  const tabRow = useRef<HTMLDivElement>(null);
  const tabsGoOn = useScrollGoesOn(tabRow, "right");

  function selectAdvanced(area: AdvancedArea) {
    setLastAdvanced(area);
    if (onLocationChange !== undefined) onLocationChange("Advanced", area);
    else setLocalPanel("Advanced");
  }

  return (
    <section className={`flex flex-col gap-4 ${editorContainer}`}>
      <NoticeList collapsible notices={detail.form.notices ?? []} />

      <div data-connection-editor className="min-w-0">
        <div
          ref={tabRow}
          role="tablist"
          aria-label={t("conn.editorLabel")}
          data-more-to-the-right={tabsGoOn || undefined}
          className={`-ml-1 flex gap-3 overflow-x-auto border-b border-line [scrollbar-width:none] ${tabsGoOn ? scrollFade.right : ""}`}
        >
          {/* タブは左右に4pxずつ余白を持ち、内側に描くフォーカスの枠が文字に触れない。列は同じだけ左へ寄せて、文字の位置を保つ。 */}
          {areas.map((item, index) => (
            <button
              key={item.area}
              id={`connection-area-${item.area.toLowerCase()}-tab`}
              type="button"
              role="tab"
              aria-selected={panel === item.area}
              aria-controls={`connection-area-${item.area.toLowerCase()}-panel`}
              tabIndex={panel === item.area ? 0 : -1}
              onClick={() => selectArea(item.area)}
              onKeyDown={(event) => activateTabFromKeyboard(event, { index, values: areaNames, onActivate: selectArea })}
              className={`sshc-focus-inset -mb-px shrink-0 whitespace-nowrap border-b-2 px-1 pb-[8px] text-ui transition-colors ${panel === item.area ? "border-accent text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}
            >
              {t(item.label)}
            </button>
          ))}
        </div>

        <div className="pt-4">
          <div
            id="connection-area-basic-panel"
            role="tabpanel"
            aria-labelledby="connection-area-basic-tab"
            hidden={panel !== "Basic"}
            className="flex flex-col gap-5"
          >
            {identity.alias === "" ? <p className="text-sm text-ink-muted">{t("host.noDestination")}</p> : null}
            <ConnectionBasicForm
              detail={detail}
              savedState={savedState}
              problem={problem}
              onSave={onBasicSave}
              vpnProfiles={vpnProfiles}
              savedAliases={savedAliases}
              groupJump={groupJump}
              secrets={integrations}
              preferredKey={preferredKey}
              onPreferredKeyApplied={onPreferredKeyApplied}
              onDirtyChange={setBasicDirty}
              onDiscardReady={discardReceivers.Basic}
              disabled={disabled || advancedDirty || sshcDirty}
              checks={identity.alias === "" ? null : (
                <ConnectionChecks alias={identity.alias} api={integrations} disabled={disabled || dirty} resetKey={resetKey} />
              )}
            />
          </div>

          <div
            id="connection-area-analysis-panel"
            role="tabpanel"
            aria-labelledby="connection-area-analysis-tab"
            hidden={panel !== "Analysis"}
          >
            <ConnectionAnalysis detail={detail} alias={identity.alias} api={integrations} disabled={disabled || dirty} />
          </div>

          <div
            id="connection-area-advanced-panel"
            role="tabpanel"
            aria-labelledby="connection-area-advanced-tab"
            hidden={panel !== "Advanced"}
          >
            <AdvancedSettings
              detail={detail}
              inheritedForwards={inheritedForwards}
              area={advancedArea}
              onAreaChange={selectAdvanced}
              onFieldEdits={onFieldEdits}
              onBlockRaw={onBlockRaw}
              disabled={disabled || basicDirty || sshcDirty}
              onDirtyChange={setAdvancedDirty}
              onDiscardReady={discardReceivers.Advanced}
            />
          </div>

          <div
            id="connection-area-sshc-panel"
            role="tabpanel"
            aria-labelledby="connection-area-sshc-tab"
            hidden={panel !== "Sshc"}
          >
            <HostInspector
              detail={detail}
              onSave={onMetadataSave}
              onDirtyChange={setSshcDirty}
              onDiscardReady={discardReceivers.Sshc}
              disabled={disabled || basicDirty || advancedDirty}
            />
          </div>
        </div>
      </div>

      <SavePreviewPanel preview={preview} conflict={problem?.conflict ?? null} problem={problem} onDismissProblem={onDismissProblem} />
    </section>
  );
}
