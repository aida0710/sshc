import { render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { CodeSuspense } from "./CodeSuspense";
import { lazyWithPreload } from "./lazyWithPreload";

class Outer extends Component<{ children: ReactNode }, { message: string }> {
  state = { message: "" };
  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }
  render() {
    return this.state.message === "" ? this.props.children : <p>outer: {this.state.message}</p>;
  }
}

const Unloadable = lazyWithPreload(() => Promise.reject<{ default: () => ReactNode }>(new TypeError("network changed")));

function Broken(): never {
  throw new TypeError("undefined is not a function");
}

describe("CodeSuspense", () => {
  it("says that the screen could not be loaded and offers to reload, leaving what is around it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Outer><p>around</p><CodeSuspense fallback={<p>loading</p>}><Unloadable /></CodeSuspense></Outer>);
    expect(await screen.findByRole("alert")).toHaveTextContent("This screen could not be loaded.");
    expect(screen.getByRole("button", { name: "Reload page" })).toBeInTheDocument();
    expect(screen.getByText("around")).toBeInTheDocument();
  });

  it("shows what the caller gives instead, when it can do without the code", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<CodeSuspense fallback={<p>loading</p>} failed={<p>plain text</p>}><Unloadable /></CodeSuspense>);
    expect(await screen.findByText("plain text")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("leaves a defect of the screen itself to the boundary around it", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Outer><CodeSuspense fallback={<p>loading</p>}><Broken /></CodeSuspense></Outer>);
    expect(screen.getByText("outer: undefined is not a function")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
