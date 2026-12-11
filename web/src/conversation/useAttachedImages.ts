import { useRef, useState } from "react";
import { blobDataURL } from "../ui/blobDataURL";
import { handImageToClaudeCode, maximumAttachedImageBytes, type ClaudeCodeInput } from "./claudeCodeImageHandOver";

// AttachedImage は、入力欄に付けた、まだ送っていない画像である。
export type AttachedImage = { id: number; contents: Blob; previewURL: string };

export type AttachedImageProblem = "too-large" | "not-sent";

// useAttachedImages は、チャットの入力欄に付けた画像を持ち、送るときに Claude Code に渡す。
export function useAttachedImages({ attach, screen, sendPaste, onProblem }: ClaudeCodeInput & {
  onProblem: (problem: AttachedImageProblem) => void;
}) {
  const [images, setImages] = useState<AttachedImage[]>([]);
  // handingOver は、画像を Claude Code に渡している最中かである。
  const [handingOver, setHandingOver] = useState(false);
  const nextId = useRef(0);

  function add(files: readonly Blob[]) {
    for (const contents of files) {
      if (contents.size > maximumAttachedImageBytes) {
        onProblem("too-large");
        continue;
      }
      nextId.current += 1;
      const id = nextId.current;
      void blobDataURL(contents).then((previewURL) => setImages((held) => [...held, { id, contents, previewURL }]));
    }
  }

  function remove(id: number) {
    setImages((held) => held.filter((image) => image.id !== id));
  }

  // handOver は、付けた画像を順に Claude Code の入力欄へ渡し、全部渡せたかを返す。渡せた画像は、付けたものから
  // 外す。途中で止まっても、やり直したときに同じ画像を2度渡さない。
  async function handOver(): Promise<boolean> {
    setHandingOver(true);
    try {
      for (const image of images) {
        if ((await handImageToClaudeCode(image.contents, { attach, screen, sendPaste })) !== "read") throw new Error("image_not_read");
        remove(image.id);
      }
      return true;
    } catch {
      onProblem("not-sent");
      return false;
    } finally {
      setHandingOver(false);
    }
  }

  return { images, handingOver, add, remove, handOver };
}
