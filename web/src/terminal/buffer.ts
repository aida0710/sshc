import { withoutKittyPlaceholders } from "./kittyPlaceholderText";

export type BufferLine = {
  isWrapped?: boolean;
  translateToString(trimRight?: boolean, startColumn?: number, endColumn?: number): string;
};
export type ReadableBuffer = { length: number; getLine(index: number): BufferLine | undefined };

const contextControlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

export function recentBufferText(buffer: ReadableBuffer, maxRows = 200, maxCharacters = 65_536): string {
  if (maxRows <= 0 || maxCharacters <= 0) return "";
  const start = Math.max(0, buffer.length - maxRows);
  const logicalLines: string[] = [];
  for (let row = start; row < buffer.length; row += 1) {
    const line = buffer.getLine(row);
    if (line === undefined) continue;
    const text = withoutKittyPlaceholders(line.translateToString(true)).replace(contextControlCharacters, "");
    if (line.isWrapped === true && logicalLines.length > 0) {
      logicalLines[logicalLines.length - 1] += text;
    } else {
      logicalLines.push(text);
    }
  }
  while (logicalLines.at(-1) === "") logicalLines.pop();
  const joined = logicalLines.join("\n");
  return joined.length <= maxCharacters ? joined : joined.slice(joined.length - maxCharacters);
}
