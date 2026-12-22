import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { AuthenticationRouteChanges, ConfigApi, CreateConnectionRequest } from "../api/config";
import type { EngineApis } from "../shell/engineApis";
import { useAuthenticationRouteGate } from "./useAuthenticationRouteGate";

const moved = (digest: string, after = ["ops@jump.example:22", "deploy@edge.example:22"]): AuthenticationRouteChanges => ({
  digest, connections: [{ alias: "edge", uses: ["password", "startup_snippet"], before: ["deploy@edge.example:22"], after }],
});
const refusal = (changes: AuthenticationRouteChanges) => new ApiError("authentication_routes_changed", 409, {
  code: "authentication_routes_changed", message: "refused", authenticationRoutes: changes,
});
const saved = { transactionId: "tx", written: [], preview: { operation: "config.groups", diffs: [] } };

type Write = (config: ConfigApi) => Promise<unknown>;

function WriteButton({ apis, write }: { apis: EngineApis; write: Write }) {
  const { gatedApis, routeQuestion } = useAuthenticationRouteGate(apis);
  const [outcome, setOutcome] = useState("");
  return (
    <>
      <button type="button" onClick={() => void write(gatedApis.config).then(() => setOutcome("saved"), (error: Error) => setOutcome(error.message))}>write</button>
      <output>{outcome}</output>
      {routeQuestion}
    </>
  );
}

function renderWrite(config: Partial<ConfigApi>, write: Write) {
  const apis = { config } as unknown as EngineApis;
  render(<WriteButton apis={apis} write={write} />);
}

function renderGate(deleteGroup: ConfigApi["deleteGroup"]) {
  renderWrite({ deleteGroup }, (config) => config.deleteGroup("lab", ""));
}

describe("useAuthenticationRouteGate", () => {
  it("shows where each connection goes before and after, and sends the answer with the list it was given for", async () => {
    const user = userEvent.setup();
    const deleteGroup = vi.fn<ConfigApi["deleteGroup"]>().mockRejectedValueOnce(refusal(moved("a"))).mockResolvedValue(saved);
    renderGate(deleteGroup);
    await user.click(screen.getByRole("button", { name: "write" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("edge");
    expect(dialog).toHaveTextContent("Password, Startup snippet");
    expect(dialog).toHaveTextContent("ops@jump.example:22 › deploy@edge.example:22");
    await user.click(screen.getByRole("button", { name: "Save and keep using them" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("saved"));
    expect(deleteGroup).toHaveBeenLastCalledWith("lab", "", { answer: "keep", digest: "a" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("can save without using the assignments", async () => {
    const user = userEvent.setup();
    const deleteGroup = vi.fn<ConfigApi["deleteGroup"]>().mockRejectedValueOnce(refusal(moved("a"))).mockResolvedValue(saved);
    renderGate(deleteGroup);
    await user.click(screen.getByRole("button", { name: "write" }));
    await user.click(await screen.findByRole("button", { name: "Save without using them" }));
    await waitFor(() => expect(deleteGroup).toHaveBeenLastCalledWith("lab", "", { answer: "stop", digest: "a" }));
  });

  it("writes nothing when cancelled, and tells the screen that asked", async () => {
    const user = userEvent.setup();
    const deleteGroup = vi.fn<ConfigApi["deleteGroup"]>().mockRejectedValue(refusal(moved("a")));
    renderGate(deleteGroup);
    await user.click(screen.getByRole("button", { name: "write" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("authentication_routes_changed"));
    expect(deleteGroup).toHaveBeenCalledOnce();
  });

  it("asks again when the list changed while it was being answered", async () => {
    const user = userEvent.setup();
    const deleteGroup = vi.fn<ConfigApi["deleteGroup"]>()
      .mockRejectedValueOnce(refusal(moved("a")))
      .mockRejectedValueOnce(refusal(moved("b", ["deploy@other.example:22"])))
      .mockResolvedValue(saved);
    renderGate(deleteGroup);
    await user.click(screen.getByRole("button", { name: "write" }));
    await user.click(await screen.findByRole("button", { name: "Save and keep using them" }));
    expect(await screen.findByText("deploy@other.example:22")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save and keep using them" }));
    await waitFor(() => expect(deleteGroup).toHaveBeenLastCalledWith("lab", "", { answer: "keep", digest: "b" }));
  });

  it("asks before creating a connection that others already go through", async () => {
    const user = userEvent.setup();
    const request: CreateConnectionRequest = { alias: "relay", hostName: "relay.example", authentication: { kind: "ask_on_connect" } };
    const createConnection = vi.fn<ConfigApi["createConnection"]>().mockRejectedValueOnce(refusal(moved("a")))
      .mockResolvedValue({ transactionId: "tx", identity: { path: "config", alias: "relay" }, preview: saved.preview });
    renderWrite({ createConnection }, (config) => config.createConnection(request));
    await user.click(screen.getByRole("button", { name: "write" }));
    await user.click(await screen.findByRole("button", { name: "Save and keep using them" }));
    await waitFor(() => expect(createConnection).toHaveBeenLastCalledWith({ ...request, authenticationRoutes: { answer: "keep", digest: "a" } }));
  });

  it("asks before restoring a file that moves a connection", async () => {
    const user = userEvent.setup();
    const restore = vi.fn<ConfigApi["restore"]>().mockRejectedValueOnce(refusal(moved("a"))).mockResolvedValue(saved);
    renderWrite({ restore }, (config) => config.restore("tx-1", "config"));
    await user.click(screen.getByRole("button", { name: "write" }));
    await user.click(await screen.findByRole("button", { name: "Save without using them" }));
    await waitFor(() => expect(restore).toHaveBeenLastCalledWith("tx-1", "config", { answer: "stop", digest: "a" }));
  });
});
