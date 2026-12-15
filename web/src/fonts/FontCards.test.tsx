import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadableFont } from "../api/fonts";
import { LanguageProvider } from "../i18n/context";
import { FontCards } from "./FontCards";
import { fontLibrary } from "./fontLibrary";

const firaCode: DownloadableFont = {
  name: "fira-code", label: "Fira Code", use: "terminal", status: "absent", bytes: 262144, receivedBytes: 0, faces: [],
};

function show(download: Partial<DownloadableFont>, value = "") {
  const onChange = vi.fn();
  const font = { ...firaCode, ...download };
  render(
    <LanguageProvider>
      <FontCards value={value} use="terminal" label="Font" onChange={onChange}
        choices={[{ name: "", label: "System", stack: "monospace" }, { name: font.name, label: font.label, stack: "monospace", download: font }]} />
    </LanguageProvider>,
  );
  return { onChange, card: screen.getByRole("radio", { name: "Fira Code" }) };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(fontLibrary, "prepare").mockResolvedValue();
});

describe("フォントのカード", () => {
  it("ダウンロードしていないフォントは選べず、［ダウンロード］を押したときだけダウンロードを始める", async () => {
    const download = vi.spyOn(fontLibrary, "download").mockResolvedValue();
    const { card, onChange } = show({});
    expect(card).toBeDisabled();
    await userEvent.click(card);
    expect(onChange).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Download Fira Code (256.0 KiB)" }));
    expect(download).toHaveBeenCalledWith("fira-code");
  });

  it("ダウンロードしているあいだは、進み具合と中止を出す", async () => {
    const remove = vi.spyOn(fontLibrary, "remove").mockResolvedValue();
    show({ status: "downloading", receivedBytes: 65536 });
    expect(screen.getByRole("progressbar", { name: "Downloading Fira Code" })).toHaveAttribute("aria-valuenow", "25");
    await userEvent.click(screen.getByRole("button", { name: "Cancel downloading Fira Code" }));
    expect(remove).toHaveBeenCalledWith("fira-code");
  });

  it("ダウンロードしたフォントは選べる", async () => {
    const { card, onChange } = show({ status: "downloaded" });
    await userEvent.click(card);
    expect(onChange).toHaveBeenCalledWith("fira-code");
  });

  it("選んでいるフォントには、削除のボタンを出さない", () => {
    show({ status: "downloaded" }, "fira-code");
    expect(screen.queryByRole("button", { name: "Remove Fira Code" })).toBeNull();
  });

  it("選んだフォントがこのマシンに無いと、選んだまま、システムのフォントで表示していると伝える", () => {
    const { card } = show({}, "fira-code");
    expect(card).toBeChecked();
    expect(screen.getByText("Not on the client yet, so the system font is shown.")).toBeVisible();
  });

  it("ダウンロードに失敗すると、理由と、もう一度ダウンロードするボタンを出す", () => {
    show({ status: "failed", failure: "unreachable" });
    expect(screen.getByRole("alert")).toHaveTextContent("The download failed.");
    expect(screen.getByRole("button", { name: /Download Fira Code/u })).toBeEnabled();
  });
});
