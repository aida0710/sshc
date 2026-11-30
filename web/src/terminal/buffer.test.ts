import { describe, expect, it } from "vitest";
import { recentBufferText, type ReadableBuffer } from "./buffer";

function bufferOf(lines: string[]): ReadableBuffer {
  return {
    length: lines.length,
    getLine: (index) => {
      const line = lines[index];
      if (line === undefined) return undefined;
      return {
        translateToString: (trimRight?: boolean, start = 0, end = line.length) => {
          const cut = line.slice(start, end);
          return trimRight === true ? cut.trimEnd() : cut;
        },
      };
    },
  };
}

describe("recentBufferText", () => {
  it("copies a bounded tail without terminal control characters", () => {
    const buffer = bufferOf(["old", "prompt\u001b[31m", "result\u0007", ""]);
    expect(recentBufferText(buffer, 3)).toBe("prompt[31m\nresult");
  });

  it("joins wrapped physical rows and clips the returned text", () => {
    const lines = ["first", "long ", "line"];
    const buffer: ReadableBuffer = {
      length: lines.length,
      getLine: (index) => {
        const line = lines[index];
        if (line === undefined) return undefined;
        return {
          isWrapped: index === 2,
          translateToString: () => line,
        };
      },
    };
    expect(recentBufferText(buffer)).toBe("first\nlong line");
    expect(recentBufferText(buffer, 200, 4)).toBe("line");
  });
});
