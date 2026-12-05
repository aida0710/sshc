import { useRef, useState } from "react";
import { blobDataURL } from "../ui/blobDataURL";
import type { TerminalScreen } from "./terminalScreen";

// maximumAttachedImageBytes は、チャットから送る画像1枚の大きさの上限である。エンジンの受け口の上限
// （httpserver の MaxConversationImageBodyCeiling）と同じにする。
const maximumAttachedImageBytes = 20 << 20;
// imageReadLimitMs は、画像の場所を貼り付けてから、Claude Code が読んで入力欄に印を出すまで待つ上限である。
// 大きい画像でも1秒ほどで出る。
const imageReadLimitMs = 15_000;
// imageMark は、Claude Code が、読んだ画像の代わりに入力欄に出す印の始まりである（[Image #1]）。
const imageMark = "[Image #";

// AttachedImage は、入力欄に付けた、まだ送っていない画像である。
export type AttachedImage = { id: number; contents: Blob; previewURL: string };

export type AttachedImageProblem = "too-large" | "not-sent";

function imageMarkCount(text: string): number {
  return text.split(imageMark).length - 1;
}

// useAttachedImages は、チャットの入力欄に付けた画像を持ち、Claude Code に渡す。
//
// 画像は、Claude Code と同じマシン（SSH のセッションなら接続先）のファイルに書き、その場所を Claude Code の入力欄に
// 貼り付ける。Claude Code は貼り付けた場所の画像を読み、入力欄に [Image #n] の印を出す。読み終える前に文を送ると画像が付かないので（2.1.335 で
// 確認）、印が出るのを待ってから次へ進む。
export function useAttachedImages({ attach, screen, sendPaste, onProblem }: {
  // attach は、画像を Claude Code と同じマシンのファイルに書き、その場所を返す。
  attach: (image: Blob) => Promise<string>;
  screen: Pick<TerminalScreen, "redrawn" | "shownText">;
  sendPaste: (text: string) => void;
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
        const path = await attach(image.contents);
        const marksBefore = imageMarkCount(screen.shownText());
        const read = screen.redrawn(imageReadLimitMs, () => imageMarkCount(screen.shownText()) > marksBefore);
        sendPaste(path);
        if (!(await read)) throw new Error("image_not_read");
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
