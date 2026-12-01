import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { KeyConfig } from "../keyconfig/KeyConfig";
import { KeyBarConfig } from "../keybar/KeyBarConfig";
import type { SettingsApi } from "../api/settings";
import type { PasswordVaultStatus, VaultApi } from "../api/vault";
import { useEngineApis } from "../shell/engineApis";
import { useTranslate } from "../i18n/context";
import { SettingsNavigation } from "./SettingsNavigation";
import { AppearanceSettingsSection } from "./AppearanceSettingsSection";
import { SessionSettingsSection, type SessionSettingsState } from "./SessionSettingsSection";
import { SFTPSettingsSection } from "./SFTPSettingsSection";
import { GeneralSettingsSection } from "./GeneralSettingsSection";
import { MachinesSettingsSection } from "./MachinesSettingsSection";
import { MasterPasswordSection } from "./MasterPasswordSection";
import { NotificationSettingsSection } from "./NotificationSettingsSection";
import { SettingsSection } from "./SettingsSection";
import { TerminalSettingsSection } from "./TerminalSettingsSection";
import { TerminalSessionsSettingsSection } from "./TerminalSessionsSettingsSection";
import { VaultAutoLockSection } from "./VaultAutoLockSection";
import { PresetPicker } from "./PresetPicker";
import { settingsLibraryOf, settingsPageMeta, type SettingsPage } from "./settingsRoute";
import { useScreenPreset } from "./screenPreset";
import { presetInUse, useSettings, useThisMachineSettings } from "./settingsStore";
import { PageHeader } from "../ui/page";
import { PageBoard } from "../ui/PageBoard";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { SettingScopeTag } from "./SettingScopeTag";
import { SettingsDraftProvider } from "./SettingsDraftProvider";
import { useSettingsDraft } from "./settingsDraftContext";
import { SettingsSaveBar } from "./SettingsSaveBar";
import type { NavigateLocationOptions, NavigationBlocker } from "../routing/useSectionRoute";
import { isImeComposing } from "../ui/imeComposition";

// Settings also change the master password, which belongs to the vault.
export type SettingsPanelApi = SettingsApi & Pick<VaultApi, "passwordVault" | "changeMasterPassword">;

const mobileTouchTargets =
  "[&_button]:min-h-10 [&_a]:inline-flex [&_a]:min-h-10 [&_a]:items-center " +
  "md:[&_button]:min-h-0 md:[&_a]:min-h-0";

type SettingsPanelProps = {
  onVaultChanged?: ((status: PasswordVaultStatus) => void) | undefined;
  // Whether the vault has no master password; the engine never locks one. 渡さなければ（リモートセッションの Vault）、
  // その Vault に尋ねる。
  passwordless?: boolean | undefined;
  // api は、渡さなければ、選んでいる sshc エンジン（リモートセッション）の背景の画像と Vault の API。
  api?: SettingsPanelApi;
  page?: SettingsPage | "All";
  terminalSessions?: SessionSettingsState;
  // onNavigatePage moves to another settings page from the list beside the card.
  onNavigatePage?: (path: string) => void;
  // 保存していない変更があるあいだ、ほかの画面へ移る前に確かめるために使う。
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
  onNavigateLocation?: ((url: string, options?: NavigateLocationOptions) => void) | undefined;
};

// 設定の画面は、独立した節の並び。どの節で変えたものも、下の帯の［保存］まで1つの下書き
// （SettingsDraftProvider）で待つ。下書きは、開いているページの設定を持つエンジンのもの: 画面の設定のページは
// このマシン、ほかのページは選んでいるエンジン。エンジンが変わるページへ移るときは、下書きを作り直す。
export function SettingsPanel({ onNavigationBlockerChange, onNavigateLocation, ...props }: SettingsPanelProps) {
  const library = props.page === undefined || props.page === "All" ? "shownEngine" : settingsLibraryOf(props.page);
  // chosenPreset は、編集するために選んだプリセット。下書きを作り直しても残るように、ここで持つ。
  const [chosenPreset, setChosenPreset] = useState<string | null>(null);
  return (
    <SettingsDraftProvider key={library} library={library} onNavigationBlockerChange={onNavigationBlockerChange} onNavigateLocation={onNavigateLocation}>
      <SettingsPages {...props} chosenPreset={chosenPreset} onChoosePreset={setChosenPreset} />
    </SettingsDraftProvider>
  );
}

// useEditingPreset は、画面の設定のページが編集するプリセットの id。選ぶまでは、この画面が読むプリセットを編集
// する。ほかで消されたプリセットも同じ扱い。保存していない変更があるあいだに、Settings の外でこの画面が読む
// プリセットを切り替えても、編集しているプリセットは変えない: 下書きは、そのプリセットへの変更である。
function useEditingPreset(chosenPreset: string | null, dirty: boolean): string {
  const presets = useThisMachineSettings().document?.presets;
  const onScreen = useScreenPreset().id;
  const followed = useRef(onScreen);
  if (!dirty) followed.current = onScreen;
  return chosenPreset !== null && presets?.some((preset) => preset.id === chosenPreset) ? chosenPreset : followed.current;
}

