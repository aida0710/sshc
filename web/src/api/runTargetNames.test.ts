import { beforeEach, describe, expect, it } from "vitest";
import { currentEnginePath, resetRunTargetNamesForTests, runTargetName, runTargetNames, runTargetOfKeptName, runTargetOfName, runTargetsOf } from "./runTargetNames";

beforeEach(resetRunTargetNamesForTests);

describe("接続名が変わると", () => {
  it("同じ run target のまま、今の接続名と、送る要求のパスだけが新しくなる", () => {
    expect(runTargetsOf([{ alias: "r100" }, { alias: "dunlin" }])).toEqual(["r100", "dunlin"]);

    expect(runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }, { alias: "dunlin" }])).toEqual(["r100", "dunlin"]);

    expect(runTargetName("r100")).toBe("mirage");
    expect(currentEnginePath("/api/v1/engines/r100/terminal/sessions?limit=1")).toBe("/api/v1/engines/mirage/terminal/sessions?limit=1");
    expect(currentEnginePath("/engines/r100/terminal/stream")).toBe("/engines/mirage/terminal/stream");
    expect(currentEnginePath("/api/v1/engines/r100")).toBe("/api/v1/engines/mirage");
    expect(currentEnginePath("/api/v1/engines")).toBe("/api/v1/engines");
    expect(currentEnginePath("/api/v1/terminal/sessions")).toBe("/api/v1/terminal/sessions");
  });

  it("前の接続名からも今の接続名からも、同じ run target を引ける", () => {
    runTargetsOf([{ alias: "r100" }]);
    runTargetsOf([{ alias: "pelican", formerAliases: ["r100", "mirage"] }]);

    expect(["r100", "mirage", "pelican"].map(runTargetOfName)).toEqual(["r100", "r100", "r100"]);
    expect(runTargetNames("r100")).toEqual(["pelican", "r100", "mirage"]);
  });

  it("変わる前の名前を保存していたページは、一覧を読むと、その接続先を出す", () => {
    expect(runTargetOfKeptName("r100")).toBe("r100");

    expect(runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }])).toEqual(["r100"]);
    expect(runTargetName("r100")).toBe("mirage");
  });

  it("設定から消した接続先の行が新しい名前で残っていても、名前を変えた接続先の run target を使う", () => {
    runTargetsOf([{ alias: "mirage" }, { alias: "r100" }]);

    expect(runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }])).toEqual(["r100"]);
  });
});

describe("前の接続名を別の接続先が使い始めると", () => {
  it("run target は分かれ、前からの画面の要求は、名前を変えた接続先へ届く", () => {
    runTargetsOf([{ alias: "r100" }]);
    runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }]);

    const [renamed, added] = runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }, { alias: "r100" }]);

    expect(renamed).toBe("r100");
    expect(added).not.toBe("r100");
    expect(runTargetName(added!)).toBe("r100");
    expect(currentEnginePath("/api/v1/engines/r100/status")).toBe("/api/v1/engines/mirage/status");
    expect(currentEnginePath(`/api/v1/engines/${encodeURIComponent(added!)}/status`)).toBe("/api/v1/engines/r100/status");
    expect(runTargetOfName("r100")).toBe(added);
  });

  it("2つの変更をまとめて知ったページも、前から出していたほうを、名前を変えた接続先とする", () => {
    runTargetsOf([{ alias: "r100" }]);

    const [renamed, added] = runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }, { alias: "r100" }]);

    expect(renamed).toBe("r100");
    expect(runTargetName(added!)).toBe("r100");
  });

  it("その名前を保存していたページは、今その名前を使う接続先を出す", () => {
    runTargetOfKeptName("r100");

    expect(runTargetsOf([{ alias: "mirage", formerAliases: ["r100"] }, { alias: "r100" }])).toEqual(["mirage", "r100"]);
  });
});
