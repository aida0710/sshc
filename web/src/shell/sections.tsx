import { OverviewPanel } from "../overview/OverviewPanel";
import type { Section } from "../routing/sectionRoute";
import { parseSettingsLocation } from "../settings/settingsRoute";
import type { SFTPTarget } from "../sftp/SFTPPanel";
import { sessionSlotsLeft } from "../terminal/sessions";
import { PageBoard } from "../ui/PageBoard";
import { CodeLoadFailure } from "../ui/CodeLoadFailure";
import { CodeSuspense } from "../ui/CodeSuspense";
import { lazyWithPreload } from "../ui/lazyWithPreload";
import { RouteSkeleton } from "../ui/RouteSkeleton";
import { saveBarScrollRoom } from "../ui/saveBarSlot";
import { useTranslate } from "../i18n/context";
import { menuBands } from "./menuEntries";
import { MenuPanel } from "./MenuPanel";
import { sectionLabels } from "./sectionPresentation";
import type { Declared, Handoff, Navigation, Shell } from "./sectionProps";

const AboutPage = lazyWithPreload(() => import("../about/AboutPage").then((module) => ({ default: module.AboutPage })));
const LicensePage = lazyWithPreload(() => import("../licenses/LicensePage").then((module) => ({ default: module.LicensePage })));

const ConnectionsPage = lazyWithPreload(() =>
  import("../connections/ConnectionsPage").then(({ ConnectionsPage }) => ({
    default: ConnectionsPage,
  })),
);
const ConfigExplorer = lazyWithPreload(() =>
  import("../explorer/ConfigExplorer").then(({ ConfigExplorer }) => ({
    default: ConfigExplorer,
  })),
);
const HistoryPanel = lazyWithPreload(() =>
  import("../history/HistoryPanel").then(({ HistoryPanel }) => ({
    default: HistoryPanel,
  })),
);
const KeysScreen = lazyWithPreload(() =>
  import("../keys/KeysScreen").then(({ KeysScreen }) => ({
    default: KeysScreen,
  })),
);
const DiagnosticsPanel = lazyWithPreload(() =>
  import("../diagnostics/DiagnosticsPanel").then(({ DiagnosticsPanel }) => ({
    default: DiagnosticsPanel,
  })),
);
const SecretsPanel = lazyWithPreload(() =>
  import("../secrets/SecretsPanel").then(({ SecretsPanel }) => ({
    default: SecretsPanel,
  })),
);
const SettingsPanel = lazyWithPreload(() =>
  import("../settings/SettingsPanel").then(({ SettingsPanel }) => ({
    default: SettingsPanel,
  })),
);
const VPNPanel = lazyWithPreload(() =>
  import("../vpn/VPNPanel").then(({ VPNPanel }) => ({ default: VPNPanel })),
);
const SyncPanel = lazyWithPreload(() =>
  import("../sync/SyncPanel").then(({ SyncPanel }) => ({ default: SyncPanel })),
);
const KnownHostsPanel = lazyWithPreload(() =>
  import("../knownhosts/KnownHostsPanel").then(({ KnownHostsPanel }) => ({
    default: KnownHostsPanel,
  })),
);
const RemoteKeyPanel = lazyWithPreload(() =>
  import("../remotekeys/RemoteKeyPanel").then(({ RemoteKeyPanel }) => ({
    default: RemoteKeyPanel,
  })),
);
const SFTPWorkspace = lazyWithPreload(() =>
  import("../sftp/SFTPWorkspace").then(({ SFTPWorkspace }) => ({
    default: SFTPWorkspace,
  })),
);
const SnippetsPanel = lazyWithPreload(() =>
  import("../snippets/SnippetsPanel").then(({ SnippetsPanel }) => ({
    default: SnippetsPanel,
  })),
);

// preloadSectionPages fetches the code of every page drawn on demand, one after another, so that a page
// opened for the first time is drawn at once instead of after its skeleton. The pages of the phone's bottom bar
// come first, then the Menu's.
export async function preloadSectionPages() {
  const pages = [
    ConnectionsPage, SFTPWorkspace, SettingsPanel, ConfigExplorer, KeysScreen, KnownHostsPanel, RemoteKeyPanel, SecretsPanel,
    SnippetsPanel, SyncPanel, VPNPanel, HistoryPanel, DiagnosticsPanel, AboutPage, LicensePage,
  ];
  for (const page of pages) {
    await page.preload();
  }
}

export const startSections: Section[] = ["Home", "Connections", "Files"];

// The id the header's toggle points at with aria-controls.
export const navigationId = "primary-navigation";

