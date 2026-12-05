import { describe, expect, it } from "vitest";
import { closeFileMention } from "./claudeCodeFileMention";

describe("closeFileMention", () => {
  it("最後の語が @ファイル の文には、空白を足す", () => {
    expect(closeFileMention("まとめて @README.md")).toBe("まとめて @README.md ");
    expect(closeFileMention("@web/src/app.ts")).toBe("@web/src/app.ts ");
    expect(closeFileMention("直して\n@internal/claudecode/branch.go")).toBe("直して\n@internal/claudecode/branch.go ");
  });

  it("@ファイル が最後の語でない文と、語の途中の @ は、そのまま送る", () => {
    expect(closeFileMention("@README.md をまとめて")).toBe("@README.md をまとめて");
    expect(closeFileMention("ssh dunlin@pelican")).toBe("ssh dunlin@pelican");
    expect(closeFileMention("まとめて @README.md ")).toBe("まとめて @README.md ");
    expect(closeFileMention("最後は @")).toBe("最後は @");
    expect(closeFileMention("")).toBe("");
  });
});
