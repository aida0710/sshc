import type { Locale } from "./locale";
import { messageTemplates, type Catalogue } from "./shownMachineWording";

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

// replacements are the strings a rewording cannot put right.
const replacements: Record<Locale, Partial<Catalogue>> = {
  ja: {
    "shell.bootstrapFailed": "ローカルセッションを開始できませんでした。アプリを開き直してください。",
    "shell.sessionEnded": "サインインが無効になりました。アプリを開き直してください。",
    "shortcuts.saveFailed": "保存できませんでした。プリセットを再読み込みし、接続状態を確認してください。",
    "sftp.manager.browserSource": "このデバイス",
    "settings.tabThisMachine": "このデバイス",
    "settings.tabClientCaption": "このデバイス",
    "settings.clientEngineNote": "ここはこのデバイス（{client}）の設定で、{remote}のセッションには適用されません。{remote}のセッションの設定は、{remote}の{page}で変更します。",
    "sftp.manager.browserDestination": "このデバイスの保存先",
    "terminal.touchModeAutoHint": "タッチ優先の画面では、指でターミナルを操作する形にします。判定が合わないときは、オフにしてタッチかマウスに固定します。",
    "terminal.browserScrollbackLabel": "アプリのスクロールバック（行）",
    "terminal.noticeNotificationPermissionBody": "Claude Codeなどが許可待ち・入力待ちになると、sshcを閉じている間もAndroidの通知でお知らせします。",
    "connection.encodingHint": "ターミナルでこの接続先に使います。",
    "menu.machinesDescription": "マシンごとのプリセット",
    "settings.machinesDescription": "Syncで同期しているマシンです。どのプリセットを使うかは、マシンごとに選びます。",
    "settings.languageBrowser": "デバイスに合わせる",
    "copy.refused": "クリップボードへの書き込みを拒否されました。",
    "reveal.warning": "秘密鍵をこのページに表示します。画面を閲覧できる人や、クリップボードの履歴を読み取るアプリによって、鍵をコピーされるおそれがあります。",
    "conn.basicAgentOrInherited": "継承した鍵",
    "desktop.closeAllNote": "すべてのセッションとポート転送を閉じます。取り消せる時間が過ぎるまでは停止せずに保持し、転送もその間は使えます。",
  },
  en: {
    "shell.bootstrapFailed": "Secure local session could not be started. Reopen the app.",
    "shell.sessionEnded": "The sign-in is no longer valid. Reopen the app.",
    "shortcuts.saveFailed": "Could not save. Reload the presets and check the connection.",
    "sftp.manager.browserSource": "This device",
    "settings.tabThisMachine": "This device",
    "settings.tabClientCaption": "This device",
    "settings.clientEngineNote": "These are this device's ({client}) settings and do not apply to sessions on {remote}. To change them for sessions on {remote}, use {page} of {remote}.",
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
    "desktop.closeAllNote": "This closes every session and port forward. They are kept running until the time to undo has passed, forwards included.",
  },
};

// thisDeviceReplacements は、電話の sshcエンジンを表示している間だけの文である。リモートセッションを選んでいる間は、
// そのエンジンのマシン（PC）のファイル・履歴・VPN の話になる。
const thisDeviceReplacements: Record<Locale, Partial<Catalogue>> = {
  ja: {
    "sftp.local.engine": "このデバイス",
    "history.backupRetention": "変更前のファイルはアプリ内に保存します。",
    "refusal.internal_error": "sshcエンジンで予期しないエラーが起きたため、保存できませんでした。もう一度保存してください。",
    "sftp.problem.spoolUnavailable": "sshcエンジンの一時領域を使用できないため、ダウンロードできません。デバイスを再起動してから、もう一度ダウンロードしてください。",
    "storageFailure.permissionDenied": "Androidがアプリ専用ストレージへのアクセスを拒否しました。エラーの詳細をコピーして共有してください。",
    "storageFailure.readOnly": "アプリ専用ストレージが読み取り専用です。デバイスを再起動してから再試行してください。",
    "storageFailure.io": "Androidがアプリ専用ストレージへの入出力エラーを報告しました。",
    "vpn.description": "Dockerが動作しているマシンのsshcで使用できます。このデバイスでは動作しません。",
  },
  en: {
    "sftp.local.engine": "This device",
    "history.backupRetention": "Previous versions of changed files are kept inside the app.",
    "refusal.internal_error": "The sshc engine failed unexpectedly, so the change was not saved. Save it again.",
    "sftp.problem.spoolUnavailable": "The sshc engine's download spool cannot be used. Restart the device, then download again.",
    "storageFailure.permissionDenied": "Android denied access to the app's private storage. Copy the error details for support.",
    "storageFailure.readOnly": "The app's private storage is read-only. Restart the device and try again.",
    "storageFailure.io": "Android reported an input/output failure while accessing the app's private storage.",
    "vpn.description": "Available in sshc on a machine running Docker. It does not run on this device.",
  },
};

function reword(text: string, rewordings: Rewordings[Locale]): string {
  return rewordings.reduce((worded, [pattern, replacement]) => worded.replace(pattern, replacement), text);
}

function reworded(locale: Locale): Catalogue {
  const entries = Object.entries(messageTemplates[locale]).map(([key, text]) => [key, reword(text, appRewordings[locale])]);
  return Object.fromEntries(entries) as Catalogue;
}

const built = new Map<string, Catalogue>();

// androidCatalogue は、Android のアプリの文のひな形である。画面が相手にしているマシンの名前（{shownMachine}）は、
// ブラウザと同じく t() が入れる（shownMachineWording.ts）。showingThisDevice は、画面が電話の sshcエンジンを表示して
// いるか（リモートセッションを選んでいないか）。
export function androidCatalogue(locale: Locale, { showingThisDevice }: { showingThisDevice: boolean }): Catalogue {
  const cacheKey = `${locale}:${showingThisDevice}`;
  const existing = built.get(cacheKey);
  if (existing !== undefined) return existing;
  const catalogue = { ...reworded(locale), ...replacements[locale], ...(showingThisDevice ? thisDeviceReplacements[locale] : {}) };
  built.set(cacheKey, catalogue);
  return catalogue;
}
