import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ToastProvider } from "../ui/ToastProvider";
import { useSessionProblemToast } from "./useSessionProblemToast";

function Sessions({ problem, sidebarShown = false }: { problem: string; sidebarShown?: boolean }) {
  useSessionProblemToast(problem, { sidebarShown });
  return null;
}

const tooMany = "No more sessions can be opened. Close one first.";

describe("useSessionProblemToast", () => {
  it("says the reason when an operation on a session fails, and nothing while there is none", () => {
    const { rerender } = render(<ToastProvider><Sessions problem="" /></ToastProvider>);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    rerender(<ToastProvider><Sessions problem={tooMany} /></ToastProvider>);
    expect(screen.getByRole("status")).toHaveTextContent(tooMany);
  });

  it("says nothing more while the sidebar, which shows the reason, is in sight", () => {
    const { rerender } = render(<ToastProvider><Sessions problem="" sidebarShown /></ToastProvider>);
    rerender(<ToastProvider><Sessions problem={tooMany} sidebarShown /></ToastProvider>);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    // サイドバーを隠しても、同じ理由をあとから知らせ直さない。
    rerender(<ToastProvider><Sessions problem={tooMany} /></ToastProvider>);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
