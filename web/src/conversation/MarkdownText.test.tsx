import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import MarkdownText from "./MarkdownText";

describe("MarkdownText", () => {
  it("番号の付いた一覧が途中で区切られても、続きの番号から始める", () => {
    render(<MarkdownText text={["1. 組み立てる", "", "```", "make build", "```", "", "2. 確かめる", "", "落ちたら直す。", "", "3. 公開する"].join("\n")} />);
    expect(screen.getAllByRole("list").map((list) => list.getAttribute("start"))).toEqual([null, "2", "3"]);
  });
});
