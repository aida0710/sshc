import { SettingsLoadState } from "./SettingsLoadState";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { PageSection } from "../ui/page";
import { SegmentedTabs } from "../ui/SegmentedTabs";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { SettingsSection } from "./SettingsSection";
import { ConversationLookFields } from "./ConversationLookFields";
import { CustomPaletteDraftProvider } from "./CustomPaletteDraftProvider";
import { ConversationBackgroundField, ConversationBehaviourFields, ConversationViewField, TerminalLimitFields, TerminalLookFields, TerminalSwitches } from "./TerminalSettingsFields";
import { TerminalCursorFields } from "./TerminalCursorFields";
import { TerminalLayoutFields } from "./TerminalLayoutFields";
import { TerminalFontSizeField } from "./TerminalFontSizeField";
import { TerminalIdentityField } from "./TerminalIdentityField";
import { TerminalPointerFields } from "./TerminalPointerFields";
import { TerminalPreview } from "./TerminalPreview";
import { TerminalSelectionColorFields } from "./TerminalSelectionColorFields";
import { TerminalSpacingFields } from "./TerminalSpacingFields";
import { TerminalTextFields } from "./TerminalTextFields";
import { LocalhostLinksField } from "./LocalhostLinksField";
import { PaletteField } from "./PaletteField";
import { TouchModeField } from "./TouchModeField";
import { useDraftProblem } from "./settingsDraftContext";
import { settingsItemOf } from "./settingsItems";
import { useSettingsItemRequested } from "./settingSpotlight";
import type { TypedNumber } from "./terminalSettingsDraft";
import { useTerminalSettingsDraft } from "./useTerminalSettingsDraft";

type TerminalSettingsTab = "look" | "text" | "operation" | "chat";

const tabLabels: Record<TerminalSettingsTab, MessageKey> = {
  look: "terminal.settingsGroupLook",
  text: "terminal.settingsGroupText",
  operation: "terminal.settingsGroupOperation",
  chat: "terminal.settingsGroupChat",
};

const tabs = Object.keys(tabLabels) as TerminalSettingsTab[];

const panelId = "terminal-settings-panel";

function tabId(tab: TerminalSettingsTab): string {
  return `terminal-settings-${tab}-tab`;
}

// 打ち込む数の欄があるタブ。表示のタブはターミナルのフォントサイズ、チャットのタブはチャットのフォントサイズだけである。
function tabOfNumber(field: TypedNumber["field"]): TerminalSettingsTab {
  if (field === "fontSize") return "look";
  return field === "conversationFontSize" ? "chat" : "operation";
}

// 画面のターミナルの設定: フォントサイズ、配色、フォント、背景、文字の太さとカーソル、クリップボードとキーボードとマウスの扱い、画面が持つ上限と、Claude Code の
// チャットの表示・背景・字。チャットの設定は、ターミナルの見た目と混ざらないよう、まとまりを分ける。PC では、
// まとまりごとのタブにして1画面に収める。スマホでは、どのまとまりもカードにして並べる。
//
// このページは、設定のページの上で選んだプリセット（presetId。このマシンのもの）を編集する。sshc エンジンが読む
// ターミナルの設定（開始フォルダ、最大セッション数など）は Sessions のページにある。
export function TerminalSettingsSection({ presetId, showHeading }: { presetId: string; showHeading: boolean }) {
  const t = useTranslate();
  const compact = useMediaQuery(mobileViewportQuery);
  const [tab, setTab] = useState<TerminalSettingsTab>("look");
  // 検索の結果や URL で開いた項目がほかのタブにあれば、そのタブを開く。開いたタブの行が、自分のところへ画面を動かす。
  const requested = useSettingsItemRequested();
  useEffect(() => {
    const group = requested === null ? undefined : settingsItemOf(requested.id)?.group;
    const requestedTab = tabs.find((candidate) => tabLabels[candidate] === group);
    if (requestedTab !== undefined) setTab(requestedTab);
  }, [requested]);
  const { ready, draft, unusable, problemOf, groupProps } = useTerminalSettingsDraft(presetId);
  // On a computer the field may be on another tab.
  const hidden = compact ? undefined : unusable.find((number) => tabOfNumber(number.field) !== tab);
  const firstProblem = hidden ?? unusable[0];
  useDraftProblem(firstProblem === undefined ? "" : problemOf(firstProblem), { outOfSight: hidden !== undefined });

  // 表示のタブは、配色の区画が自分の大きな見本を持つので、右の列の見本を置かない。区画の上と下の行は線で分ける。
  const look = (
    <>
      <div><TerminalFontSizeField {...groupProps} /></div>
      <div className="border-t border-line pt-3.5"><PaletteField {...groupProps} /></div>
      <div className="border-t border-line pt-3.5">
        <TerminalLookFields {...groupProps} />
        <TerminalSelectionColorFields {...groupProps} />
        <TerminalLayoutFields {...groupProps} />
      </div>
    </>
  );
  // The preview takes a column of its own only where the board leaves the fields room beside it. It goes by
  // the board's width, not the screen's: on a PC the navigation and the list of settings pages take 470px.
  const text = (
    <div className="grid items-start gap-6 @2xl:grid-cols-[minmax(0,1fr)_220px]">
      <div className="min-w-0">
        <TerminalTextFields {...groupProps} />
        <TerminalSpacingFields {...groupProps} />
        <TerminalCursorFields {...groupProps} />
      </div>
      <TerminalPreview draft={draft} />
    </div>
  );
  const chat = (
    <>
      <ConversationViewField {...groupProps} />
      <ConversationBehaviourFields {...groupProps} />
      <ConversationBackgroundField {...groupProps} />
      <ConversationLookFields {...groupProps} />
    </>
  );
  const operation = (
    <>
      <TerminalSwitches {...groupProps} />
      <div className="border-t border-line pt-1.5"><TerminalPointerFields {...groupProps} /></div>
      <div className="border-t border-line pt-1.5"><TerminalIdentityField {...groupProps} /></div>
      <div className="border-t border-line pt-1.5"><TouchModeField presetId={presetId} /></div>
      <div className="border-t border-line pt-1.5"><LocalhostLinksField presetId={presetId} /></div>
      <div className="border-t border-line pt-1.5"><TerminalLimitFields {...groupProps} limits="screen" /></div>
    </>
  );
  const panels: Record<TerminalSettingsTab, ReactNode> = { look, text, operation, chat };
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
      <CustomPaletteDraftProvider nameFieldOf={compact || tab === "look" ? draft.palette : ""}>
      <fieldset disabled={!ready} className="min-w-0 border-0 p-0">
        {compact ? (
          <div className="flex flex-col gap-3.5">
            {/* Each card's rows sit in their own box so the first row, right under the heading, has no line above it. */}
            <PageSection heading={t("terminal.settingsGroupLook")}>{look}</PageSection>
            <PageSection heading={t("terminal.settingsGroupText")}>{text}</PageSection>
            <PageSection heading={t("terminal.settingsGroupOperation")}><div>{operation}</div></PageSection>
            <PageSection heading={t("terminal.settingsGroupChat")}><div>{chat}</div></PageSection>
          </div>
        ) : (
          <div id={panelId} role="tabpanel" aria-labelledby={tabId(tab)} className="mt-[18px] border-t border-line pt-[18px]">
            {panels[tab]}
          </div>
        )}
      </fieldset>
      </CustomPaletteDraftProvider>
      <SettingsLoadState layout="line" />
    </SettingsSection>
  );
}
