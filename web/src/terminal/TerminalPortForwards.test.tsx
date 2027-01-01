import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { TerminalSession } from "../api/terminalSessions";
import { LanguageProvider } from "../i18n/context";
import { ToastProvider } from "../ui/ToastProvider";
import { TerminalPortForwards } from "./TerminalPortForwards";

const session: TerminalSession = {
  id: "session-1",
  kind: "ssh", workspaceId: "default",
  alias: "bastion",
  title: "bastion",
  startedAt: "2026-08-30T00:00:00Z",
  state: "connected",
  problem: "",
};

function listed(forwards: NonNullable<TerminalSession["forwards"]>) {
  return { sessions: [{ ...session, forwards }], maxSessions: 50 };
}

describe("TerminalPortForwards", () => {
  it("starts and saves a remote tunnel with a clearly identified SSH server port", async () => {
    const forward = { id: "pf-remote", kind: "remote", listen: "127.0.0.1:9080", to: "127.0.0.1:3000", problem: "", temporary: true };
    const api = { startTerminalForward: vi.fn().mockResolvedValue(listed([forward])), retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn().mockResolvedValue(listed([])) };
    const saveApi = {
      overview: vi.fn().mockResolvedValue({ hosts: [{ identity: { path: "connections/work.conf", alias: "bastion" } }] }),
      host: vi.fn().mockResolvedValue({ file: { contents: "Host bastion\n" } }),
      save: vi.fn().mockResolvedValue({}),
    };
    render(<LanguageProvider><TerminalPortForwards session={session} api={api} saveApi={saveApi as never} onClose={vi.fn()} /></LanguageProvider>);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "remote");
    await userEvent.type(screen.getByLabelText("SSH server port"), "9080");
    await userEvent.type(screen.getByLabelText("Destination"), "127.0.0.1:3000");
    expect(screen.getByText("Listens on bastion").nextElementSibling).toHaveTextContent("127.0.0.1:9080");
    expect(screen.getByText("The server must permit remote forwarding.")).toBeVisible();
    await userEvent.click(screen.getByRole("checkbox", { name: /Save to this connection/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(api.startTerminalForward).toHaveBeenCalledWith("session-1", { kind: "remote", listenPort: 9080, destination: "127.0.0.1:3000" });
    expect(saveApi.save).toHaveBeenCalledWith(expect.objectContaining({ fields: [{ action: "add", keyword: "RemoteForward", values: ["9080", "127.0.0.1:3000"] }] }));
    expect(screen.getByText("SSH server 127.0.0.1:9080 → engine 127.0.0.1:3000")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(api.stopTerminalForward).toHaveBeenCalledWith("session-1", "pf-remote");
  });

  it("offers every kind of forward on a run target, but only as a temporary one", async () => {
    const api = { startTerminalForward: vi.fn(), retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn() };
    render(<LanguageProvider><TerminalPortForwards session={session} api={api} isRunTargetSession onClose={vi.fn()} /></LanguageProvider>);
    const options = Array.from(screen.getByLabelText<HTMLSelectElement>("Type").options).map((option) => option.value);
    expect(options).toEqual(["local", "remote", "dynamic"]);
    expect(screen.queryByRole("checkbox", { name: /Save to this connection/ })).toBeNull();
  });

  it("explains when the SSH server denies the remote listener", async () => {
    const api = {
      startTerminalForward: vi.fn().mockRejectedValue(new ApiError("terminal_forward_bind_failed", 409, { code: "terminal_forward_bind_failed", message: "request rejected", reason: "remote_denied" })),
      retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
    };
    render(<LanguageProvider><TerminalPortForwards session={session} api={api} onClose={vi.fn()} /></LanguageProvider>);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "remote");
    await userEvent.type(screen.getByLabelText("SSH server port"), "9080");
    await userEvent.type(screen.getByLabelText("Destination"), "127.0.0.1:3000");
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The SSH server refused the listener.");
  });

  it("starts a temporary Local tunnel and can stop it without closing the terminal", async () => {
    const forward = {
      id: "pf-1", kind: "local", listen: "127.0.0.1:8080", to: "db.internal:5432",
      problem: "", temporary: true,
    };
    const api = {
      startTerminalForward: vi.fn().mockResolvedValue(listed([forward])),
      retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn().mockResolvedValue(listed([])),
    };
    render(<LanguageProvider><TerminalPortForwards session={session} api={api} onClose={vi.fn()} /></LanguageProvider>);

    await userEvent.type(screen.getByLabelText("Local port"), "8080");
    await userEvent.type(screen.getByLabelText("Destination"), "db.internal:5432");
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(api.startTerminalForward).toHaveBeenCalledWith("session-1", {
      kind: "local", listenPort: 8080, destination: "db.internal:5432",
    });
    expect(screen.getByText("127.0.0.1:8080 → db.internal:5432")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(api.stopTerminalForward).toHaveBeenCalledWith("session-1", "pf-1");
    expect(screen.getByText("No forwarding is active on this connection.")).toBeVisible();
  });

  it("surfaces the safe bind detail returned by the engine", async () => {
    const api = {
      startTerminalForward: vi.fn().mockRejectedValue(new ApiError("terminal_forward_bind_failed", 409, {
        code: "terminal_forward_bind_failed",
        message: "terminal_forward_bind_failed",
        detail: "listen tcp 127.0.0.1:8080: bind: address already in use",
      })),
      retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
    };
    render(<LanguageProvider><TerminalPortForwards session={session} api={api} onClose={vi.fn()} /></LanguageProvider>);
    await userEvent.type(screen.getByLabelText("Local port"), "8080");
    await userEvent.type(screen.getByLabelText("Destination"), "db.internal:5432");
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("address already in use");
  });

  it("says a port already in use in words instead of the engine's error", async () => {
    const api = {
      startTerminalForward: vi.fn().mockRejectedValue(new ApiError("terminal_forward_bind_failed", 409, {
        code: "terminal_forward_bind_failed",
        message: "request rejected",
        reason: "address_in_use",
        detail: "listen tcp 127.0.0.1:8080: bind: address already in use",
      })),
      retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
    };
    render(<LanguageProvider><TerminalPortForwards session={session} api={api} onClose={vi.fn()} /></LanguageProvider>);
    await userEvent.type(screen.getByLabelText("Local port"), "8080");
    await userEvent.type(screen.getByLabelText("Destination"), "db.internal:5432");
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The local port is already in use.");
    expect(screen.queryByText(/bind: address already in use/)).not.toBeInTheDocument();
  });

  it("does not blame a local port when a remote forward fails for an unnamed reason", async () => {
    const api = {
      startTerminalForward: vi.fn().mockRejectedValue(new ApiError("terminal_forward_bind_failed", 409, {
        code: "terminal_forward_bind_failed", message: "request rejected", reason: "failed", detail: "EOF",
      })),
      retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
    };
    render(<LanguageProvider><TerminalPortForwards session={session} api={api} onClose={vi.fn()} /></LanguageProvider>);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "remote");
    await userEvent.type(screen.getByLabelText("SSH server port"), "9080");
    await userEvent.type(screen.getByLabelText("Destination"), "127.0.0.1:3000");
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The forwarding could not be started: EOF");
  });

  it("says why a saved forwarding could not be opened in words", () => {
    const failed = { ...session, forwards: [{
      id: "", kind: "local", listen: "127.0.0.1:8080", to: "db.internal:5432",
      problem: "address_in_use", temporary: false,
    }] };
    render(<LanguageProvider><TerminalPortForwards session={failed} api={{ startTerminalForward: vi.fn(), retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn() }} onClose={vi.fn()} /></LanguageProvider>);
    expect(screen.getByRole("alert")).toHaveTextContent("The local port is already in use.");
    expect(screen.queryByText("address_in_use")).not.toBeInTheDocument();
  });

  it("tells how to fix a refused remote forward without blaming a local port, and says nothing about stopping it", () => {
    const failed = { ...session, forwards: [{
      id: "pf-1", kind: "remote", listen: "127.0.0.1:9080", to: "127.0.0.1:3000",
      problem: "remote_denied", temporary: false,
    }] };
    render(<LanguageProvider><TerminalPortForwards session={failed} api={{ startTerminalForward: vi.fn(), retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn() }} onClose={vi.fn()} /></LanguageProvider>);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The SSH server refused the listener. Check whether the port is already in use there, and AllowTcpForwarding and PermitListen of its sshd.",
    );
    expect(screen.queryByText(/local port/i, { selector: "p" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Stopping it here/)).not.toBeInTheDocument();
  });

  it("starts a failed saved forwarding again without reconnecting", async () => {
    const saved = { id: "pf-1", kind: "local", listen: "127.0.0.1:8080", to: "db.internal:5432", problem: "address_in_use", temporary: false };
    const api = {
      startTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
      retryTerminalForward: vi.fn().mockResolvedValue(listed([{ ...saved, problem: "" }])),
    };
    render(<LanguageProvider><TerminalPortForwards session={{ ...session, forwards: [saved] }} api={api} onClose={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(screen.queryByText(/reconnect this SSH session/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(api.retryTerminalForward).toHaveBeenCalledWith("session-1", "pf-1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start again" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeVisible();
  });

  it("says only on its row why a saved forwarding could not be started again", async () => {
    const saved = { id: "pf-1", kind: "local", listen: "127.0.0.1:80", to: "db.internal:5432", problem: "address_in_use", temporary: false };
    const api = {
      startTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
      retryTerminalForward: vi.fn().mockRejectedValue(new ApiError("terminal_forward_bind_failed", 409, {
        code: "terminal_forward_bind_failed", message: "request rejected", reason: "permission_denied",
      })),
    };
    render(<LanguageProvider><ToastProvider><TerminalPortForwards session={{ ...session, forwards: [saved] }} api={api} onClose={vi.fn()} /></ToastProvider></LanguageProvider>);
    await userEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(await screen.findByText("The forwarding could not be started.")).toBeVisible();
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual(["Opening the local port is not permitted."]);
    expect(screen.getByRole("button", { name: "Start again" })).toBeEnabled();
  });

  it("asks to reconnect for a failed SSH agent forwarding, which cannot be started again on the session", () => {
    const failed = { ...session, forwards: [{ id: "pf-1", kind: "agent", listen: "", to: "", problem: "agent_unreachable", temporary: false }] };
    render(<LanguageProvider><TerminalPortForwards session={failed} api={{ startTerminalForward: vi.fn(), retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn() }} onClose={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByRole("button", { name: "Start again" })).not.toBeInTheDocument();
    expect(screen.getByText("Fix the cause, then reconnect this SSH session to start it again.")).toBeVisible();
  });

  it("optionally writes the same forwarding to the selected connection", async () => {
    const forward = {
      id: "pf-1", kind: "dynamic", listen: "127.0.0.1:1080", to: "",
      problem: "", temporary: true,
    };
    const api = {
      startTerminalForward: vi.fn().mockResolvedValue(listed([forward])),
      retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
    };
    const saveApi = {
      overview: vi.fn().mockResolvedValue({ hosts: [{ identity: { path: "connections/work.conf", alias: "bastion" } }] }),
      host: vi.fn().mockResolvedValue({ file: { contents: "Host bastion\n" } }),
      save: vi.fn().mockResolvedValue({}),
    };
    render(<LanguageProvider><ToastProvider><TerminalPortForwards session={session} api={api} saveApi={saveApi as never} onClose={vi.fn()} /></ToastProvider></LanguageProvider>);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "dynamic");
    expect(screen.queryByLabelText("Destination")).not.toBeInTheDocument();
    expect(screen.getByText("Address chosen by the application")).toBeVisible();
    await userEvent.type(screen.getByLabelText("Local port"), "1080");
    await userEvent.click(screen.getByRole("checkbox", { name: /Save to this connection/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(saveApi.save).toHaveBeenCalledWith({
      kind: "host_fields",
      path: "connections/work.conf",
      alias: "bastion",
      base: "Host bastion\n",
      fields: [{ action: "add", keyword: "DynamicForward", values: ["1080"] }],
    });
    // 始めたことは、ダイアログに残さずトーストで知らせる。
    expect(await screen.findByText("The forwarding is active and was saved to the connection.")).toBeVisible();
  });

  it("同じポートの転送が設定にあって保存を断られると、開始したことと、重なる行を出す", async () => {
    const forward = {
      id: "pf-1", kind: "dynamic", listen: "127.0.0.1:1080", to: "",
      problem: "", temporary: true,
    };
    const api = {
      startTerminalForward: vi.fn().mockResolvedValue(listed([forward])),
      retryTerminalForward: vi.fn(), stopTerminalForward: vi.fn(),
    };
    const saveApi = {
      overview: vi.fn().mockResolvedValue({ hosts: [{ identity: { path: "connections/work.conf", alias: "bastion" } }] }),
      host: vi.fn().mockResolvedValue({ file: { contents: "Host bastion\n\tLocalForward 1080 127.0.0.1:80\n" } }),
      save: vi.fn().mockRejectedValue(new ApiError("forward_port_repeated", 422, {
        code: "forward_port_repeated", message: "request rejected", detail: "1080", directive: "LocalForward", line: 2,
      })),
    };
    render(<LanguageProvider><ToastProvider><TerminalPortForwards session={session} api={api} saveApi={saveApi as never} onClose={vi.fn()} /></ToastProvider></LanguageProvider>);
    await userEvent.selectOptions(screen.getByLabelText("Type"), "dynamic");
    await userEvent.type(screen.getByLabelText("Local port"), "1080");
    await userEvent.click(screen.getByRole("checkbox", { name: /Save to this connection/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(await screen.findByText(/The forwarding started, but it could not be saved.*line 2 of the configuration file \(LocalForward\) already listens on port 1080/)).toBeVisible();
  });
});
