import { useCallback } from "react";
import { vaultApi, type PasswordVaultStatus } from "../api/vault";
import { useTranslate } from "../i18n/context";
import type { Bindings } from "../keyconfig/bindings";
import type { Section } from "../routing/sectionRoute";
import { appActions, type AppActionContext } from "./appActions";
import type { PaletteCommand } from "./CommandPalette";
import { paletteActionCommands } from "./paletteActionCommands";
import { paletteRunTargetCommands } from "./paletteRunTargetCommands";
import { paletteSettingsItems } from "./paletteSettingsItems";
import { paletteSettingsPages } from "./paletteSettingsPages";
import type { SettingsItem } from "../settings/settingsItems";
import type { SettingsPage } from "../settings/settingsRoute";
import type { Snippet } from "../snippets/api";
import { hasSteps } from "../snippets/snippetKind";
import { focusShownNoticeCard, useNoticeCardShown } from "../terminal/shownNoticeCards";
import { openSnippetInQuickCommandsOf, runTerminalAction } from "../terminal/terminalActions";
import { usePaletteSettingCommands } from "./usePaletteSettingCommands";
import { usePendingTerminalAction } from "./usePendingTerminalAction";

type PaletteCommandsOptions = {
  // A Vault without a master password cannot be locked, so it has no lock command.
  passwordless: boolean;
  bindings: Bindings;
  actionContext: AppActionContext;
  // removeActiveFromSplit takes the session shown out of its split, or is null outside one.
  removeActiveFromSplit: (() => void) | null;
  osc52Enabled: boolean;
  onOSC52Change: (enabled: boolean) => Promise<void>;
  navigate: (section: Section) => boolean;
  addConnection: () => void;
  // openSettingsItem は、設定の1項目を開き、その行を光らせる。
  openSettingsItem: (item: SettingsItem) => void;
  openSettingsPage: (page: SettingsPage) => void;
  openLocalShell: () => void;
  // editSnippet は、Snippets の画面でスニペットを開く。
  editSnippet: (id: string) => void;
  // The engine answers a lock with the Vault's state: still unlocked means
  // it refused, and the screen keeps working with that state.
  onLocked: () => void;
  onStillUnlocked: (status: PasswordVaultStatus) => void;
};

// usePaletteCommands は、Ctrl/Cmd+K で移動だけでなく実行もできる操作を並べる。commands は何も打たなくても先頭に
// 並べる操作で、どこからでも何度かクリックしないと届かないものを選んでいる。laterCommands は、ショートカットの操作と
// 設定の切り替え、設定のページと1項目ずつ（打ったときだけ）で、接続先などのあとに続く。openSnippet は、見つけたスニペットを
// 選んだときに使う。
export function usePaletteCommands({
  passwordless,
  bindings,
  actionContext,
  removeActiveFromSplit,
  osc52Enabled,
  onOSC52Change,
  navigate,
  addConnection,
  openSettingsItem,
  openSettingsPage,
  openLocalShell,
  editSnippet,
  onLocked,
  onStillUnlocked,
}: PaletteCommandsOptions): { commands: PaletteCommand[]; laterCommands: PaletteCommand[]; openSnippet: (snippet: Snippet) => void } {
  const t = useTranslate();
  const { terminalFace, activeSessionId, runTargets, selectedRunTarget, chooseRunTarget } = actionContext;
  const onTerminal = usePendingTerminalAction({ terminalFace, activeSessionId, navigate });
  const settingCommands = usePaletteSettingCommands({ osc52Enabled, onOSC52Change });
  const noticeCardShown = useNoticeCardShown(activeSessionId);
  const commands: PaletteCommand[] = [
    // カードが出ているあいだだけ、先頭に出す。キーボードだけでターミナルからカードへ移る、いちばん短い道である。
    ...(noticeCardShown ? [{
      id: "focus-notice",
      label: t("palette.focusNotice"),
      detail: t("palette.focusNoticeDetail"),
      search: "notice question card focus answer お知らせ 知らせ 通知 確認 カード 移動",
      run: () => onTerminal(focusShownNoticeCard),
    }] : []),
    {
      id: "new-connection",
      label: t("palette.newConnection"),
      detail: t("palette.newConnectionDetail"),
      search: "new connection create host add 新規 接続 追加 作成",
      run: addConnection,
    },
    {
      id: "open-files",
      label: t("palette.openRemoteFiles"),
      detail: t("palette.openRemoteFilesDetail"),
      search: "sftp files remote browse ファイル リモート 転送",
      keys: bindings.sftp,
      run: () => { navigate("Files"); },
    },
    {
      id: "open-shell",
      label: t("palette.openLocalShell"),
      detail: t("palette.openLocalShellDetail"),
      search: "shell local terminal console シェル ローカル ターミナル",
      run: openLocalShell,
    },
    ...(passwordless ? [] : [{
      id: "lock-vault",
      label: t("palette.lockVault"),
      detail: t("palette.lockVaultDetail"),
      search: "lock vault secure ロック 保管庫 施錠",
      run: () => {
        void vaultApi.lockVault().then((status) => {
          if (status.unlocked) onStillUnlocked(status);
          else onLocked();
        }).catch(() => undefined);
      },
    }]),
  ];
  const laterCommands: PaletteCommand[] = [
    // From the palette an action of the terminal screen shows that screen first.
    ...paletteActionCommands({ t, bindings, appActions: appActions({ ...actionContext, terminalFace: true }), hasSession: activeSessionId !== null, runOnTerminal: (action) => onTerminal((sessionId) => runTerminalAction(sessionId, action)) }),
    ...paletteRunTargetCommands({ t, bindings, runTargets, selectedRunTarget, chooseRunTarget }),
    ...(removeActiveFromSplit === null ? [] : [{
      id: "remove-from-split",
      label: t("splitView.remove"),
      detail: "",
      search: "remove from split pane 分割 外す ペイン",
      run: removeActiveFromSplit,
    }]),
    ...settingCommands,
    ...paletteSettingsPages({ t, openSettingsPage }),
    ...paletteSettingsItems({ t, openSettingsItem }),
  ];
  // ターミナルを見ているときに探すスニペットは、そこで使うためのものである。手順のスニペットは、接続のときに動く
  // もので、ターミナルからは使えない。
  const openSnippet = useCallback((snippet: Snippet) => {
    if (terminalFace && activeSessionId !== null && !hasSteps(snippet)) onTerminal((sessionId) => openSnippetInQuickCommandsOf(sessionId, snippet.id));
    else editSnippet(snippet.id);
  }, [activeSessionId, editSnippet, onTerminal, terminalFace]);
  return { commands, laterCommands, openSnippet };
}
