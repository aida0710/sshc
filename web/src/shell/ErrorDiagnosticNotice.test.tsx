import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { showRunTargetForTests } from "../settings/settingsStore";
import { ErrorDiagnosticNotice, diagnosticReport } from "./ErrorDiagnosticNotice";

describe("ErrorDiagnosticNotice", () => {
  it("renders a copyable report without a query or request body", async () => {
    const user = userEvent.setup();
    const close = vi.fn();
    render(
      <LanguageProvider>
        <ErrorDiagnosticNotice
          version="0.13.5"
          diagnostic={{
            code: "sftp_failed",
            status: 502,
            method: "post",
            path: "/api/v1/sftp/transfers",
            detail: "the remote server closed the connection",
          }}
          onClose={close}
        />
      </LanguageProvider>,
    );

    await user.click(screen.getByText("Show diagnostic details"));
    expect(screen.getByText(/Version: 0\.13\.5/)).toHaveTextContent(
      "Operation: POST /api/v1/sftp/transfers",
    );
    await user.click(screen.getByRole("button", { name: "Dismiss error" }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("tells the user to recover the interrupted change in History instead of retrying", () => {
    render(
      <LanguageProvider>
        <ErrorDiagnosticNotice
          version="0.13.5"
          diagnostic={{ code: "workspace_pending_transaction", status: 409, method: "POST", path: "/api/v1/config/save" }}
          onClose={() => {}}
        />
      </LanguageProvider>,
    );

    expect(screen.getByText(/Complete it, roll it back, or discard its record in History/)).toBeInTheDocument();
  });

  // リモートセッションを選んでいるあいだも、クライアントのエンジンへの要求は失敗する。
  it("speaks of the machine whose engine refused the request, whichever remote session is chosen", () => {
    showRunTargetForTests("bastion");
    const busy = { code: "workspace_busy", status: 409, method: "PUT" };
    const { rerender } = render(
      <LanguageProvider initial="en">
        <ErrorDiagnosticNotice version="0.13.5" diagnostic={{ ...busy, path: "/api/v1/settings/presets/default" }} onClose={() => {}} />
      </LanguageProvider>,
    );
    expect(screen.getByText(/has kept updating settings on the client for more than 30 seconds/)).toBeInTheDocument();

    rerender(
      <LanguageProvider initial="en">
        <ErrorDiagnosticNotice version="0.13.5" diagnostic={{ ...busy, path: "/api/v1/engines/bastion/config/save" }} onClose={() => {}} />
      </LanguageProvider>,
    );
    expect(screen.getByText(/has kept updating settings on bastion for more than 30 seconds/)).toBeInTheDocument();
  });

  it("labels a failed network request without exposing an exception", () => {
    expect(diagnosticReport("", {
      code: "network_request_failed",
      status: 0,
      method: "GET",
      path: "/api/v1/sync/status",
    })).toBe([
      "Version: unknown",
      "Code: network_request_failed",
      "HTTP: network unavailable",
      "Operation: GET /api/v1/sync/status",
    ].join("\n"));
  });
});
