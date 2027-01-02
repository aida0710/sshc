import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { withRoute } from "../testing/withRoute";
import { SnippetsPanel as SnippetsPanelPage } from "./SnippetsPanel";
import { snippetsApi } from "./api";

const SnippetsPanel = withRoute(SnippetsPanelPage);

vi.mock("./api", () => ({
  snippetsApi: { library: vi.fn(), preview: vi.fn(), setStartup: vi.fn() },
}));

const library = {
  snippets: [
    {
      id: "tail",
      name: "Tail",
      command: "tail -n {{lines}} app.log",
      variables: [{ name: "lines", type: "integer", required: false, default: "10" }],
    },
  ],
  startup: [],
} as never;

beforeEach(() => {
  window.history.replaceState(null, "", "/snippets");
  vi.mocked(snippetsApi.library).mockReset().mockResolvedValue(library);
  vi.mocked(snippetsApi.preview).mockReset().mockResolvedValue({ snippetId: "tail", evidence: "", targets: [], actionToken: "", actionExpiresAt: "" });
  vi.mocked(snippetsApi.setStartup).mockReset().mockResolvedValue(undefined);
});

async function typeAndClearLines(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Tail/ }));
  const lines = screen.getByRole("spinbutton", { name: "lines · Value" });
  await user.type(lines, "5");
  await user.clear(lines);
}

it("previews with no value for a number typed and then cleared, so the engine uses the default", async () => {
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await typeAndClearLines(user);

  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  expect(snippetsApi.preview).toHaveBeenCalledWith("tail", ["r100"], {});
});

it("saves no value in the startup snippet for a number typed and then cleared", async () => {
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await typeAndClearLines(user);

  await user.click(screen.getByRole("button", { name: "Set startup snippet" }));

  expect(snippetsApi.setStartup).toHaveBeenCalledWith("r100", "tail", {});
});

const restart = {
  snippets: [{ id: "restart", name: "Restart", command: "systemctl restart {{unit}}", variables: [{ name: "unit", type: "string", required: true }] }],
  startup: [],
} as never;

it("値の無い変数があると、確認せずに、その変数の欄へ移って理由を出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue(restart);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Restart/ }));
  const unit = screen.getByRole("textbox", { name: "unit · Value" });
  expect(unit).toBeValid();

  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  expect(snippetsApi.preview).not.toHaveBeenCalled();
  expect(unit).toHaveFocus();
  expect(unit).toHaveAccessibleDescription("Enter a value for unit.");

  await user.type(unit, "sshd");
  expect(unit).toBeValid();
  await user.click(screen.getByRole("button", { name: "Preview execution" }));
  expect(snippetsApi.preview).toHaveBeenCalledWith("restart", ["r100"], { unit: "sshd" });
});

it("値の無い変数があると、自動実行に割り当てずに理由を出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue(restart);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Restart/ }));
  await user.click(screen.getByRole("button", { name: "Set startup snippet" }));

  expect(snippetsApi.setStartup).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "unit · Value" })).toHaveAccessibleDescription("Enter a value for unit.");
});

it("大きすぎる整数は、入力した時点で、変数の名前と範囲を欄の下に出す", async () => {
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Tail/ }));
  const lines = screen.getByRole("spinbutton", { name: "lines · Value" });
  await user.type(lines, "99999999999999999999");

  expect(lines).toHaveAccessibleDescription("Enter a whole number from -9223372036854775808 to 9223372036854775807 for lines.");
});

it("エンジンが変数の値を断ると、変数の名前と理由を出す", async () => {
  vi.mocked(snippetsApi.preview).mockRejectedValue(new ApiError("invalid_snippet", 400, {
    code: "invalid_snippet", message: "request rejected", reason: "variable_unknown", field: "inputs.lines",
  }));
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Tail/ }));
  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  expect(await screen.findByText(/The saved snippet has no variable lines\./)).toBeVisible();
});

const notInteger = new ApiError("invalid_snippet", 400, {
  code: "invalid_snippet", message: "request rejected", reason: "variable_not_integer", field: "inputs.lines",
});

it("整数の変数の型を変えて保存する前に確認すると、保存済みの型に合わない理由をボタンの下に出す", async () => {
  vi.mocked(snippetsApi.preview).mockRejectedValue(notInteger);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Tail/ }));
  await user.selectOptions(screen.getByRole("combobox", { name: "lines · Variable type" }), "string");
  await user.type(screen.getByRole("textbox", { name: "lines · Value" }), "abc");
  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  expect(snippetsApi.preview).toHaveBeenCalledWith("tail", ["r100"], { lines: "abc" });
  expect(await screen.findByText("Enter a whole number for lines.")).toBeVisible();
});

it("整数の変数の型を変えて保存する前に自動実行に割り当てると、保存済みの型に合わない理由をボタンの下に出す", async () => {
  vi.mocked(snippetsApi.setStartup).mockRejectedValue(notInteger);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Tail/ }));
  await user.selectOptions(screen.getByRole("combobox", { name: "lines · Variable type" }), "boolean");
  await user.selectOptions(screen.getByRole("combobox", { name: "lines · Value" }), "true");
  await user.click(screen.getByRole("button", { name: "Set startup snippet" }));

  expect(snippetsApi.setStartup).toHaveBeenCalledWith("r100", "tail", { lines: "true" });
  expect(await screen.findByText("Enter a whole number for lines.")).toBeVisible();
});

it("型を変えて保存する前でも、値の無い変数があると、確認せずに、その変数の欄に理由を出す", async () => {
  vi.mocked(snippetsApi.library).mockResolvedValue(restart);
  const user = userEvent.setup();
  render(<SnippetsPanel aliases={["r100"]} />);
  await user.click(await screen.findByRole("button", { name: /Restart/ }));
  await user.selectOptions(screen.getByRole("combobox", { name: "unit · Variable type" }), "integer");
  await user.click(screen.getByRole("checkbox", { name: "r100" }));
  await user.click(screen.getByRole("button", { name: "Preview execution" }));

  expect(snippetsApi.preview).not.toHaveBeenCalled();
  const unit = screen.getByRole("spinbutton", { name: "unit · Value" });
  expect(unit).toHaveFocus();
  expect(unit).toHaveAccessibleDescription("Enter a value for unit.");
});