// useVaultPasswordless は、Vault にマスターパスワードが無いか。このマシンのものは App が知っている（given）。
// リモートセッションのものは、その Vault に尋ねる。答えるまでは、マスターパスワードがあるものとして扱う。
function useVaultPasswordless(api: Pick<VaultApi, "passwordVault">, given: boolean | undefined): boolean {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (given !== undefined) return;
    let current = true;
    api.passwordVault().then((vault) => { if (current) setAsked(vault.passwordless ?? false); }, () => undefined);
    return () => { current = false; };
  }, [api, given]);
  return given ?? asked;
}

// savesOnEnter says whether Enter in this field saves the page: the one-line fields. In a box of lines Enter starts a
// line, and on a button or a list it is that control's own.
function savesOnEnter(field: EventTarget): boolean {
  return field instanceof HTMLInputElement && ["text", "number"].includes(field.type);
}

function SettingsPages({
  api: givenApi,
  page = "All",
  terminalSessions,
  onVaultChanged,
  passwordless: givenPasswordless,
  onNavigatePage,
  chosenPreset,
  onChoosePreset,
}: Omit<SettingsPanelProps, "onNavigationBlockerChange" | "onNavigateLocation"> & {
  chosenPreset: string | null;
  onChoosePreset: (id: string) => void;
}) {
  const t = useTranslate();
  const engine = useEngineApis();
  const api = useMemo<SettingsPanelApi>(() => givenApi ?? { ...engine.settings, ...engine.secrets }, [givenApi, engine]);
  const passwordless = useVaultPasswordless(api, givenPasswordless);
  const draft = useSettingsDraft();
  const compact = useMediaQuery(mobileViewportQuery);
  const editingPreset = useEditingPreset(chosenPreset, draft.dirty);
  // sshc エンジンの設定のページは、選んでいるエンジンが使うプリセットに置いた値を編集する。
  const enginePreset = presetInUse(useSettings().document).id;
  const all = page === "All";
  const shows = (candidate: SettingsPage) => all || page === candidate;
  const pageTitle = all ? "settings.heading" : settingsPageMeta[page].label;
  const pageDescription = all ? undefined : settingsPageMeta[page].description;
  // On a phone the list of pages is not shown, so a screen page carries the picker itself.
  const presetPickerOnPage = (compact || onNavigatePage === undefined) && (all || settingsPageMeta[page].group === "screen");

  // A dialog opened from the page has its own fields and Enter; its events reach here through React's tree only.
  function saveOnEnter(event: KeyboardEvent) {
    if (event.key !== "Enter" || isImeComposing(event) || !savesOnEnter(event.target)) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    draft.save();
  }

  // Another preset's settings are another draft.
  const editPreset = (id: string) => draft.confirmBeforeDiscarding(() => onChoosePreset(id));

  // The list of pages on the left and the open page as one card, as in the design.
  return (
    <div className="contents" onKeyDown={saveOnEnter}>
    <PageBoard
      saveBar
      aside={onNavigatePage === undefined ? null : (
        <SettingsNavigation current={all ? null : page} onNavigate={onNavigatePage} editingPreset={editingPreset} onEditPreset={editPreset} />
      )}
      className={mobileTouchTargets}
    >
      <PageHeader
        title={t(pageTitle)}
        meta={all ? undefined : (
          // A long preset name is cut short inside this frame rather than widening the page.
          <span className="inline-flex min-w-0 max-w-full items-center">
            <SettingScopeTag scope={settingsPageMeta[page].scope} presetId={editingPreset} />
          </span>
        )}
        description={pageDescription === undefined ? undefined : t(pageDescription)} titleOnPhone />
      {presetPickerOnPage ? <PresetPicker layout="bar" editing={editingPreset} onEdit={editPreset} /> : null}
      {shows("General") ? <GeneralSettingsSection showHeading={all} /> : null}
      {shows("Appearance") ? <AppearanceSettingsSection presetId={editingPreset} showHeading={all} /> : null}
      {shows("Terminal") ? <TerminalSettingsSection presetId={editingPreset} showHeading={all} /> : null}
      {shows("Sessions") ? <TerminalSessionsSettingsSection api={api} presetId={enginePreset} showHeading={all} /> : null}
      {shows("SFTP") ? <SFTPSettingsSection presetId={enginePreset} showHeading={all} /> : null}
      {shows("Shortcuts") ? (
        <SettingsSection id="settings-shortcuts" label={t("shortcuts.heading")} icon="settings" showHeading={all}>
          <KeyConfig presetId={editingPreset} />
        </SettingsSection>
      ) : null}
      {shows("KeyBar") ? (
        <SettingsSection id="settings-key-bar" label={t("keyBar.heading")} icon="settings" showHeading={all}>
          <KeyBarConfig presetId={editingPreset} />
        </SettingsSection>
      ) : null}
      {shows("Notifications") ? <NotificationSettingsSection presetId={editingPreset} showHeading={all} /> : null}
      {shows("Vault") ? (
        <SettingsSection id="settings-vault" label={t("settings.vaultHeading")} icon="secrets" showHeading={all}>
          <div className="flex flex-col gap-5">
            <VaultAutoLockSection presetId={enginePreset} passwordless={passwordless} />
            <MasterPasswordSection api={api} onVaultChanged={onVaultChanged} />
          </div>
        </SettingsSection>
      ) : null}
      {shows("Machines") ? <MachinesSettingsSection showHeading={all} /> : null}
      {terminalSessions !== undefined && shows("Connections") ? <SessionSettingsSection terminalSessions={terminalSessions} showHeading={all} /> : null}
      <SettingsSaveBar />
    </PageBoard>
    </div>
  );
}
