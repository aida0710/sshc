import { describe, expect, it } from "vitest";
import { reapplyEdit } from "./reapplyEdit";

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const deleted = lines("Host r100", "\tUser ops", "", "Host mirage", "\tUser dev", "", "Host dunlin", "\tUser qa");
const restored = lines("Host r100", "\tUser ops", "", "Host pelican", "\tUser web", "", "Host mirage", "\tUser dev", "", "Host dunlin", "\tUser qa");

describe("reapplyEdit", () => {
  it("戻ったブロックの前後の編集を、戻ったあとの中身に当て直す", () => {
    const edited = lines("Host r100", "\tUser root", "", "Host mirage", "\tUser dev", "", "Host dunlin", "\tUser qa", "\tPort 2222");

    expect(reapplyEdit({ before: deleted, edited, after: restored })).toBe(
      lines("Host r100", "\tUser root", "", "Host pelican", "\tUser web", "", "Host mirage", "\tUser dev", "", "Host dunlin", "\tUser qa", "\tPort 2222"),
    );
  });

  it("消した行と、戻った行のどちらも結果に残す", () => {
    const edited = lines("Host r100", "\tUser ops", "", "Host mirage", "\tUser dev");

    expect(reapplyEdit({ before: deleted, edited, after: restored })).toBe(
      lines("Host r100", "\tUser ops", "", "Host pelican", "\tUser web", "", "Host mirage", "\tUser dev"),
    );
  });

  it("戻った場所と同じ所を編集していれば、当て直さない", () => {
    const edited = lines("Host r100", "\tUser ops", "", "Host mirage-2", "\tUser dev", "", "Host dunlin", "\tUser qa");

    expect(reapplyEdit({ before: deleted, edited, after: restored })).toBeNull();
  });

  it("中身が変わっていなければ、編集をそのまま返す", () => {
    expect(reapplyEdit({ before: deleted, edited: lines("Host r100"), after: deleted })).toBe(lines("Host r100"));
  });
});
