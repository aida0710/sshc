// ConversationBackground は、チャットの後ろに出すもの（画像と地の色）である。
export type ConversationBackground = {
  // imageURL は、後ろに出す画像。出さないときは null。
  imageURL: string | null;
  // tint は、画像に重ねる地の濃さ（0〜100）である。
  tint: number;
  // color は、地の色（#rrggbb）。画面のテーマの地の色のままなら null。画像に重ねる地もこの色になる。
  color: string | null;
};

// conversationBackgroundOf は、設定で選んだ画像と色から、チャットの後ろに出すものを決める。imageURL は読めた画像の
// URL、color は選んだ色で、どちらも無ければ空。どちらも無いときは undefined を返す。
export function conversationBackgroundOf({ imageURL, tint, color }: { imageURL: string; tint: number; color: string }): ConversationBackground | undefined {
  if (imageURL === "" && color === "") return undefined;
  return { imageURL: imageURL === "" ? null : imageURL, tint, color: color === "" ? null : color };
}
