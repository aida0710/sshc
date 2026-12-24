import { useState } from "react";
import type { SFTPLocation } from "./sftpLocation";

// usePaneNotice は、ペインが開いているフォルダでしたことの知らせである。別の接続先かフォルダへ移ると出さない。
export function usePaneNotice({ alias, path }: SFTPLocation) {
  const [notice, setNotice] = useState<(SFTPLocation & { message: string }) | null>(null);
  return {
    message: notice?.alias === alias && notice.path === path ? notice.message : "",
    // show は、今のフォルダか、渡したフォルダの知らせにする。空の文なら、前の知らせを消す。
    show: (message: string, location: SFTPLocation = { alias, path }) => setNotice(message === "" ? null : { ...location, message }),
    dismiss: () => setNotice(null),
  };
}
