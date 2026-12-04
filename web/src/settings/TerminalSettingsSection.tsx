import { SettingsLoadState } from "./SettingsLoadState";
import { useState } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { PageSection } from "../ui/page";
import { SegmentedTabs } from "../ui/SegmentedTabs";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { SettingsSection } from "./SettingsSection";
import { ConversationLookFields } from "./ConversationLookFields";
import { ConversationBackgroundField, ConversationViewField, TerminalLimitFields, TerminalLookFields, TerminalSwitches } from "./TerminalSettingsFields";
import { TerminalPreview } from "./TerminalPreview";
import { TouchModeField } from "./TouchModeField";
import { useDraftProblem } from "./settingsDraftContext";
import type { TypedNumber } from "./terminalSettingsDraft";
import { useTerminalSettingsDraft } from "./useTerminalSettingsDraft";

type TerminalSettingsTab = "look" | "operation";

const tabLabels: Record<TerminalSettingsTab, MessageKey> = {
  look: "terminal.settingsGroupLook",
  operation: "terminal.settingsGroupOperation",
};

const tabs = Object.keys(tabLabels) as TerminalSettingsTab[];

const panelId = "terminal-settings-panel";

function tabId(tab: TerminalSettingsTab): string {
  return `terminal-settings-${tab}-tab`;
}

// 表示のタブで打ち込む数は、ターミナルとチャットのフォントサイズだけである。
function tabOfNumber(field: TypedNumber["field"]): TerminalSettingsTab {
  return field === "fontSize" || field === "conversationFontSize" ? "look" : "operation";
}

// 画面のターミナルの設定: 配色、フォント、背景、クリップボードとキーボードの扱い、画面が持つ上限。PC では、
// まとまりごとのタブにして1画面に収める。スマホでは、どのまとまりもカードにして並べる。
//
// このページは、設定のページの上で選んだプリセット（presetId。このマシンのもの）を編集する。sshc エンジンが読む
// ターミナルの設定（開始フォルダ、最大セッション数など）は Sessions のページにある。
export function TerminalSettingsSection({ presetId, showHeading }: { presetId: string; showHeading: boolean }) {
  const t = useTranslate();
  const compact = useMediaQuery(mobileViewportQuery);
  const [tab, setTab] = useState<TerminalSettingsTab>("look");
  const { ready, draft, unusable, problemOf, groupProps } = useTerminalSettingsDraft(presetId);
  // On a computer the field may be on another tab.
  const hidden = compact ? undefined : unusable.find((number) => tabOfNumber(number.field) !== tab);
  const firstProblem = hidden ?? unusable[0];
  useDraftProblem(firstProblem === undefined ? "" : problemOf(firstProblem), { outOfSight: hidden !== undefined });

  // The preview takes a column of its own only where the board leaves the fields room beside it. It goes by
  // the board's width, not the screen's: on a PC the navigation and the list of settings pages take 470px.
  const look = (
    <div className="grid items-start gap-6 @2xl:grid-cols-[minmax(0,1fr)_220px]">
      <div className="min-w-0">
        <TerminalLookFields {...groupProps} />
        <ConversationViewField {...groupProps} />
        <ConversationBackgroundField {...groupProps} />
        <ConversationLookFields {...groupProps} />
      </div>
      <TerminalPreview
        palette={draft.palette}
        font={draft.font}
        background={draft.background}
        tint={draft.tint}
        fontSize={draft.fontSize}
      />
    </div>
  );
  const operation = (
    <>
      <TerminalSwitches {...groupProps} />
      <div className="border-t border-line pt-1.5"><TouchModeField presetId={presetId} /></div>
      <div className="border-t border-line pt-1.5"><TerminalLimitFields {...groupProps} limits="screen" /></div>
    </>
  );
  return (
    <SettingsSection id="settings-terminal" label={t("terminal.settingsHeading")} icon="terminal" showHeading={showHeading}>
      {compact ? null : (
        <SegmentedTabs
          label={t("terminal.settingsGroups")}
          tabs={tabs.map((value) => ({ value, label: t(tabLabels[value]) }))}
          value={tab}
          onChange={setTab}
          tabId={tabId}
          panelId={panelId}
        />
      )}
      <fieldset disabled={!ready} className="min-w-0 border-0 p-0">
        {compact ? (
          <div className="flex flex-col gap-3.5">
            {/* Each card's rows sit in their own box so the first row, right under the heading, has no line above it. */}
            <PageSection heading={t("terminal.settingsGroupLook")}>{look}</PageSection>
            <PageSection heading={t("terminal.settingsGroupOperation")}><div>{operation}</div></PageSection>
          </div>
        ) : (
          <div id={panelId} role="tabpanel" aria-labelledby={tabId(tab)} className="mt-[18px] border-t border-line pt-[18px]">
            {tab === "look" ? look : operation}
          </div>
        )}
      </fieldset>
      <SettingsLoadState layout="line" />
    </SettingsSection>
  );
}
