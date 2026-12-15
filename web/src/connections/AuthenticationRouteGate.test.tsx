import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { AuthenticationRouteChanges, ConfigApi } from "../api/config";
import { useEngineApis, type EngineApis } from "../shell/engineApis";
import { AuthenticationRouteGate } from "./AuthenticationRouteGate";

const moved = (digest: string, after = ["ops@jump.example:22", "deploy@edge.example:22"]): AuthenticationRouteChanges => ({
  digest, connections: [{ alias: "edge", uses: ["password", "startup_snippet"], before: ["deploy@edge.example:22"], after }],
});
const refusal = (changes: AuthenticationRouteChanges) => new ApiError("authentication_routes_changed", 409, {
  code: "authentication_routes_changed", message: "refused", authenticationRoutes: changes,
});
const saved = { transactionId: "tx", written: [], preview: { operation: "config.groups", diffs: [] } };

function SaveButton() {
  const { config } = useEngineApis();
  const [outcome, setOutcome] = useState("");
  return (
    <>
      <button type="button" onClick={() => void config.deleteGroup("lab", "").then(() => setOutcome("saved"), (error: Error) => setOutcome(error.message))}>write</button>
      <output>{outcome}</output>
    </>
  );
}

function renderGate(deleteGroup: ConfigApi["deleteGroup"]) {
  render(<AuthenticationRouteGate apis={{ config: { deleteGroup } } as unknown as EngineApis}><SaveButton /></AuthenticationRouteGate>);
}

describe("AuthenticationRouteGate", () => {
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
});
