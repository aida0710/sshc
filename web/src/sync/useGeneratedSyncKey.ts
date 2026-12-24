import { useCallback, useState } from "react";

// GeneratedKeyPlace は、作ったキーを出す所。設定を保存して作ったときは設定の欄がたたまれるのでページの上（page）、
// キーの欄で作ったときは、押したボタンのすぐ下（keySection）に出す。
type GeneratedKeyPlace = "page" | "keySection";

type GeneratedKey = { value: string; place: GeneratedKeyPlace; copied: boolean };

// useGeneratedSyncKey は、sshc が作った同期の暗号化キーを、画面を離れるまでだけ持つ。もう一度表示する方法は無いので、
// コピーしたか（copied）を覚え、コピーしないまま離れる前に確かめられるようにする。ブラウザには保存しない。
export function useGeneratedSyncKey() {
  const [generated, setGenerated] = useState<GeneratedKey | null>(null);
  // reveal は、作ったキーを出す。空なら（自分で決めたキーを保存したとき）、前に出したキーを消す。
  const reveal = useCallback((value: string, place: GeneratedKeyPlace) => {
    setGenerated(value === "" ? null : { value, place, copied: false });
  }, []);
  // keepUncopied は、キーを作らずに設定を保存し直したときに、まだコピーしていないキーだけを残す。設定の欄はたたまれるので、
  // ページの上へ移す。
  const keepUncopied = useCallback(() => {
    setGenerated((current) => current === null || current.copied ? null : { ...current, place: "page" });
  }, []);
  // settle は、value をコピーしたか、コピーせずに離れると決めたので、もう確かめなくてよいことを覚える。コピーを待つ
  // あいだに作り直したキーは、まだコピーしていない。
  const settle = useCallback((value: string) => {
    setGenerated((current) => current?.value === value ? { ...current, copied: true } : current);
  }, []);
  return { generated, awaitingCopy: generated !== null && !generated.copied, reveal, keepUncopied, settle };
}
