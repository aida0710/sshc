import type { SettingsItemRequest } from "../settings/useSettingsItemRequest";
import type { CreateConnectionDraft, CreationPrerequisite } from "../connections/createConnectionDraft";
import type { GeneratedPrivateKeyHandoff, GeneratedPublicKeyHandoff } from "../keys/workflow";
import type { BrowserLocation, NavigateLocationOptions, NavigationBlocker } from "../routing/useSectionRoute";
import type { FileTarget } from "../explorer/ConfigExplorer";
import type { Section } from "../routing/sectionRoute";
import type { InspectorContent } from "../ui/Inspector";
import type { TerminalSessionsState } from "../terminal/sessions";
import type { PasswordVaultStatus } from "../api/vault";
import type { HostEntry, Overview } from "../api/config";
import type { HostLook } from "./useDeclaredConfig";


export type Navigation = {
  location: BrowserLocation;
  fileTarget: FileTarget | null;
  onFileTargetHandled: (request: number) => void;
  onNavigate: (section: Section) => void;
  onNavigateLocation: (url: string, options?: NavigateLocationOptions) => void;
  onNavigateForCreation: (section: CreationPrerequisite) => void;
  onOpenFile: (path: string, line: number) => void;
  onNavigationBlockerChange: (blocker: NavigationBlocker | null) => void;
  // onOpenSearch opens the search over sessions, connections, files, snippets and settings (the palette).
  onOpenSearch: () => void;
  // settingsItemRequest は、検索の結果や URL で開いた設定の項目（Settings の画面が、その行へ動かして光らせる）。
  settingsItemRequest: SettingsItemRequest | null;
};

export type Handoff = {
  connectionKey: GeneratedPrivateKeyHandoff | null;
  publicKey: GeneratedPublicKeyHandoff | null;
  connectionDraft: CreateConnectionDraft | null;
  onAssignGeneratedKey: (key: GeneratedPrivateKeyHandoff) => void;
  onInstallGeneratedKey: (key: GeneratedPublicKeyHandoff) => void;
  onConnectionKeyApplied: () => void;
  onPublicKeyHandled: () => void;
  onConnectionDraftChange: (draft: CreateConnectionDraft | null) => void;
};

export type Shell = {
  onLock: () => void;
  onVaultChanged?: (status: PasswordVaultStatus) => void;
  // passwordless は、Vaultにマスターパスワードが無いかである。
  passwordless: boolean;
  onInspector: (content: InspectorContent) => void;
  // onShowInspector opens the details pane, for a page whose user just chose what to see in it.
  onShowInspector: () => void;
  terminalSessions: TerminalSessionsState;
  // runTarget is the engine new sessions open on; null is this machine.
  runTarget: string | null;
  // onOpenSSHSession は、接続を開いてからそのターミナルを表示する。cwd は開始位置である。
  onOpenSSHSession: (alias: string, cwd?: string) => Promise<void>;
  // onOpenSSHSessions opens a session for each of aliases, in that order, and shows the first.
  onOpenSSHSessions: (aliases: readonly string[]) => Promise<void>;
  // onOverviewRead hands over what a section read after changing the connections, for the searches outside it.
  onOverviewRead: (overview: Overview) => void;
  // onOpenLocalShell は、ローカルシェルを開いてそのターミナルを表示する。
  onOpenLocalShell: () => void;
  // onAddConnection は、新しい接続の入力を開いた Connections へ移る。
  onAddConnection: () => void;
  // SFTP locations can name an SSH connection or the engine filesystem.
  onOpenTerminal: (alias: string, cwd?: string) => Promise<void>;
};

export type Declared = {
  groups: string[];
  knownAliases: string[];
  hosts: HostEntry[];
  // read は、画面が扱う sshc エンジンの SSH の設定を読み終えたかである。読み終えるまで、ほかの値は空である。
  read: boolean;
  // hostVPN は、alias ごとに通るVPNルートの名前である。
  hostVPN: Map<string, string>;
  hostLook: Map<string, HostLook>;
};
