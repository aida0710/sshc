import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { SearchField } from "./SearchField";

function Search({ placeholder }: { placeholder?: string }) {
  const [query, setQuery] = useState("");
  return <SearchField label="Search keys" value={query} onChange={setQuery} {...(placeholder === undefined ? {} : { placeholder })} />;
}

describe("SearchField", () => {
  it("is found by its label and takes what is typed", async () => {
    render(<Search />);
    const field = screen.getByRole("searchbox", { name: "Search keys" });

    await userEvent.type(field, "id_ed25519");

    expect(field).toHaveValue("id_ed25519");
  });

  it("shows its label in the empty field unless it is given other words", () => {
    const { unmount } = render(<Search />);
    expect(screen.getByRole("searchbox")).toHaveAttribute("placeholder", "Search keys");
    unmount();

    render(<Search placeholder="Name or path" />);
    expect(screen.getByRole("searchbox", { name: "Search keys" })).toHaveAttribute("placeholder", "Name or path");
  });

  it("keeps the phone's keyboard from changing what is typed", () => {
    render(<Search />);

    const field = screen.getByRole("searchbox");
    expect(field).toHaveAttribute("autocapitalize", "off");
    expect(field).toHaveAttribute("autocorrect", "off");
    expect(field).toHaveAttribute("spellcheck", "false");
  });
});
