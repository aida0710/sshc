import type { IBufferLine, ITheme } from "@xterm/xterm";
import { cellBackground, cellForeground } from "./cellColours";

// drawEdgeRow fills element with one line of the terminal's buffer: each cell in a box of the cells' width, so the
// line keeps the columns of the rows the terminal draws (xterm.js's WebGL renderer puts every cell on whole pixels,
// which text laid out by the font alone would drift from). It keeps the colours, bold, italic, dim and underline; it is
// shown only for the moment a finger moves the rows by part of a row.
export function drawEdgeRow(element: HTMLElement, line: IBufferLine | undefined, { cols, cellWidth, theme }: {
  cols: number;
  cellWidth: number;
  theme: ITheme;
}): void {
  element.replaceChildren();
  if (line === undefined) return;
  const document = element.ownerDocument;
  const reused = line.getCell(0);
  if (reused === undefined) return;
  // Blank cells at the end of the line draw nothing.
  let end = Math.min(cols, line.length);
  while (end > 0) {
    const cell = line.getCell(end - 1, reused);
    if (cell === undefined || (cell.getChars().trim() !== "" || !cell.isBgDefault())) break;
    end -= 1;
  }
  for (let column = 0; column < end; column += 1) {
    const cell = line.getCell(column, reused);
    if (cell === undefined) break;
    const width = cell.getWidth();
    // The second half of a wide character belongs to the first.
    if (width === 0) continue;
    let colour = cellForeground(cell, theme);
    let fill = cellBackground(cell, theme);
    if (cell.isInverse() !== 0) [colour, fill] = [fill ?? theme.background, colour ?? theme.foreground];
    const box = document.createElement("span");
    box.textContent = cell.getChars() === "" ? " " : cell.getChars();
    box.style.display = "inline-block";
    box.style.width = `${cellWidth * width}px`;
    box.style.overflow = "visible";
    if (cell.isInvisible() !== 0) box.style.visibility = "hidden";
    if (colour !== undefined) box.style.color = colour;
    if (fill !== undefined) box.style.backgroundColor = fill;
    if (cell.isBold() !== 0) box.style.fontWeight = "bold";
    if (cell.isItalic() !== 0) box.style.fontStyle = "italic";
    if (cell.isDim() !== 0) box.style.opacity = "0.5";
    if (cell.isUnderline() !== 0) box.style.textDecoration = "underline";
    element.appendChild(box);
  }
}
