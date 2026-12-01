import type { MessageKey } from "../i18n/messages";
import type { IconName } from "../ui/icons";
import type { SettingsLibrary } from "./settingsStore";

export const settingsPages = [
  "General",
  "Machines",
  "Appearance",
  "Terminal",
  "Shortcuts",
  "KeyBar",
  "Notifications",
  "Sessions",
  "SFTP",
  "Vault",
  "Connections",
] as const;

export type SettingsPage = (typeof settingsPages)[number];

// SettingsGroup は、一覧でページが入るグループ。screen は画面の設定で、このマシンのプリセットに置く。どの
// リモートセッションを選んでいても、このマシンのものを編集する。engine は sshc エンジンの設定で、選んでいる
// リモートセッションのエンジン（選んでいなければこのマシン）のものを編集する。shared は、そのエンジンと設定を
// 共有するすべてのマシンに届く設定。actions は、そのエンジンのセッションへの操作。
export type SettingsGroup = "screen" | "engine" | "shared" | "actions";

// SettingsPageScope は、ページの設定が届く範囲（SettingScopeTag）。
export type SettingsPageScope = "preset" | "engine" | "allMachines" | "eachMachine";

export const settingsPageMeta: Record<
  SettingsPage,
  // description is only for what a person would not learn from the page itself. A line that restates what
  // the page shows is left out.
  { path: string; label: MessageKey; description?: MessageKey; icon: IconName; group: SettingsGroup; scope: SettingsPageScope }
> = {
  General: {
    path: "/settings/general",
    label: "settings.generalHeading",
    icon: "global",
    group: "shared",
    scope: "allMachines",
  },
  Appearance: {
    path: "/settings/appearance",
    label: "appearance.heading",
    icon: "appearance",
    group: "screen",
    scope: "preset",
  },
  Terminal: {
    path: "/settings/terminal",
    label: "terminal.settingsHeading",
    icon: "terminal",
    group: "screen",
    scope: "preset",
  },
  Sessions: {
    path: "/settings/sessions",
    label: "settings.sessionsHeading",
    icon: "terminal",
    group: "engine",
    scope: "engine",
  },
  SFTP: {
    path: "/settings/sftp",
    label: "sftp.settingsHeading",
    icon: "files",
    group: "engine",
    scope: "engine",
  },
  Shortcuts: {
    path: "/settings/shortcuts",
    label: "shortcuts.heading",
    description: "shortcuts.description",
    icon: "keyboard",
    group: "screen",
    scope: "preset",
  },
  KeyBar: {
    path: "/settings/keybar",
    label: "keyBar.heading",
    description: "keyBar.description",
    icon: "otp",
    group: "screen",
    scope: "preset",
  },
  Notifications: {
    path: "/settings/notifications",
    label: "terminal.browserNotificationsHeading",
    icon: "notification",
    group: "screen",
    scope: "preset",
  },
  Vault: {
    path: "/settings/vault",
    label: "settings.vaultHeading",
    icon: "secrets",
    group: "engine",
    scope: "engine",
  },
  Machines: {
    path: "/settings/machines",
    label: "settings.machinesHeading",
    description: "settings.machinesDescription",
    icon: "engine",
    group: "shared",
    scope: "eachMachine",
  },
  Connections: {
    path: "/settings/connections",
    label: "desktop.closeAllHeading",
    icon: "disconnect",
    group: "actions",
    scope: "engine",
  },
};

// settingsLibraryOf は、ページがどのエンジンの設定を読み書きするか。
export function settingsLibraryOf(page: SettingsPage): SettingsLibrary {
  return settingsPageMeta[page].group === "screen" ? "thisMachine" : "shownEngine";
}

export function settingsPagePath(page: SettingsPage): string {
  return settingsPageMeta[page].path;
}

export function parseSettingsPage(pathname: string): SettingsPage | null {
  return settingsPages.find((page) => {
    const path = settingsPagePath(page);
    return pathname === path || pathname === `${path}/`;
  }) ?? null;
}

export function canonicalSettingsPath(pathname: string): string | null {
  const page = parseSettingsPage(pathname);
  return page === null ? null : settingsPagePath(page);
}
