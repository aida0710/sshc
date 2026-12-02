import { SettingsLoadState } from "./SettingsLoadState";
import { useState, type ReactNode } from "react";
import { useLanguage } from "../i18n/context";
import { ActionMenu } from "../ui/ActionMenu";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { FieldErrorContext, useFieldError, useReportedFieldErrors } from "../ui/fieldError";
import { FieldProblems } from "../ui/FieldProblems";
import { sizedControl } from "../ui/form";
import { formatDateTime } from "../ui/format";
import { InputDialog } from "../ui/InputDialog";
import { Notice } from "../ui/surface";
import { Tag } from "../ui/Tag";
import { presetName } from "./PresetPicker";
import { SettingsSection } from "./SettingsSection";
import { useSettingsDraft } from "./settingsDraftContext";
import { removeMachine, standardPresetId, updateMachine, type MachineSettings, type SettingsDocument, type SettingsLibrary, useShownRunTarget } from "./settingsStore";
import { useTypedSetting, type ParsedSetting } from "./useTypedSetting";

type Machine = SettingsDocument["machines"][number];

// The ports an engine may listen on (handoff.EnginePort): above the privileged range.
const minimumPort = 1024;
const maximumPort = 65535;
// The limit the engine keeps to (application.MaxMachineNameLength).
const maxMachineNameLength = 80;
// operatingSystemNames are the names people know the engine's operating systems by (Go's GOOS values).
const operatingSystemNames: Record<string, string> = {
  windows: "Windows", darwin: "macOS", linux: "Linux", android: "Android", freebsd: "FreeBSD", openbsd: "OpenBSD",
};

function operatingSystemName(os: string | undefined): string {
  if (os === undefined) return "";
  return operatingSystemNames[os] ?? os;
}

// hasPort says whether a machine's port can be chosen. The Android app keeps its own: the WebView keeps what a page
// stores per port, so another port would lose the browser's registration.
function hasPort(machine: Machine): boolean {
  return machine.facts.os !== "android";
}

// columns lays a machine's row out like the heading above it, where the list is wide enough for five columns. The
// list's own width decides, not the window's: beside the settings' navigation a 1024px window leaves it under 500px,
// and five columns there cut a preset's name to one letter. Narrower, the row stacks, with the "…" beside the name.
const columns = "@2xl/machines:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_112px_120px_28px] @2xl/machines:items-center @2xl/machines:gap-3";
// whenStackedFullWidth stretches a stacked control across the row, under the name and the "…".
const whenStackedFullWidth = "col-span-2 @2xl/machines:col-span-1";

