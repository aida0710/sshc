import type { Locale } from "./locale";
import { messages, type MessageKey } from "./messages";

type Catalogue = Record<MessageKey, string>;

// The Android app draws the same pages as a browser, but a person holding it has no browser tab, no command line and
// no way to open sshc's files. What it says differently is kept here, so that a screen asks for one key whichever it
// runs in.

type Rewordings = Record<Locale, readonly (readonly [RegExp, string])[]>;

// appRewordings は、どの画面でも行う言い換えである。電話ではブラウザはいつもこのアプリのこと。
const appRewordings: Rewordings = {
  ja: [
    [/このブラウザ/gu, "このデバイス"],
    [/ブラウザのメモリ/gu, "アプリのメモリ"],
  ],
  en: [
    [/\bthis browser\b/gu, "this device"],
    [/\bThis browser\b/gu, "This device"],
    [/\bthe browser's memory\b/gu, "the app's memory"],
  ],
};

// deviceRewordings は、「このマシン」を電話のことと言い換える（docs/writing-style.md の「デバイス」）。多くの文の
// 「このマシン」は、画面が表示している sshcエンジンのマシンを指す。リモートセッションを選んでいる間は別の PC なので、
// 電話のエンジンを表示している間だけ言い換える。同期するマシンを指す「マシン」は変えない。
const deviceRewordings: Rewordings = {
  ja: [[/このマシン/gu, "このデバイス"]],
  en: [
    [/\bthis machine\b/gu, "this device"],
    [/\bThis machine\b/gu, "This device"],
  ],
};

// thisAppEngineKeys は、どのエンジンを表示していても、このアプリ（電話）のエンジンを「このマシン」と言う文である
// （リモートセッションの一覧、リモートのエンジンとの版の比較、リモートセッションの Settings で画面の設定の出どころを
// 言う文）。いつも言い換える。
const thisAppEngineKeys: ReadonlySet<string> = new Set<MessageKey>([
  "runTarget.thisMachineNote",
  "runTarget.incompatibleReason",
  "runTarget.remoteOlderReason",
  "runTarget.thisMachineOlderHeading",
  "runTarget.thisMachineOlderReason",
  "runTarget.updateThisMachine",
  "runTarget.updateThisMachineHint",
  "compatibility.sameForRemote",
  "compatibility.changesForRemote",
  "compatibility.matchesThisMachine",
  "compatibility.differsFromThisMachine",
  "runTarget.loadingThisMachine",
  "engineInfo.versionDiffers",
  "engineInfo.incompatible",
  "engineInfo.remoteOlder",
  "engineInfo.thisMachineOlder",
  "terminal.remoteIncompatible",
  "settings.screenPresetLabel",
  "settings.screenPresetNote",
  "settings.screenOnlyPageNote",
]);

// replacements are the strings a rewording cannot put right.
const replacements: Record<Locale, Partial<Catalogue>> = {
  ja: {
    "shell.bootstrapFailed": "ローカルセッションを開始できませんでした。アプリを開き直してください。",
    "shell.sessionEnded": "再読み込みするとローカルセッションを自動で復旧します。",
    "shortcuts.saveFailed": "保存できませんでした。プリセットを再読み込みし、接続状態を確認してください。",
    "sftp.manager.browserSource": "このデバイス",
    "sftp.manager.browserDestination": "このデバイスの保存先",
    "terminal.touchModeAutoHint": "タッチ優先の画面では、指でターミナルを操作する形にします。判定が合わないときは、オフにしてタッチかマウスに固定します。",
    "terminal.browserScrollbackLabel": "アプリのスクロールバック（行）",
    "terminal.noticeNotificationPermissionBody": "Claude Codeなどが許可や入力を待つと、sshcを閉じているあいだもAndroidの通知で知らせます。",
    "connection.encodingHint": "ターミナルでこの接続先に使います。",
    "menu.machinesDescription": "マシンごとのプリセット",
    "settings.machinesDescription": "Syncで同期しているマシンです。どのプリセットを使うかは、マシンごとに選びます。",
    "settings.languageBrowser": "デバイスに合わせる",
    "copy.refused": "クリップボードへの書き込みを拒否されました。",
    "reveal.warning": "秘密鍵をこのページに表示します。画面を見られる人や、クリップボードの履歴を読むアプリは、鍵を写し取れます。",
    "conn.basicAgentOrInherited": "継承した鍵",
    "desktop.closeAllNote": "すべてのセッションとポート転送を終了します。",
  },
  en: {
    "shell.bootstrapFailed": "Secure local session could not be started. Reopen the app.",
    "shell.sessionEnded": "Reload to recover the local session automatically.",
    "shortcuts.saveFailed": "Could not save. Reload the presets and check the connection.",
    "sftp.manager.browserSource": "This device",
    "sftp.manager.browserDestination": "Save location on this device",
    "terminal.touchModeAutoHint": "Use terminals by finger where the screen is touch first. Turn this off to fix touch or mouse when the screen is detected wrongly.",
    "terminal.browserScrollbackLabel": "App scrollback (lines)",
    "terminal.noticeNotificationPermissionBody": "When Claude Code or another program needs permission or input, Android notifies you even while sshc is closed.",
    "connection.encodingHint": "Used by this connection in the terminal.",
    "menu.machinesDescription": "Each machine's preset",
    "settings.machinesDescription": "The machines that sync. Each one chooses the preset it uses.",
    "settings.languageBrowser": "Follow the device",
    "copy.refused": "Writing to the clipboard was refused.",
    "reveal.warning": "The private key is shown on this page. Anyone who can see the screen, and apps that read the clipboard history, can copy it.",
    "conn.basicAgentOrInherited": "Inherited keys",
    "desktop.closeAllNote": "This closes every session and port forward.",
  },
};

// thisDeviceReplacements は、電話の sshcエンジンを表示している間だけの文である。リモートセッションを選んでいる間は、
// そのエンジンのマシン（PC）のファイル・履歴・VPN の話になる。
const thisDeviceReplacements: Record<Locale, Partial<Catalogue>> = {
  ja: {
    "sftp.local.engine": "このデバイス",
    "history.backupRetention": "変更前のファイルはアプリの中に残します。",
    "vpn.description": "Dockerが動いているマシンのsshcで使えます。このデバイスでは動きません。",
  },
  en: {
    "sftp.local.engine": "This device",
    "history.backupRetention": "Previous versions of changed files are kept inside the app.",
    "vpn.description": "Available in sshc on a machine running Docker. It does not run on this device.",
  },
};

function reword(text: string, rewordings: Rewordings[Locale]): string {
  return rewordings.reduce((worded, [pattern, replacement]) => worded.replace(pattern, replacement), text);
}

function reworded(locale: Locale, showingThisDevice: boolean): Catalogue {
  const entries = Object.entries(messages[locale]).map(([key, text]) => {
    const forApp = reword(text, appRewordings[locale]);
    return [key, showingThisDevice || thisAppEngineKeys.has(key) ? reword(forApp, deviceRewordings[locale]) : forApp];
  });
  return Object.fromEntries(entries) as Catalogue;
}

const built = new Map<string, Catalogue>();

// androidCatalogue は、Android のアプリの文言である。showingThisDevice は、画面が電話の sshcエンジンを表示しているか
// （リモートセッションを選んでいないか）。
export function androidCatalogue(locale: Locale, { showingThisDevice }: { showingThisDevice: boolean }): Catalogue {
  const cacheKey = `${locale}:${showingThisDevice}`;
  const existing = built.get(cacheKey);
  if (existing !== undefined) return existing;
  const catalogue = { ...reworded(locale, showingThisDevice), ...replacements[locale], ...(showingThisDevice ? thisDeviceReplacements[locale] : {}) };
  built.set(cacheKey, catalogue);
  return catalogue;
}
