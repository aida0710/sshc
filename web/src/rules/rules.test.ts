import { describe, expect, it } from "vitest";
import corpus from "./corpus.generated.json";
import { maxKeyBarPresetNameLength } from "./keyBar.generated";
import {
  formatDirectiveValues,
  formatValues,
  isValidAlias,
  isValidGroupName,
  isValidHostName,
  credentialNameProblem,
  keyBarPresetNameProblem,
  keyFileNameProblem,
  machineNameProblem,
  maxMachineNameLength,
  maxPresetNameLength,
  paletteNameProblem,
  parseDirectiveValues,
  parseValues,
  presetNameProblem,
  shortcutPresetNameProblem,
  snippetNameProblem,
  workspaceNameProblem,
} from "./rules";
import { maxShortcutPresetNameLength } from "./shortcuts.generated";

function neverStricter(
  kind: string,
  cases: readonly { input: string; valid: boolean; why: string }[],
  accepts: (input: string) => boolean,
) {
  describe(`${kind}: サーバーより厳しくしない`, () => {
    for (const item of cases) {
      if (!item.valid) continue;
      it(`受け入れる: ${JSON.stringify(item.input)}: ${item.why}`, () => {
        expect(accepts(item.input)).toBe(true);
      });
    }
  });
}

neverStricter("グループ名", corpus.groupName, isValidGroupName);
neverStricter("ホスト名", corpus.hostName, isValidHostName);
neverStricter("alias", corpus.alias, isValidAlias);
neverStricter("鍵のファイル名", corpus.keyFileName, (input) => keyFileNameProblem(input) === null);

describe("画面がサーバーより緩いところ", () => {
  it("グループ名で見逃すものを数える", () => {
    const missed = corpus.groupName.filter((item) => !item.valid && isValidGroupName(item.input));
    expect(missed.map((item) => item.input)).toEqual([]);
  });

  it("alias で見逃すものを数える", () => {
    const missed = corpus.alias.filter((item) => !item.valid && isValidAlias(item.input));
    expect(missed.map((item) => item.input)).toEqual([]);
  });

  it("鍵のファイル名で見逃すものを数える", () => {
    const missed = corpus.keyFileName.filter((item) => !item.valid && keyFileNameProblem(item.input) === null);
    expect(missed.map((item) => item.input)).toEqual([]);
  });
});

describe("文字の種類を限らない名前", () => {
  const nameProblems = [
    { kind: "ワークスペース", problemOf: workspaceNameProblem },
    { kind: "スニペット", problemOf: snippetNameProblem },
    { kind: "プリセット", problemOf: presetNameProblem },
    { kind: "ショートカットのプリセット", problemOf: shortcutPresetNameProblem },
    { kind: "キーバーのプリセット", problemOf: keyBarPresetNameProblem },
    { kind: "マシン", problemOf: machineNameProblem },
    { kind: "配色", problemOf: paletteNameProblem },
    { kind: "共有の認証情報", problemOf: credentialNameProblem },
  ];

  it.each(nameProblems)("$kindの名前は、双方向制御文字があると断る", ({ problemOf }) => {
    expect(problemOf("ops\u202edunlin")).toBe("bidirectionalControl");
    expect(problemOf("\u2066pelican\u2069")).toBe("bidirectionalControl");
  });

  it.each(nameProblems)("$kindの名前は、日本語と、ゼロ幅接合子でつないだ絵文字を受け入れる", ({ problemOf }) => {
    expect(problemOf("踏み台 \u{1F469}\u200d\u{1F4BB}")).toBeNull();
  });

  // 絵文字は UTF-16 では2つに数える。エンジンは1文字と数えるので、上限ちょうどの数を断らない。
  it.each([
    { kind: "プリセット", problemOf: presetNameProblem, maxLength: maxPresetNameLength },
    { kind: "ショートカットのプリセット", problemOf: shortcutPresetNameProblem, maxLength: maxShortcutPresetNameLength },
    { kind: "キーバーのプリセット", problemOf: keyBarPresetNameProblem, maxLength: maxKeyBarPresetNameLength },
    { kind: "マシン", problemOf: machineNameProblem, maxLength: maxMachineNameLength },
  ])("$kindの名前は、上限を超えると断り、絵文字も1文字と数える", ({ problemOf, maxLength }) => {
    expect(problemOf("\u{1F680}".repeat(maxLength))).toBeNull();
    expect(problemOf("\u{1F680}".repeat(maxLength + 1))).toBe("tooLong");
  });

  // 保存するときに決まった名前が付くので、名前を消した配色は断らない。
  it("空の名前は、配色だけ断らない", () => {
    expect(nameProblems.filter(({ problemOf }) => problemOf("") === null).map(({ kind }) => kind)).toEqual(["配色"]);
  });
});

describe("ssh_config の文字列検証", () => {
  for (const item of corpus.render) {
    if (item.refused) {
      it(`無効な文字列を拒否する: ${JSON.stringify(item.input)}: ${item.why}`, () => {
        expect(formatValues(item.input)).toBeNull();
      });
      continue;
    }
    it(`Go と同じ行を書く: ${JSON.stringify(item.input)}: ${item.why}`, () => {
      expect(formatValues(item.input)).toBe(item.output);
    });
  }

  for (const item of corpus.parse) {
    it(`Go と同じ値を読む: ${JSON.stringify(item.input)}: ${item.why}`, () => {
      if (item.refused) {
        expect(() => parseValues(item.input)).toThrow();
        return;
      }
      expect(parseValues(item.input)).toEqual(item.values ?? []);
    });
  }
});

describe("行の残りを値にするキーワード", () => {
  it("ProxyCommand の値は引用し直さずに書かれたとおりに見せる", () => {
    expect(formatDirectiveValues("ProxyCommand", ["sh -c 'exec nc $(cat /tmp/h) %p'"])).toBe("sh -c 'exec nc $(cat /tmp/h) %p'");
  });

  it("RemoteCommand の編集は引数に分けず、前後の空白だけを落としてひとつの値で送る", () => {
    expect(parseDirectiveValues("remotecommand", "  awk '{print $1}' /etc/passwd # it's\t")).toEqual(["awk '{print $1}' /etc/passwd # it's"]);
    expect(parseDirectiveValues("RemoteCommand", "  ")).toEqual([]);
  });

  it("閉じない引用は、行末のコメントの外にあるときだけ断る", () => {
    expect(() => parseDirectiveValues("ProxyCommand", "nc 'oops %h %p")).toThrow("unbalanced_quote");
    expect(parseDirectiveValues("ProxyCommand", "nc %h %p # it's")).toEqual(["nc %h %p # it's"]);
  });

  it("ほかのキーワードは argv_split の規則で引用する", () => {
    expect(formatDirectiveValues("SetEnv", ["GREETING=hello world"])).toBe('"GREETING=hello world"');
    expect(parseDirectiveValues("SetEnv", "'GREETING=hello world'")).toEqual(["GREETING=hello world"]);
  });
});
