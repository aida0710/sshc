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

// MenuBand は、誰のものかで分けた Menu の大きなまとまり。tab は設定の画面と同じ相手で、"app" は sshc の
// アプリそのもの（ライセンス、言語、サインアウト）。
export type MenuBand = {
  tab: SettingsTab | "app";
  columns: MenuGroup[][];
};

export type MenuGroup = {
  label: MessageKey;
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

// settingsOf は、その相手の設定のページのまとまり。presets は、画面の設定（プリセット）のページのほうを指す。
function settingsOf(tab: SettingsTab, remoteShown: boolean, presets = false): MenuGroup {
  return {
    label: presets ? "settings.tabPreset" : "section.settings",
    items: settingsTabPages(tab, remoteShown).filter((page) => (settingsPageMeta[page].group === "screen") === presets).map((page) => ({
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

// menuBands は、Menu の帯。画面が相手にしている sshc エンジンのもの（~/.ssh に置くもの、Vault、道具、その設定）を
// 先に置く。リモートセッションを選んでいるあいだは、それが接続先のものになり、画面を出しているこのマシンの帯が
// 増える。プリセットは画面の設定なので、どちらを相手にしていても、このマシンの帯に置く。
export function menuBands(remoteShown: boolean): MenuBand[] {
  const presets = settingsOf("thisMachine", remoteShown, true);
  if (!remoteShown) {
    return [
      { tab: "thisMachine", columns: [[configuration, security, vault], [presets, settingsOf("thisMachine", remoteShown)], [tools]] },
      { tab: "app", columns: [[others]] },
    ];
  }
  return [
    { tab: "remote", columns: [[configuration, security], [vault, settingsOf("remote", remoteShown)], [tools]] },
    { tab: "thisMachine", columns: [[presets], [settingsOf("thisMachine", remoteShown)]] },
    { tab: "app", columns: [[others]] },
  ];
}
