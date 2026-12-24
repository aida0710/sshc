import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ToastProvider } from "../ui/ToastProvider";
import { TerminalNoticeToast } from "./TerminalNoticeToast";

describe("TerminalNoticeToast", () => {
  it("PCの組み方では、画面の下の知らせの並びに積む", () => {
    render(
      <ToastProvider>
        <section aria-label="Terminal"><TerminalNoticeToast notice="Copied." onExpire={() => {}} /></section>
      </ToastProvider>,
    );
    const stack = screen.getByRole("status");
    expect(stack).toHaveTextContent("Copied.");
    expect(within(screen.getByRole("region", { name: "Terminal" })).queryByText("Copied.")).toBeNull();
  });

  it("知らせの並びが無い所では、ターミナルの中に出す", () => {
    render(<section aria-label="Terminal"><TerminalNoticeToast notice="Copied." onExpire={() => {}} /></section>);
    expect(within(screen.getByRole("region", { name: "Terminal" })).getByRole("status")).toHaveTextContent("Copied.");
  });

  it("知らせが無ければ何も出さない", () => {
    render(<ToastProvider><TerminalNoticeToast notice="" onExpire={() => {}} /></ToastProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});
