import { render, screen } from "@testing-library/react";
import type { IMarker } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import type { CommandBlock } from "./commandBlocks";
import { TerminalCommandCard } from "./TerminalCommandCard";

const marker = { line: 0 } as IMarker;

function finished(directory: string): CommandBlock {
  return { start: marker, output: marker, end: marker, unterminatedLine: null, command: "make test", directory, status: "succeeded", exitCode: 0, startedAt: null, finishedAt: null };
}

function renderCard(block: CommandBlock, home: string | undefined) {
  return render(
    <LanguageProvider>
      <TerminalCommandCard block={block} home={home} mark={new DOMRect(10, 10, 8, 16)}
        onCopy={vi.fn()} onSave={vi.fn()} onClose={vi.fn()} onPointerEnter={vi.fn()} onPointerLeave={vi.fn()} />
    </LanguageProvider>,
  );
}

describe("コマンドのカードの作業フォルダ", () => {
  it("セッションの名前と行のカードと同じく、ホームの下を ~ で始める", () => {
    renderCard(finished("/config/src/api"), "/config");
    expect(screen.getByText("~/src/api")).toBeTruthy();
  });

  it("Windows のローカルシェルのフォルダ（OSC 7 と OSC 9;9 の形）も縮める", () => {
    renderCard(finished("/C:/Users/r100/src/api"), "C:/Users/r100");
    expect(screen.getByText("~/src/api")).toBeTruthy();
  });

  it("ホームが分からないセッションでは、そのまま出す", () => {
    renderCard(finished("/config/src/api"), undefined);
    expect(screen.getByText("/config/src/api")).toBeTruthy();
  });
});