// The machines that sync: which preset each uses, the port its engine listens on, and when it last started.
// Any machine's settings can be changed from here; its engine reads them when it next starts (the port) or as soon
// as they are saved (the preset). Renaming a machine, its log folder and removing it are done in their own dialogs.
// library は、一覧のマシンの設定を持つエンジン。
export function MachinesSettingsSection({ showHeading, library }: { showHeading: boolean; library: SettingsLibrary }) {
  const { t } = useLanguage();
  const { document, editMachine } = useSettingsDraft();
  const runTarget = useShownRunTarget();
  // 一覧のどのマシンもクライアントになり得るので、クライアントの一覧では、いま使っているマシンに「使用中」と付ける。
  // リモートセッションの一覧では、その sshc エンジンが動くマシンに接続名を付ける。
  const ownMachineTag = library === "shownEngine" && runTarget !== null ? runTarget : t("settings.thisMachine");
  const [failure, setFailure] = useState("");
  const [renaming, setRenaming] = useState<Machine | null>(null);
  const [choosingLogFolder, setChoosingLogFolder] = useState<Machine | null>(null);
  const [removing, setRemoving] = useState<Machine | null>(null);

  const portsOffered = document?.machines.some(hasPort) === true;

  function changeAtOnce(id: string, update: Parameters<typeof updateMachine>[1]) {
    setFailure("");
    updateMachine(id, update, library).catch(() => setFailure(t("settings.machineSaveFailed")));
  }

  return (
    <SettingsSection id="settings-machines" label={t("settings.machinesHeading")} icon="engine" showHeading={showHeading}>
      {document === null
        ? <SettingsLoadState />
        : (
          <div className="flex flex-col gap-3">
            {failure === "" ? null : <Notice tone="danger" compact>{failure}</Notice>}
            <div className="@container/machines overflow-hidden rounded-inset border border-line">
              <div className={`hidden border-b border-line px-3 py-2 text-xs text-ink-faint @2xl/machines:grid ${columns}`} aria-hidden="true">
                <span>{t("settings.machineColumnName")}</span>
                <span>{t("settings.machineColumnPreset")}</span>
                <span>{portsOffered ? t("settings.machineColumnPort") : null}</span>
                <span>{t("settings.machineColumnStarted")}</span>
                <span />
              </div>
              {document.machines.map((machine) => (
                <MachineRow
                  key={machine.id}
                  machine={machine}
                  document={document}
                  ownMachineTag={ownMachineTag}
                  onEdit={(field, change) => editMachine(machine.id, field, change)}
                  onRename={() => setRenaming(machine)}
                  onChooseLogFolder={() => setChoosingLogFolder(machine)}
                  onRemove={() => setRemoving(machine)}
                />
              ))}
            </div>
            {portsOffered ? <p className="text-xs leading-[18px] text-ink-faint">{t("settings.machinePortHint")}</p> : null}
          </div>
        )}
      {renaming === null ? null : (
        <InputDialog
          id="machine-name"
          heading={t("settings.machineRenameHeading")}
          label={t("settings.machineNameLabel")}
          initialValue={renaming.settings.name ?? ""}
          submitLabel={t("settings.machineRename")}
          busyLabel={null}
          cancelLabel={t("settings.presetCancel")}
          validate={(value) => value === "" ? t("settings.presetNameRequired")
            : [...value].length > maxMachineNameLength ? t("settings.presetNameTooLong", { max: maxMachineNameLength }) : ""}
          onSubmit={(value) => {
            const id = renaming.id;
            setRenaming(null);
            changeAtOnce(id, (settings) => ({ ...settings, name: value }));
          }}
          onCancel={() => setRenaming(null)}
        />
      )}
      {choosingLogFolder === null ? null : (
        <InputDialog
          id="machine-session-log-folder"
          heading={t("settings.machineSessionLogHeading")}
          description={t("settings.machineSessionLogDefault", { path: choosingLogFolder.facts.sessionLogDirectory ?? "" })}
          label={t("settings.machineSessionLogFolder")}
          initialValue={choosingLogFolder.settings.sessionLogDirectory ?? ""}
          submitLabel={t("settings.machineSessionLogSave")}
          busyLabel={null}
          cancelLabel={t("settings.presetCancel")}
          validate={(value) => value === "" || folderPathFor(choosingLogFolder.facts.os, value) ? "" : t("settings.machineSessionLogInvalid")}
          onSubmit={(value) => {
            const id = choosingLogFolder.id;
            setChoosingLogFolder(null);
            changeAtOnce(id, ({ sessionLogDirectory: _previous, ...settings }) => value === "" ? settings : { ...settings, sessionLogDirectory: value });
          }}
          onCancel={() => setChoosingLogFolder(null)}
        />
      )}
      {removing === null ? null : (
        <ConfirmDialog
          id="machine-remove"
          heading={t("settings.machineRemoveHeading")}
          body={<p className="text-sm text-ink-muted">{t("settings.machineRemoveBody", { name: removing.settings.name ?? "" })}</p>}
          confirmLabel={t("settings.machineRemove")}
          busyLabel={null}
          cancelLabel={t("settings.presetCancel")}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const id = removing.id;
            setRemoving(null);
            removeMachine(id, library).catch(() => setFailure(t("settings.machineSaveFailed")));
          }}
        />
      )}
    </SettingsSection>
  );
}

type EditMachine = (field: string, change: (settings: MachineSettings) => MachineSettings) => void;

