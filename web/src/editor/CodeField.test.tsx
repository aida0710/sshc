import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { CodeField } from "./CodeField";

const monacoLoading = vi.hoisted(() => ({ fail: (_error: Error) => {} }));
vi.mock("./loadMonacoEditor", () => ({
  loadMonacoCodeField: () => new Promise((_resolve, reject) => { monacoLoading.fail = reject; }),
}));

function Field() {
  const [value, setValue] = useState("");
  return <CodeField label="Host block" value={value} onChange={setValue} />;
}

it("CRLFの文を文字だけの入力欄で変えても、改行コードはCRLFのまま残る", () => {
  const onChange = vi.fn();
  render(<CodeField label="Host block" value={"Host r100\r\n\tPort 22\r\n"} onChange={onChange} />);

  fireEvent.change(screen.getByLabelText("Host block"), { target: { value: "Host r100\n\tPort 2222\n" } });

  expect(onChange).toHaveBeenLastCalledWith("Host r100\r\n\tPort 2222\r\n");
});

it("goes on taking what is typed, in the same place, when Monaco cannot be loaded", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const user = userEvent.setup();
  render(<Field />);
  await user.click(screen.getByLabelText("Host block"));
  await user.keyboard("Host r100");
  await act(async () => monacoLoading.fail(new TypeError("network changed")));
  await user.keyboard("0");

  expect(screen.getByLabelText("Host block")).toHaveValue("Host r1000");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
