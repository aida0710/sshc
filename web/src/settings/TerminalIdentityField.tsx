import { useTranslate } from "../i18n/context";
import { terminalIdentities, type TerminalIdentity } from "../terminal/terminalIdentity";
import { ChoiceSelect } from "./ChoiceSelect";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

// ターミナルの名前は製品の名前なので、どの言語でも同じに書く。
const identityNames: Record<TerminalIdentity, string> = {
  sshc: "sshc",
  ghostty: "Ghostty",
  kitty: "kitty",
  iterm2: "iTerm2",
};

// 中のプログラムに伝えるターミナルの名前。問い合わせには画面が、ローカルシェルの環境変数には sshc エンジンが使う。
export function TerminalIdentityField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  return (
    <SettingRow setting="terminal-identity" reset={fieldReset(props, ["terminalIdentity"])} label={t("terminal.identityLabel")} hint={t("terminal.identityHint")}>
      <ChoiceSelect value={draft.terminalIdentity}
        choices={terminalIdentities.map((identity) => ({ value: identity, label: identityNames[identity] }))}
        onChange={(next) => edit({ terminalIdentity: next })} />
    </SettingRow>
  );
}