// Which section fills the main pane. The terminal is not a section of its
// own: it stays mounted behind whatever is shown, so it is drawn elsewhere.
export type SectionViewProps = {
  section: Section;
  navigation: Navigation;
  handoff: Handoff;
  shell: Shell;
  // declared is what the SSH configuration of the engine the screens work with declares.
  declared: Declared;
  sftpTarget: SFTPTarget | null;
  onSftpTargetHandled: (request: number) => void;
};

// pageScroller is what scrolls a page. On a phone the bottom bar floats over its end, so the end is padded
// to scroll clear of the bar, and scrolling something into view (a form opened in a row) stops above it.
// relative は、ページの中の隠した入力欄（sr-only。カードの radio など）の位置の基準をこの箱にする。外の箱が基準だと、
// 入力欄がスクロールに付いて動かず、フォーカスしたときに外の箱のほうが動いて、ページが画面の外へ出る。
const pageScroller = `relative h-full overflow-y-auto pb-(--mobile-navigation-inset) scroll-pb-(--mobile-navigation-inset) ${saveBarScrollRoom}`;

export function SectionView(props: SectionViewProps) {
  if (props.section === "Terminal") {
    return null;
  }
  if (props.section === "Connections") {
    return (
      <ConnectionsPage
        key={props.shell.runTarget ?? ""}
        onInspector={props.shell.onInspector}
        creationDraft={props.handoff.connectionDraft}
        onCreationDraftChange={props.handoff.onConnectionDraftChange}
        onNavigateForCreation={props.navigation.onNavigateForCreation}
        location={props.navigation.location}
        onNavigateLocation={props.navigation.onNavigateLocation}
        onNavigationBlockerChange={props.navigation.onNavigationBlockerChange}
        preferredKey={props.handoff.connectionKey}
        onPreferredKeyApplied={props.handoff.onConnectionKeyApplied}
        onOpenSSHSession={props.shell.onOpenSSHSession}
        onOpenSSHSessions={props.shell.onOpenSSHSessions}
        sessionsLeft={sessionSlotsLeft(props.shell.terminalSessions)}
        onOpenLocalShell={props.shell.onOpenLocalShell}
        onOverviewRead={props.shell.onOverviewRead}
      />
    );
  }
  if (props.section === "Home") {
    // Home draws its own card, with its name and count in the heading.
    return (
      <div className={pageScroller}>
        <OverviewPanel
          runTarget={props.shell.runTarget}
          onNavigate={props.navigation.onNavigate}
          onNavigateLocation={props.navigation.onNavigateLocation}
          onConnect={props.shell.onOpenSSHSession}
          onAddConnection={props.shell.onAddConnection}
          onOpenLocalShell={props.shell.onOpenLocalShell}
        />
      </div>
    );
  }
  if (props.section === "Files" || props.section === "Config" || props.section === "Snippets") {
    // These workspaces draw their own cards, filling the pane like Connections. While one loads, an
    // empty card holds the place.
    return (
      <div className="h-full min-h-0 overflow-hidden">
        <CodeSuspense fallback={<PageBoard fill><RouteSkeleton /></PageBoard>} failed={<PageBoard fill><CodeLoadFailure /></PageBoard>}>
          <SectionPage {...props} />
        </CodeSuspense>
      </div>
    );
  }
  if (props.section === "Menu") {
    // The Menu keeps its own margins: 8px around its card on a wide screen, as in the design.
    return (
      <div className={pageScroller}>
        <MenuPanel bands={menuBands(props.shell.runTarget !== null)} onNavigate={props.navigation.onNavigateLocation} onOpenSearch={props.navigation.onOpenSearch} />
      </div>
    );
  }
  if (props.section === "Settings") {
    // Settings draws its own card, with its list of pages beside it.
    return (
      <div className={pageScroller}>
        <SectionPage {...props} />
      </div>
    );
  }
  return (
    <div className={pageScroller}>
      {/* Known Hosts puts its empty state in the middle of the card. */}
      <PageBoard saveBar stretch={props.section === "Known Hosts"}>
        <SectionPage {...props} />
      </PageBoard>
    </div>
  );
}

