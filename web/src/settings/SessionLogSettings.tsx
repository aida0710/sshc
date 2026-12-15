import { CodeField } from "../editor/CodeField";
import { useTranslate } from "../i18n/context";
import { FieldRow } from "../ui/FieldRow";
import { SettingRow } from "./SettingRow";
import { CheckboxField } from "../ui/form";
import type { GlobalSettings } from "./settingsStore";
import { sessionLogRulesValid } from "./sessionLogRules";
import { SharedSettingsSection } from "./SharedSettingsSection";
import type { ChangeGlobal } from "./useGlobalSettings";
import { useTypedSetting, type ParsedSetting } from "./useTypedSetting";

type GlobalTerminalSettings = NonNullable<GlobalSettings["terminal"]>;

// SessionLogSettings is whether sessions keep a log of what their terminal showed, and which connections keep none
// (internal/sessionlog). Both are global settings; where a machine keeps the logs is that machine's (Machines).
export function SessionLogSettings({ terminal, change }: { terminal: GlobalTerminalSettings; change: ChangeGlobal }) {
  const t = useTranslate();
  const enabled = terminal.sessionLog ?? false;
  return (
    <SharedSettingsSection heading={t("settings.sessionLogHeading")}>
      <div>
        <SettingRow setting="session-log" label={t("settings.sessionLogLabel")} hint={t("settings.sessionLogHint")} interactiveChildren>
          <CheckboxField label={t("settings.sessionLogKeep")} checked={enabled} className="pt-1.5"
            onChange={(checked) => change("terminal.sessionLog", (settings) => {
              const { sessionLog: _previous, ...rest } = settings.terminal ?? {};
              return { ...settings, terminal: checked ? { ...rest, sessionLog: true } : rest };
            })} />
        </SettingRow>
        {enabled ? <SessionLogRulesField rules={terminal.sessionLogRules ?? ""} change={change} /> : null}
      </div>
    </SharedSettingsSection>
  );
}

// The draft takes only rules the engine takes: a half-typed pattern must not decide which sessions keep a log.
function SessionLogRulesField({ rules, change }: { rules: string; change: ChangeGlobal }) {
  const t = useTranslate();
  const typed = useTypedSetting<string>({
    text: rules,
    parse: (text): ParsedSetting<string> => sessionLogRulesValid(text) ? { value: text } : { problem: t("settings.sessionLogRulesInvalid") },
    onChange: (text) => change("terminal.sessionLogRules", (settings) => {
      const { sessionLogRules: _previous, ...rest } = settings.terminal ?? {};
      return { ...settings, terminal: text.trim() === "" ? rest : { ...rest, sessionLogRules: text } };
    }),
  });
  return (
    <FieldRow
      label={t("settings.sessionLogRulesLabel")}
      hint={t("settings.sessionLogRulesHint")}
      error={typed.problem === "" ? undefined : typed.problem}
      interactiveChildren
    >
      <CodeField
        label={t("settings.sessionLogRulesLabel")}
        value={typed.shown}
        minLines={4}
        maxLines={12}
        // oxlint-disable-next-line sshc/no-literal-ui-text -- 規則の入力例で、どの言語でも同じに書く
        placeholder={"prod-*\n!prod-web\n@local"}
        onChange={typed.type}
        onBlur={typed.leave}
      />
    </FieldRow>
  );
}
