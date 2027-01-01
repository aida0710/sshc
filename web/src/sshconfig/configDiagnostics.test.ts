import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/context";
import { en, ja, type MessageKey } from "../i18n/messages";
import { describeConfigDiagnostic, describeConfigDiagnosticGroup, groupConfigDiagnostics, stopsSSHCommand } from "./configDiagnostics";

function translator(language: "en" | "ja"): Translate {
  const catalogue = language === "ja" ? ja : en;
  return (key: MessageKey, values: Record<string, string | number> = {}) => {
    let message: string = catalogue[key];
    for (const [name, value] of Object.entries(values)) message = message.replaceAll(`{${name}}`, String(value));
    return message;
  };
}

const noMatch = { severity: "warning", code: "include_no_match", path: "config", line: 2, detail: "~/.ssh/missing/*.conf" };

describe("config diagnostics", () => {
  it("says what the problem is about and where, instead of the engine's code", () => {
    const sentence = describeConfigDiagnostic(translator("ja"), noMatch);
    expect(sentence).toBe("Includeに一致するファイルがありません：~/.ssh/missing/*.conf（config:2）");
    expect(sentence).not.toContain("include_no_match");
  });

  it("leaves out a detail that only repeats the sentence", () => {
    const sentence = describeConfigDiagnostic(translator("en"), {
      severity: "info", code: "unstructured_line", path: "conf.d/old.conf", line: 7, detail: "line is preserved verbatim and can only be edited as raw text",
    });
    expect(sentence).toBe("sshc cannot read this line; it can only be edited as text (conf.d/old.conf:7)");
  });

  it("names the keyword OpenSSH cannot read, says that ssh stops working, and says where", () => {
    const typo = { severity: "warning", code: "unknown_directive", path: "conf.d/work.conf", line: 5, detail: "HostNmae" };
    expect(describeConfigDiagnostic(translator("ja"), typo)).toBe(
      "OpenSSHが解釈できない行です（HostNmae）。この行があると、OpenSSHは設定全体を読み込まず、sshコマンドを使用できなくなります（conf.d/work.conf:5）",
    );
    expect(describeConfigDiagnostic(translator("en"), typo)).toBe(
      "OpenSSH cannot read this line (HostNmae). While it is there, OpenSSH reads none of the configuration and the ssh command stops working (conf.d/work.conf:5)",
    );
    expect(describeConfigDiagnosticGroup(translator("ja"), "unknown_directive", 2)).toBe(
      "OpenSSHが解釈できない行が2件あります。1行でもあると、OpenSSHは設定全体を読み込まず、sshコマンドを使用できなくなります",
    );
  });

  it.each([
    ["unclosed_quote", "ProxyCommandの引用符が閉じていません（config:4）", "The quote in ProxyCommand is never closed (config:4)"],
    ["directive_without_argument", "ProxyCommandに値がありません（config:4）", "ProxyCommand has no value (config:4)"],
    ["invalid_value", "ProxyCommandの値をOpenSSHが解釈できません（config:4）", "OpenSSH cannot read the value of ProxyCommand (config:4)"],
  ])("names the keyword of a %s line, and counts it among the problems that stop ssh", (code, japanese, english) => {
    const problem = { severity: "warning", code, path: "config", line: 4, detail: "ProxyCommand" };
    expect(describeConfigDiagnostic(translator("ja"), problem)).toBe(japanese);
    expect(describeConfigDiagnostic(translator("en"), problem)).toBe(english);
    expect(stopsSSHCommand(problem)).toBe(true);
  });

  it("says that an included file cannot be opened without the engine's English reason", () => {
    const denied = { severity: "error", code: "include_permission_denied", path: "conf.d/work.conf", line: 0, detail: "open /home/me/.ssh/conf.d/work.conf: permission denied" };
    expect(describeConfigDiagnostic(translator("ja"), denied)).toBe("Includeのファイルを開く権限がありません（conf.d/work.conf）");
    expect(describeConfigDiagnostic(translator("en"), denied)).toBe("There is no permission to open this included file (conf.d/work.conf)");
    expect(stopsSSHCommand(denied)).toBe(true);
  });

  it("names the environment variable an Include needs, and whose environment lacks it", () => {
    const unset = { severity: "warning", code: "include_variable_unset", path: "config", line: 3, detail: "${SSH_CONFIG_DIR}" };
    expect(describeConfigDiagnostic(translator("ja"), unset)).toBe("Includeのパスの環境変数${SSH_CONFIG_DIR}が、sshcエンジンの環境にありません（config:3）");
    expect(describeConfigDiagnostic(translator("en"), unset)).toBe(
      "This Include's path uses ${SSH_CONFIG_DIR}, which is not set in the environment of the sshc engine (config:3)",
    );
  });

  it("keeps the code of a kind this screen does not know, so it can be looked up", () => {
    expect(describeConfigDiagnostic(translator("en"), { severity: "warning", code: "include_new_kind", path: "config", line: 0, detail: "x" }))
      .toBe("Configuration problem (include_new_kind): x (config)");
  });

  it("puts problems of one kind together, the most serious kind first, with a heading that counts them", () => {
    const groups = groupConfigDiagnostics([
      { severity: "info", code: "include_conditional", path: "config", line: 4, detail: "Host lab" },
      noMatch,
      { ...noMatch, line: 3 },
      { severity: "error", code: "include_cycle", path: "conf.d/a.conf", line: 1, detail: "conf.d/a.conf" },
    ]);
    expect(groups.map((group) => [group.code, group.diagnostics.length])).toEqual([
      ["include_cycle", 1], ["include_no_match", 2], ["include_conditional", 1],
    ]);
    expect(describeConfigDiagnosticGroup(translator("ja"), "include_no_match", 2)).toBe("一致するファイルがないIncludeが2件あります");
  });
});
