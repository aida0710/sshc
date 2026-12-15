import { useEffect, useState } from "react";
import { failureCode } from "../api/client";
import type { LocalShellProfile, SettingsApi } from "../api/settings";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { PageSection } from "../ui/page";
import { SettingsLoadState } from "./SettingsLoadState";
import { SettingsSection } from "./SettingsSection";
import { SharedConnectionSettings } from "./SharedConnectionSettings";
import { RestartProgramsField, SessionTitleField, TerminalLimitFields, TerminalStartFields, UndoCloseTimeField } from "./TerminalSettingsFields";
import { useDescribeFailure, useDraftProblem } from "./settingsDraftContext";
import { useTerminalSettingsDraft } from "./useTerminalSettingsDraft";

export type TerminalSessionsSettingsApi = Pick<SettingsApi, "localShellProfiles">;

const saveFailures: Partial<Record<string, MessageKey>> = {
  start_directory_missing: "terminal.startMissing",
  start_directory_not_a_directory: "terminal.startNotADirectory",
  start_directory_unusable: "terminal.startUnusable",
  terminal_limits_out_of_range: "terminal.limitsOutOfRange",
};

// sshc エンジンが読むターミナルの設定: ローカルシェルの開始フォルダと種類、最大セッション数、再生バッファ、閉じた
// セッションを戻せる時間、セッションの名前の付け方、開き直すときに Claude Code を起動し直すかを選ばせるか。選んで
// いるエンジン（リモートセッションでは接続先）のものを編集する。presetId は、そのエンジンが使うプリセットである。
// 下には、同じセッションの設定のうち、プリセットではなく全マシン共通のものを続ける。
export function TerminalSessionsSettingsSection({ api, presetId, showHeading }: {
  api: TerminalSessionsSettingsApi;
  presetId: string;
  showHeading: boolean;
}) {
  const t = useTranslate();
  const [profiles, setProfiles] = useState<LocalShellProfile[]>([]);
  const { ready, unusable, problemOf, groupProps } = useTerminalSettingsDraft(presetId);
  const firstProblem = unusable[0];
  useDraftProblem(firstProblem === undefined ? "" : problemOf(firstProblem));

  useDescribeFailure((error) => {
    const message = saveFailures[failureCode(error)];
    return message === undefined ? null : t(message);
  });

  useEffect(() => {
    let active = true;
    if (api.localShellProfiles !== undefined) {
      void api.localShellProfiles()
        .then((answer) => { if (active) setProfiles(answer.profiles); })
        .catch(() => undefined);
    }
    return () => { active = false; };
  }, [api]);

  return (
    <SettingsSection id="settings-sessions" label={t("settings.sessionsHeading")} icon="terminal" showHeading={showHeading}>
      <fieldset disabled={!ready} className="min-w-0 border-0 p-0">
        <div className="flex flex-col gap-3.5 md:gap-5">
          <PageSection heading={t("terminal.settingsGroupStart")}><div><TerminalStartFields {...groupProps} profiles={profiles} /></div></PageSection>
          <PageSection heading={t("terminal.settingsGroupConnection")}>
            <div>
              <TerminalLimitFields {...groupProps} limits="engine" />
              <UndoCloseTimeField {...groupProps} />
              <SessionTitleField {...groupProps} />
              <div className="border-t border-line pt-3">
                <RestartProgramsField {...groupProps} />
              </div>
            </div>
          </PageSection>
          <SharedConnectionSettings />
        </div>
      </fieldset>
      <SettingsLoadState layout="line" />
    </SettingsSection>
  );
}