function SectionPage({
  section,
  navigation,
  handoff,
  shell,
  declared,
  sftpTarget,
  onSftpTargetHandled,
}: SectionViewProps) {
  const t = useTranslate();
  const { fileTarget, onNavigateLocation } = navigation;
  const {
    onLock,
    onVaultChanged,
    passwordless,
    onInspector,
    onShowInspector,
    terminalSessions,
    onOpenTerminal,
  } = shell;
  // 画面はまるごと選んでいる sshc エンジンのもの。エンジンを替えたら、その画面を作り直す（key）。
  if (section === "About") return <AboutPage key={shell.runTarget ?? ""} />;
  if (section === "License") return <LicensePage />;
  if (section === "Config") {
    return (
      <ConfigExplorer
        key={shell.runTarget ?? ""}
        location={navigation.location}
        target={fileTarget}
        onTargetHandled={navigation.onFileTargetHandled}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
        onNavigateLocation={onNavigateLocation}
      />
    );
  }
  if (section === "Files") {
    return (
      <SFTPWorkspace
        key={shell.runTarget ?? ""}
        title={t(sectionLabels.Files)}
        aliases={declared.knownAliases}
        hosts={declared.hosts}
        hostVPN={declared.hostVPN}
        hostLook={declared.hostLook}
        target={sftpTarget}
        onTargetHandled={onSftpTargetHandled}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
        onNavigateLocation={onNavigateLocation}
        onOpenTerminal={onOpenTerminal}
      />
    );
  }
  if (section === "Snippets") {
    return (
      <SnippetsPanel
        key={shell.runTarget ?? ""}
        aliases={declared.knownAliases}
        aliasesRead={declared.read}
        location={navigation.location}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
        onNavigateLocation={onNavigateLocation}
      />
    );
  }
  if (section === "Passwords" || section === "Key Passphrases" || section === "OTP") {
    const kind = section === "Passwords"
      ? "password"
      : section === "Key Passphrases"
        ? "key_passphrase"
        : "totp";
    // Locking another engine's Vault leaves this machine's as it is, so this machine's lock screen is not shown.
    return (
      <SecretsPanel
        key={shell.runTarget ?? ""}
        kind={kind}
        {...(shell.runTarget === null ? { onLock } : {})}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
        onNavigateLocation={onNavigateLocation}
      />
    );
  }
  if (section === "Settings") {
    return (
      <SettingsPanel
        key={shell.runTarget ?? ""}
        page={parseSettingsLocation(navigation.location.pathname)?.page ?? "General"}
        ofThisMachine={parseSettingsLocation(navigation.location.pathname)?.ofThisMachine === true}
        terminalSessions={terminalSessions}
        // このマシンの Vault の状態は App が持つ。リモートセッションの Vault は、設定の画面がその Vault に尋ねる。
        {...(shell.runTarget === null ? { onVaultChanged, passwordless } : {})}
        onNavigatePage={(path) => navigation.onNavigateLocation(path)}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
        onNavigateLocation={onNavigateLocation}
        itemRequest={navigation.settingsItemRequest}
      />
    );
  }
  if (section === "Sync") {
    return <SyncPanel key={shell.runTarget ?? ""} onNavigationBlockerChange={navigation.onNavigationBlockerChange} onNavigateLocation={onNavigateLocation} />;
  }
  if (section === "VPN") {
    return (
      <VPNPanel
        key={shell.runTarget ?? ""}
        onNavigationBlockerChange={navigation.onNavigationBlockerChange}
        onNavigateLocation={onNavigateLocation}
      />
    );
  }
  if (section === "History") {
    return <HistoryPanel key={shell.runTarget ?? ""} />;
  }
  if (section === "Keys") {
    return (
      <KeysScreen
        key={shell.runTarget ?? ""}
        onInspector={onInspector}
        onShowInspector={onShowInspector}
        groups={declared.groups}
        onOverviewRead={shell.onOverviewRead}
        onAssignGeneratedKey={handoff.onAssignGeneratedKey}
        onInstallGeneratedKey={handoff.onInstallGeneratedKey}
        onOpenSync={() => navigation.onNavigate("Sync")}
      />
    );
  }
  if (section === "Known Hosts") {
    return <KnownHostsPanel key={shell.runTarget ?? ""} />;
  }
  if (section === "Remote Keys") {
    return (
      <RemoteKeyPanel
        key={shell.runTarget ?? ""}
        hosts={declared.knownAliases}
        preferredPublicKeyPath={handoff.publicKey?.publicRelativePath ?? null}
        onPreferredPublicKeyHandled={handoff.onPublicKeyHandled}
      />
    );
  }
  if (section === "Diagnostics") {
    return <DiagnosticsPanel key={shell.runTarget ?? ""} hosts={declared.knownAliases} />;
  }
  return (
    <section aria-labelledby="section-heading" className="flex flex-col gap-4">
      <h2 id="section-heading" className="font-medium">
        {section}
      </h2>
    </section>
  );
}
