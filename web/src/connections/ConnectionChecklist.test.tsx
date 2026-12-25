import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { ConnectionChecklist } from "./ConnectionChecklist";

describe("ConnectionChecklist", () => {
  it("opens the phone's keyboard on Latin letters, since connection names are ASCII", () => {
    render(
      <LanguageProvider initial="en">
        <ConnectionChecklist
          aliases={["pelican", "dunlin"]}
          selected={[]}
          query=""
          searchLabel="Search connections"
          searchPlaceholder="Name"
          emptyHint="No connections"
          disabled={false}
          onSelectedChange={() => {}}
          onQueryChange={() => {}}
        />
      </LanguageProvider>,
    );

    expect(screen.getByRole("searchbox", { name: "Search connections" })).toHaveAttribute("inputmode", "email");
  });
});
