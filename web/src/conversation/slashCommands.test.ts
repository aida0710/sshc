import { describe, expect, it } from "vitest";
import { matchingSlashCommands } from "./slashCommands";

const names = (typed: string) => matchingSlashCommands(typed).map((command) => command.name);

describe("matchingSlashCommands", () => {
  it("/ に続けて打った文字で始まるコマンドを出す", () => {
    expect(names("/c")).toEqual(["/clear", "/compact", "/context"]);
    expect(names("/mo")).toEqual(["/model"]);
  });

  it("/ で始まらない文と、引数を打ち始めたコマンドには出さない", () => {
    expect(names("clear")).toEqual([]);
    expect(names("/effort high")).toEqual([]);
    expect(names("")).toEqual([]);
  });
});
