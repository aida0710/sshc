import type { MessageKey } from "../i18n/messages";
import type { IconName } from "../ui/icons";
import type { SettingsLibrary } from "./settingsStore";

export const settingsPages = [
  "Appearance",
  "Terminal",
  "Shortcuts",
  "KeyBar",
  "Notifications",
  "Sessions",
  "SFTP",
  "Vault",
  "General",
  "Machines",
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

// SettingsTab は、設定の画面が誰のものか。thisMachine は画面を出しているこのマシンで、その sshc エンジンの設定と、
// 画面の設定（プリセット）を持つ。remote は選んでいるリモートセッションのエンジンで、選んでいるあいだだけある。
export type SettingsTab = "thisMachine" | "remote";

// SettingsLocation は、URL が指す設定のページ。ofThisMachine は、リモートセッションを選んでいるあいだに、
// このマシンのエンジンのページを開くための印（/settings/client/...）。
export type SettingsLocation = { page: SettingsPage; ofThisMachine: boolean };

const thisMachinePrefix = "/settings/client/";

// settingsTabOf は、ページが誰の設定の画面に入るか。remoteShown は、リモートセッションを選んでいるか。
export function settingsTabOf({ page, ofThisMachine }: SettingsLocation, remoteShown: boolean): SettingsTab {
  if (settingsPageMeta[page].group === "screen") return "thisMachine";
  return remoteShown && !ofThisMachine ? "remote" : "thisMachine";
}

// settingsTabPages は、その画面に入るページ。プリセットのページはこのマシンにだけある。セッションへの操作は、
// 画面が今相手にしているエンジンにだけ置く。
export function settingsTabPages(tab: SettingsTab, remoteShown: boolean): SettingsPage[] {
  return settingsPages.filter((page) => {
    const group = settingsPageMeta[page].group;
    if (group === "screen") return tab === "thisMachine";
    if (group === "actions") return tab === "remote" || !remoteShown;
    return true;
  });
}

// settingsLibraryOf は、ページがどのエンジンの設定を読み書きするか。
export function settingsLibraryOf({ page, ofThisMachine }: SettingsLocation): SettingsLibrary {
  return ofThisMachine || settingsPageMeta[page].group === "screen" ? "thisMachine" : "shownEngine";
}

export function settingsPagePath(page: SettingsPage, ofThisMachine = false): string {
  const path = settingsPageMeta[page].path;
  return ofThisMachine ? `${thisMachinePrefix}${path.slice("/settings/".length)}` : path;
}

// settingsTabPagePath は、タブの中のページの URL。
export function settingsTabPagePath(page: SettingsPage, tab: SettingsTab, remoteShown: boolean): string {
  return settingsPagePath(page, tab === "thisMachine" && remoteShown && settingsPageMeta[page].group !== "screen");
}

export function parseSettingsLocation(pathname: string): SettingsLocation | null {
  for (const ofThisMachine of [false, true]) {
    const page = settingsPages.find((candidate) => {
      const group = settingsPageMeta[candidate].group;
      if (ofThisMachine && (group === "screen" || group === "actions")) return false;
      const path = settingsPagePath(candidate, ofThisMachine);
      return pathname === path || pathname === `${path}/`;
    });
    if (page !== undefined) return { page, ofThisMachine };
  }
  return null;
}

export function canonicalSettingsPath(pathname: string): string | null {
  const location = parseSettingsLocation(pathname);
  return location === null ? null : settingsPagePath(location.page, location.ofThisMachine);
}

// settingsItemParameter は、設定のページの1項目を指す URL の問い合わせの名前（/settings/terminal?setting=font-size）。
// # ではなく問い合わせにするのは、画面の場所（useSectionRoute）がパスと問い合わせだけを持ち、# は最初のログインの
// 受け渡し（session/bootstrap.ts）が使うためである。
const settingsItemParameter = "setting";

// settingsItemPath は、page の id の項目を指す URL。
export function settingsItemPath(page: SettingsPage, id: string): string {
  return `${settingsPagePath(page)}?${new URLSearchParams({ [settingsItemParameter]: id }).toString()}`;
}

// settingsItemIdOf は、URL が指す設定の項目の id。設定のページでない、または項目を指さないときは null。
export function settingsItemIdOf(location: { pathname: string; search: string }): string | null {
  if (parseSettingsLocation(location.pathname) === null) return null;
  const id = new URLSearchParams(location.search).get(settingsItemParameter);
  return id === null || id === "" ? null : id;
}
