import type { Locator } from "@playwright/test";

export type Box = { x: number; y: number; width: number; height: number };

// boxOf は、画面に出ている要素の位置と大きさである。
export async function boxOf(element: Locator): Promise<Box> {
  const box = await element.boundingBox();
  if (box === null) throw new Error("the element is not drawn");
  return box;
}
