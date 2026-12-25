import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { SegmentedTabs, type SegmentedTab } from "./SegmentedTabs";

function Tabs({ tabs, initial }: { tabs: readonly SegmentedTab<string>[]; initial: string }) {
  const [value, setValue] = useState(initial);
  return <SegmentedTabs label="View" value={value} tabs={tabs} onChange={setValue} tabId={(tab) => `${tab}-tab`} panelId="panel" />;
}

describe("SegmentedTabs", () => {
  it("moves between the tabs with the arrow keys", async () => {
    render(<Tabs initial="recent" tabs={[{ value: "recent", label: "Recent" }, { value: "groups", label: "Groups" }]} />);

    await userEvent.click(screen.getByRole("tab", { name: "Recent" }));
    await userEvent.keyboard("{ArrowRight}");

    expect(screen.getByRole("tab", { name: "Groups" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Groups" })).toHaveAttribute("aria-selected", "true");
  });

  it("passes over a tab that cannot be chosen", async () => {
    render(
      <Tabs
        initial="groups"
        tabs={[{ value: "recent", label: "Recent", disabled: true }, { value: "groups", label: "Groups" }, { value: "all", label: "All" }]}
      />,
    );

    expect(screen.getByRole("tab", { name: "Recent" })).toBeDisabled();
    await userEvent.click(screen.getByRole("tab", { name: "Groups" }));
    await userEvent.keyboard("{ArrowLeft}");

    expect(screen.getByRole("tab", { name: "All" })).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Groups" })).toHaveFocus();
  });
});
