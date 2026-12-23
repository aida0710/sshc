import { useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { KeyConfig } from "../keyconfig/KeyConfig";
import { KeyBarConfig } from "../keybar/KeyBarConfig";
import { JoystickRepeatSettings } from "../keybar/JoystickRepeatSettings";
import { KeyboardOpeningSettings } from "../keybar/KeyboardOpeningSettings";
import { settingsApi, type SettingsApi } from "../api/settings";
import { vaultApi, type PasswordVaultStatus, type VaultApi } from "../api/vault";
import { useEngineApis } from "../shell/engineApis";
import { ShownMachineWording, useTranslate } from "../i18n/context";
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
import { presetName } from "./presetName";
import { Tag } from "../ui/Tag";
import { ClientEngineSettingsNote } from "./ClientEngineSettingsNote";
import { settingsLibraryOf, settingsPageMeta, settingsPagePath, settingsTabOf, type SettingsPage } from "./settingsRoute";
import { SettingsOwner } from "./SettingsOwner";
import { useSettingsTabs } from "./useSettingsTabs";
import { useScreenPreset } from "./screenPreset";
import { presetInUse, useSettingsOf, useShownRunTarget, useThisMachineSettings, type SettingsLibrary } from "./settingsStore";
import { PageHeader } from "../ui/page";
import { PageBoard } from "../ui/PageBoard";
import { PageChromeContext } from "../ui/pageChrome";
import { PageChromePortal } from "../ui/PageChromePortal";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { SettingScopeTag } from "./SettingScopeTag";
import { SettingsDraftProvider } from "./SettingsDraftProvider";
import { useSettingsDraft } from "./settingsDraftContext";
import { SettingsSaveBar } from "./SettingsSaveBar";
import type { NavigateLocationOptions, NavigationBlocker } from "../routing/useSectionRoute";
import { isImeComposing } from "../ui/imeComposition";
import { useFontListSettled } from "../fonts/useFontLibrary";
import { SettingSpotlightContext, useSettingSpotlightValue } from "./settingSpotlight";
import type { SettingsItemRequest } from "./useSettingsItemRequest";

// Settings also change the master password, which belongs to the vault.
export type SettingsPanelApi = SettingsApi & Pick<VaultApi, "passwordVault" | "changeMasterPassword">;

// 描いた大きさのままにするボタン（data-touch-compact。行の名前の右の、既定に戻すボタンなど）は高くしない。
const mobileTouchTargets =
  "max-md:[&_button:not([data-touch-compact])]:min-h-10 [&_a]:inline-flex max-md:[&_a]:min-h-10 [&_a]:items-center";

type SettingsPanelProps = {
  onVaultChanged?: ((status: PasswordVaultStatus) => void) | undefined;
  // Whether the vault has no master password; the engine never locks one. 渡さなければ（リモートセッションの Vault）、
  // その Vault に尋ねる。
  passwordless?: boolean | undefined;
  // api は、渡さなければ、選んでいる sshc エンジン（リモートセッション）の背景の画像と Vault の API。
  api?: SettingsPanelApi;
  page?: SettingsPage | "All";
  // ofThisMachine は、リモートセッションを選んでいるあいだに、このマシンのエンジンのページを開いているか。
  ofThisMachine?: boolean;
  terminalSessions?: SessionSettingsState;
  // onNavigatePage moves to another settings page from the list beside the card.
  onNavigatePage?: (path: string) => void;
  // 保存していない変更があるあいだ、ほかの画面へ移る前に確かめるために使う。
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
  onNavigateLocation?: ((url: string, options?: NavigateLocationOptions) => void) | undefined;
  // itemRequest は、検索の結果や URL で開いた項目。その行へ画面を動かして光らせる。
  itemRequest?: SettingsItemRequest | null;
};

// 設定の画面は、独立した節の並び。どの節で変えたものも、下の帯の［保存］まで1つの下書き
// （SettingsDraftProvider）で待つ。下書きは、開いているページの設定を持つエンジンのもの: プリセットとこのマシンの
// タブのページはこのマシン、リモートセッションのタブのページはそのエンジン。エンジンが変わるページへ移るときは、
// 下書きを作り直す。
export function SettingsPanel({ onNavigationBlockerChange, onNavigateLocation, itemRequest = null, ...props }: SettingsPanelProps) {
  const library: SettingsLibrary = props.page === undefined || props.page === "All"
    ? "shownEngine"
    : settingsLibraryOf({ page: props.page, ofThisMachine: props.ofThisMachine === true });
  // chosenPreset は、編集するために選んだプリセット。下書きを作り直しても残るように、ここで持つ。
  const [chosenPreset, setChosenPreset] = useState<string | null>(null);
  const shownRunTarget = useShownRunTarget();
  // フォントのカードは一覧を読むと増え、その下の行が動く。
  const rowsSettled = useFontListSettled();
  const spotlight = useSettingSpotlightValue(itemRequest, rowsSettled);
  const pagePath = props.page === undefined || props.page === "All" ? undefined : settingsPagePath(props.page, props.ofThisMachine === true);
  return (
    <SettingSpotlightContext.Provider value={spotlight}>
    <SettingsDraftProvider key={library} library={library} pagePath={pagePath} onNavigationBlockerChange={onNavigationBlockerChange} onNavigateLocation={onNavigateLocation}>
      {/* クライアントのページは、リモートセッションを選んでいるあいだも、クライアントのエンジンを相手にする。 */}
      <ShownMachineWording runTarget={library === "shownEngine" ? shownRunTarget : null}>
        <SettingsPages {...props} library={library} chosenPreset={chosenPreset} onChoosePreset={setChosenPreset} />
      </ShownMachineWording>
    </SettingsDraftProvider>
    </SettingSpotlightContext.Provider>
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
  ofThisMachine = false,
  library,
  terminalSessions,
  onVaultChanged,
  passwordless: givenPasswordless,
  onNavigatePage,
  chosenPreset,
  onChoosePreset,
}: Omit<SettingsPanelProps, "onNavigationBlockerChange" | "onNavigateLocation" | "itemRequest"> & {
  library: SettingsLibrary;
  chosenPreset: string | null;
  onChoosePreset: (id: string) => void;
}) {
  const t = useTranslate();
  const engine = useEngineApis();
  const all = page === "All";
  const remoteShown = useShownRunTarget() !== null;
  // ofRemote は、リモートセッションのエンジンのページを開いているか。それ以外は、このマシンのエンジンを相手にする。
  const ofRemote = remoteShown && library === "shownEngine";
  const api = useMemo<SettingsPanelApi>(
    () => givenApi ?? (ofRemote || !remoteShown ? { ...engine.settings, ...engine.secrets } : { ...settingsApi, ...vaultApi }),
    [givenApi, engine, ofRemote, remoteShown],
  );
  // App が持つ Vault の状態は、画面が相手にしているエンジンのもの。ほかのエンジンのページでは、その Vault に尋ねる。
  const passwordless = useVaultPasswordless(api, remoteShown && !ofRemote ? undefined : givenPasswordless);
  const draft = useSettingsDraft();
  const compact = useMediaQuery(mobileViewportQuery);
  const { settingsPagesSlot } = useContext(PageChromeContext);
  const editingPreset = useEditingPreset(chosenPreset, draft.dirty);
  const tab = all ? null : settingsTabOf({ page, ofThisMachine }, remoteShown);
  // sshc エンジンの設定もプリセットに置く。クライアントのページは編集するために選んだプリセットを、リモート
  // セッションのページは、その接続先が使っているプリセットを編集する（接続先のプリセットは、ここでは選ばない）。
  const remotePreset = presetInUse(useSettingsOf(library).document);
  const enginePreset = ofRemote ? remotePreset.id : editingPreset;
  // 見出しの横のタグは、タブが言うマシンと同じ名前で範囲を言う。
  const pageScope = all ? undefined : settingsPageMeta[page].scope;
  // sshc エンジンの設定のページも、値はプリセットに置く。
  const inPreset = !all && settingsPageMeta[page].group !== "shared" && settingsPageMeta[page].group !== "actions";
  const tabs = useSettingsTabs().tabs;
  const ownerName = tabs.find((candidate) => candidate.tab === tab)?.label;
  const remoteName = tabs.find((candidate) => candidate.tab === "remote")?.label;
  // クライアント側のマシンの sshc エンジンの設定は、選んでいるリモートセッションには効かない。
  const clientEnginePage = !all && tab === "thisMachine" && remoteName !== undefined && settingsPageMeta[page].group === "engine" ? page : null;
  const shows = (candidate: SettingsPage) => all || page === candidate;
  const pageTitle = all ? "settings.heading" : settingsPageMeta[page].label;
  const pageDescription = all ? undefined : settingsPageMeta[page].description;
  // スマホではページの一覧が出ないので、プリセットに保存するページが、編集するプリセットの欄を自分で持つ。
  const presetPickerOnPage = (compact || onNavigatePage === undefined) && (all || settingsPageMeta[page].group === "screen" || (settingsPageMeta[page].group === "engine" && !ofRemote));

  // A dialog opened from the page has its own fields and Enter; its events reach here through React's tree only.
  function saveOnEnter(event: KeyboardEvent) {
    if (event.key !== "Enter" || isImeComposing(event) || !savesOnEnter(event.target)) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    draft.save();
  }

  // Another preset's settings are another draft.
  const editPreset = (id: string) => draft.confirmBeforeDiscarding(() => onChoosePreset(id));

  const pageList = onNavigatePage === undefined || tab === null ? null : (
    <SettingsNavigation tab={tab} current={page === "All" ? null : page} onNavigate={onNavigatePage} editingPreset={editingPreset} onEditPreset={editPreset} inSidebar={settingsPagesSlot !== null} />
  );

  // ページの一覧（サイドバーを出しているあいだは、サイドバーの中）と、開いているページを1枚の板で並べる。
  return (
    <div className="contents" onKeyDown={saveOnEnter}>
    {settingsPagesSlot === null ? null : <PageChromePortal slot={settingsPagesSlot}>{pageList}</PageChromePortal>}
    <PageBoard
      saveBar
      aside={settingsPagesSlot === null ? pageList : null}
      className={mobileTouchTargets}
    >
      {/* スマホではページの一覧が出ないので、誰の設定かをページの上で言う。 */}
      {compact && tab !== null ? <div className="mb-3"><SettingsOwner tab={tab} /></div> : null}
      <PageHeader
        title={t(pageTitle)}
        meta={pageScope === undefined ? undefined : (
          // A long preset name is cut short inside this frame rather than widening the page.
          <span className="inline-flex min-w-0 max-w-full items-center">
            {!inPreset ? <SettingScopeTag scope={pageScope} presetId={editingPreset} engineName={ownerName} />
              : ofRemote ? <Tag truncate>{t("settings.scopePresetOf", { owner: ownerName ?? "", name: presetName(remotePreset, t("settings.presetStandard")) })}</Tag>
              : presetPickerOnPage ? <SettingScopeTag scope="eachPreset" />
              : <SettingScopeTag scope="preset" presetId={editingPreset} />}
          </span>
        )}
        description={pageDescription === undefined ? undefined : t(pageDescription)} titleOnPhone />
      {clientEnginePage === null || ownerName === undefined || remoteName === undefined ? null : (
        <ClientEngineSettingsNote page={clientEnginePage} client={ownerName} remote={remoteName} onNavigate={onNavigatePage} />
      )}
      {presetPickerOnPage ? <PresetPicker layout="bar" editing={editingPreset} onEdit={editPreset} /> : null}
      {shows("General") ? <GeneralSettingsSection showHeading={all} ofRemote={ofRemote} /> : null}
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
          <div className="flex flex-col gap-5">
            <KeyBarConfig presetId={editingPreset} />
            <JoystickRepeatSettings presetId={editingPreset} />
            <KeyboardOpeningSettings presetId={editingPreset} />
          </div>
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
      {shows("Machines") ? <MachinesSettingsSection showHeading={all} library={library} /> : null}
      {terminalSessions !== undefined && shows("Connections") ? <SessionSettingsSection terminalSessions={terminalSessions} showHeading={all} /> : null}
      <SettingsSaveBar />
    </PageBoard>
    </div>
  );
}
