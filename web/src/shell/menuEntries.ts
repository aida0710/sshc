import type { MessageKey } from "../i18n/messages";
import { sectionPath, type Section } from "../routing/sectionRoute";
import { settingsPageMeta, settingsTabPagePath, settingsTabPages, type SettingsPage, type SettingsTab } from "../settings/settingsRoute";
import type { IconName } from "../ui/icons";
import { sectionIcons, sectionLabels } from "./sectionPresentation";

export type MenuItem = {
  key: string;
  label: MessageKey;
  // description says in a few words what the page is for; the Menu shows it under the name.
  description: MessageKey;
  icon: IconName;
  href: string;
};

export type MenuGroup = {
  label: MessageKey;
  // settingsTab は、Settings のページのまとまりにだけ付く。Menu は、見出しにそのタブの名前を足す。
  settingsTab?: SettingsTab;
  items: MenuItem[];
};

function sectionItem(section: Section, description: MessageKey): MenuItem {
  return { key: section, label: sectionLabels[section], description, icon: sectionIcons[section], href: sectionPath(section) };
}

const settingsDescriptions: Record<SettingsPage, MessageKey> = {
  General: "menu.generalDescription",
  Appearance: "menu.appearanceDescription",
  Terminal: "menu.terminalDescription",
  Sessions: "menu.sessionsDescription",
  SFTP: "menu.sftpDescription",
  Shortcuts: "menu.shortcutsDescription",
  KeyBar: "menu.keyBarDescription",
  Notifications: "menu.notificationsDescription",
  Vault: "menu.vaultDescription",
  Machines: "menu.machinesDescription",
  Connections: "menu.connectionsDescription",
};

const configuration: MenuGroup = {
  label: "shell.navConnections",
  items: [sectionItem("Config", "menu.configDescription")],
};

const security: MenuGroup = {
  label: "shell.navKeysHosts",
  items: [
    sectionItem("Keys", "menu.keysDescription"),
    sectionItem("Known Hosts", "menu.knownHostsDescription"),
    sectionItem("Remote Keys", "menu.remoteKeysDescription"),
  ],
};

const vault: MenuGroup = {
  label: "shell.navVault",
  items: [
    sectionItem("Passwords", "menu.passwordsDescription"),
    sectionItem("Key Passphrases", "menu.keyPassphrasesDescription"),
    sectionItem("OTP", "menu.otpDescription"),
  ],
};

// Settings のページは、Settings の画面と同じタブごとに分けて出す。
function settingsOf(tab: SettingsTab, remoteShown: boolean): MenuGroup {
  return {
    label: "section.settings",
    settingsTab: tab,
    items: settingsTabPages(tab, remoteShown).map((page) => ({
      key: `${tab}/${page}`,
      label: settingsPageMeta[page].label,
      description: settingsDescriptions[page],
      icon: settingsPageMeta[page].icon,
      href: settingsTabPagePath(page, tab, remoteShown),
    })),
  };
}

const tools: MenuGroup = {
  label: "shell.navMaintenance",
  items: [
    sectionItem("Diagnostics", "menu.diagnosticsDescription"),
    sectionItem("Snippets", "menu.snippetsDescription"),
    sectionItem("Sync", "menu.syncDescription"),
    sectionItem("VPN", "menu.vpnDescription"),
    sectionItem("History", "menu.historyDescription"),
  ],
};

const others: MenuGroup = {
  label: "menu.others",
  items: [sectionItem("License", "menu.licenseDescription"), sectionItem("About", "menu.aboutDescription")],
};

// menuColumns は、広い画面での Menu の列: ~/.ssh に置くものと道具、画面とこのマシンの設定、リモートセッションの
// 接続先の設定（選んでいるあいだだけ）とそのほか。狭い画面では、同じまとまりをこの順に出す。
export function menuColumns(remoteShown: boolean): MenuGroup[][] {
  return [
    [configuration, security, vault],
    [settingsOf("preset", remoteShown), settingsOf("thisMachine", remoteShown)],
    [...(remoteShown ? [settingsOf("remote", remoteShown)] : []), tools, others],
  ];
}