function MachineRow({ machine, document, ownMachineTag, onEdit, onRename, onChooseLogFolder, onRemove }: {
  machine: Machine;
  document: SettingsDocument;
  // ownMachineTag は、この一覧の設定を持つ sshc エンジンが動くマシンの行に付ける印。
  ownMachineTag: string;
  onEdit: EditMachine;
  onRename: () => void;
  onChooseLogFolder: () => void;
  onRemove: () => void;
}) {
  const { t, locale } = useLanguage();
  const self = machine.id === document.machineId;
  const savedName = machine.settings.name ?? "";
  // A machine whose system gives no host name starts out named after the system (application.ensureMachineSettings).
  // That name is shown as people know the system, and then the line under it need not say it again.
  const namedAfterSystem = savedName === machine.facts.os;
  const name = namedAfterSystem ? operatingSystemName(machine.facts.os) : savedName;
  const presetId = document.presets.some((preset) => preset.id === machine.settings.presetId) ? machine.settings.presetId ?? standardPresetId : standardPresetId;
  const facts = [namedAfterSystem ? "" : operatingSystemName(machine.facts.os), machine.facts.version === undefined ? "" : `sshc ${machine.facts.version.replace(/^v/u, "")}`]
    .filter((fact) => fact !== "").join(" · ");
  const started = machine.facts.startedAt === undefined
    ? t("settings.machineNeverStarted")
    : formatDateTime(machine.facts.startedAt, locale);
  // ポートの欄は狭いので、値の誤りは欄の幅でなく、行の幅いっぱいで出す（FieldProblems の決まり）。
  const { reported, reportError } = useReportedFieldErrors();

  return (
    <FieldErrorContext.Provider value={reportError}>
      <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 border-t border-line px-3 py-2.5 first-of-type:border-t-0 ${columns} ${self ? "bg-select-fill" : ""}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
            <span title={name} className="truncate">{name}</span>
            {self ? <span className="font-normal"><Tag>{ownMachineTag}</Tag></span> : null}
          </div>
          {facts === "" ? null : <div className="text-xs text-ink-faint">{facts}</div>}
        </div>
        <StackedNamedCell name={t("settings.machineColumnPreset")}>
          <select aria-label={t("settings.machineColumnPreset")} className={sizedControl("w-full")} value={presetId}
            onChange={(event) => {
              const chosen = event.target.value;
              onEdit("preset", ({ presetId: _previous, ...settings }) => chosen === standardPresetId ? settings : { ...settings, presetId: chosen });
            }}>
            {document.presets.map((preset) => <option key={preset.id} value={preset.id}>{presetName(preset, t("settings.presetStandard"))}</option>)}
          </select>
        </StackedNamedCell>
        {hasPort(machine) ? (
          <StackedNamedCell name={t("settings.machineColumnPort")}>
            <PortInput machine={machine} onEdit={onEdit} />
          </StackedNamedCell>
        ) : <span aria-hidden="true" className="hidden @2xl/machines:block" />}
        {/* 積んだ狭い行では欄のすぐ下に、横に並べた広い行では行の最後に、幅いっぱいで出す。 */}
        <FieldProblems className="col-span-full @2xl/machines:order-last" problems={[...reported].map(([id, text]) => ({ id, field: t("settings.machineColumnPort"), text }))} />
        <StackedNamedCell name={t("settings.machineColumnStarted")}>
          <span className="whitespace-nowrap text-xs text-ink-muted">{started}</span>
        </StackedNamedCell>
        <div className="col-start-2 row-start-1 @2xl/machines:col-start-auto @2xl/machines:row-start-auto">
          <ActionMenu label={t("settings.machineActions", { name })}
            triggerSize="toolbar"
            items={[
            { label: t("settings.machineRename"), onSelect: onRename },
            {
              label: t("settings.machineSessionLogFolderAction"), onSelect: onChooseLogFolder,
              disabled: !keepsSessionLogs(machine), title: keepsSessionLogs(machine) ? undefined : t("settings.machineSessionLogUnsupported", { name }),
            },
            { label: t("settings.machineRemove"), onSelect: onRemove, tone: "danger", disabled: self },
          ]} />
        </div>
      </div>
    </FieldErrorContext.Provider>
  );
}

// keepsSessionLogs says whether a machine can keep session logs: its engine names the usual place for them when it
// starts, and names none on Android, where a person could not open the files (nor did an sshc before the logs).
function keepsSessionLogs(machine: Machine): boolean {
  return (machine.facts.sessionLogDirectory ?? "") !== "";
}

// folderPathFor reports whether value is a folder the machine's engine takes (sessionlog.Directory): an absolute path
// on its system, or one under ~/.
function folderPathFor(os: string | undefined, value: string): boolean {
  if (value.startsWith("~/")) return true;
  if (os === "windows") return /^[A-Za-z]:[\\/]/u.test(value) || value.startsWith("\\\\");
  return value.startsWith("/");
}

// StackedNamedCell is one column of a machine's row. A wide list has the names in the heading above the rows; a
// narrow one stacks the row and has no heading, so each value says its name.
function StackedNamedCell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 ${whenStackedFullWidth}`}>
      <div aria-hidden="true" className="mb-1 text-xs text-ink-faint @2xl/machines:hidden">{name}</div>
      {children}
    </div>
  );
}

// An empty port is the machine's own fixed port.
function PortInput({ machine, onEdit }: { machine: Machine; onEdit: EditMachine }) {
  const { t } = useLanguage();
  const typed = useTypedSetting<number | null>({
    text: machine.settings.port === undefined ? "" : String(machine.settings.port),
    parse: (text): ParsedSetting<number | null> => {
      if (text.trim() === "") return { value: null };
      const port = Number(text);
      return Number.isSafeInteger(port) && port >= minimumPort && port <= maximumPort
        ? { value: port }
        : { problem: t("settings.integerOutOfRange", { name: t("settings.machineColumnPort"), min: minimumPort, max: maximumPort }) };
    },
    onChange: (port) => onEdit("port", ({ port: _previous, ...settings }) => port === null ? settings : { ...settings, port }),
  });
  const described = useFieldError(typed.problem, {});

  return (
    <input
      type="number"
      inputMode="numeric"
      min={minimumPort}
      max={maximumPort}
      aria-label={t("settings.machineColumnPort")}
      {...described}
      className={`${sizedControl("w-full")} font-mono tabular-nums`}
      value={typed.shown}
      placeholder={t("settings.machinePortAutomatic")}
      onChange={(event) => typed.type(event.target.value)}
      onBlur={typed.leave}
    />
  );
}
