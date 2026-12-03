import { createContext, useContext, useEffect, useState } from "react";
import { useTranslate } from "../i18n/context";
import type { ConversationImage } from "./conversationBlocks";

// ConversationImageLoader は、会話の項目に付いた画像を、描ける URL にして返す。画像は大きいので会話の答えには
// 入っておらず、出すときに1枚ずつ取りに行く。
export type ConversationImageLoader = (imageId: string) => Promise<string>;

// 画像を取りに行く先は、会話を出しているターミナルが決める。画像を出す部品は深い所にあるので、context で渡す。
export const ConversationImageLoaderContext = createContext<ConversationImageLoader | null>(null);

function LoadedImage({ image }: { image: ConversationImage }) {
  const t = useTranslate();
  const load = useContext(ConversationImageLoaderContext);
  const [url, setURL] = useState("");
  // enlarged は、押して大きく出しているかである。
  const [enlarged, setEnlarged] = useState(false);
  useEffect(() => {
    if (load === null) return;
    let live = true;
    void load(image.id).then((next) => { if (live) setURL(next); }).catch(() => undefined);
    return () => { live = false; };
  }, [image.id, load]);
  // 読めなかった画像の場所には、何も出さない。
  if (url === "") return null;
  return (
    <button type="button" aria-label={t(enlarged ? "conversation.imageShrink" : "conversation.imageEnlarge")} aria-pressed={enlarged} className="block max-w-full rounded-md" onClick={() => setEnlarged(!enlarged)}>
      <img src={url} alt={t("conversation.image")} className={`rounded-md border border-line object-contain ${enlarged ? "max-h-[70vh] max-w-full" : "max-h-40 max-w-full"}`} />
    </button>
  );
}

// ConversationImages は、会話の項目に付いた画像を並べる。押すと大きく出し、もう1度押すと戻る。
export function ConversationImages({ images, align = "start" }: { images: readonly ConversationImage[]; align?: "start" | "end" }) {
  if (images.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${align === "end" ? "justify-end" : ""}`}>
      {images.map((image) => <LoadedImage key={image.id} image={image} />)}
    </div>
  );
}
