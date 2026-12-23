// Every key sshc keeps in the browser's storage. Listing them in one place
// shows what a reset has to clear and how the next key should be named.
//
// A new key is named sshc.<area>.<name>.v<version>: the screen or feature
// that owns it, what it holds, and the version of the stored shape, in
// lowercase kebab-case (sshc.connections.list-width.v2). A new shape takes a
// new version and the old key is left unread, so the value starts over from
// its default; nothing is carried over between browser storage keys.
// Keys named before this rule keep their names, because renaming one would
// reset that value in every browser.
//
// Settings are not kept here: they are synced through the engine (settingsStore.ts). The layout values below
// are the exception.

// localStorage outlives the tab and is shared by every tab of the origin.
export const localStorageKeys = {
  // A copy of the theme and the language in the synced settings, read before the engine answers so the first
  // screen is drawn in them. The synced settings are what counts; these only follow them.
  theme: "sshc.theme",
  locale: "sshc.language",
  // 同期した設定のさし色の写し。テーマと表示言語の写しと同じく、設定を読めないあいだ（起動してすぐ、ロック画面）に使う。
  accent: "sshc.appearance.accent.v1",
  browserRegistration: "sshc.browser.registration.v1",
  // このブラウザが結果のダイアログを見せた更新（JSON の並び。新しいものが後ろ）。どれも1度だけ開く。エンジン
  // （クライアントと、リモートセッションに選ぶ接続先）は、それぞれ自分の最後の更新を答える。
  updateShownResults: "sshc.update.shown-result.v2",
  // Layout values that a drag or a click changes: the column widths (px), the Home view ("list", or nothing for
  // the panels) and the SFTP split (the left pane's share, %). Synced, each change would be a change of the
  // synced settings, and a width fits the screen in front of the user, so each browser keeps its own. They keep
  // the names they had before the settings were synced, so a width chosen then comes back.
  navigationWidth: "sshc.navigation.width",
  connectionListWidth: "sshc.connections.list-width.v2",
  connectionGroupsWidth: "sshc.connections.groups-width.v1",
  quickConnectView: "sshc.home.quick-connect-view",
  sftpSplitRatio: "sshc.sftp.splitRatio",
  // Whether the navigation is hidden on a PC ("hidden", or nothing when shown), chosen with its shortcut.
  navigationHidden: "sshc.navigation.hidden.v1",
  // PC のターミナルの右に、セッションの詳細の列を出すか（"shown"、出さなければ何も置かない）。
  sessionDetailsShown: "sshc.terminal.session-details.v1",
  // Whether this device has finished with the notice that asks for permission to notify ("finished", or nothing). Each
  // device answers for itself, as the permission is its own. Only Android asked when the key was named, and it stays
  // the same so that a person who has answered is not asked again.
  notificationPermissionNoticeFinished: "sshc.android.notification-permission-notice.v1",
} as const;

// sessionStorage belongs to one tab and ends with it.
export const sessionStorageKeys = {
  sessionCSRF: "sshc.session.csrf",
  // このタブで選んでいる sshc エンジンの接続名（空ならこのマシン）。再読み込みで同じものを出す（tabRunTarget.ts）。
  runTarget: "sshc.remote-session.run-target.v1",
  // 入力欄に打って、まだ送っていない文（セッションごと）。1つも無ければ置かない（composerDrafts.ts）。
  composerDrafts: "sshc.terminal.composer-drafts.v1",
} as const;
