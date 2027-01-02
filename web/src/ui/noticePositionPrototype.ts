// 試作だけの切り替え。スマホの操作の付いた通知を、どの案の位置と出し方で描くかを localStorage から選ぶ。1回の組み立てで
// 全部の案を同じ状態で撮るために置く。値が無ければ今の動作のまま。案が決まったら、このファイルごと消す。
//
// - current: 今のまま。いつも上のバーのすぐ下に積む。
// - bottom: 案A。ナビゲーションを開いているあいだは、画面の下（リモートセッションの欄の上）に積む。
// - navigation: 案B。ナビゲーションを開いているあいだは、ナビゲーションの中の、一覧の下に並べる。
// - merged: 案C。位置は今のままで、続けて閉じたセッションを1件の通知にまとめる。
type NoticePosition = "current" | "bottom" | "navigation" | "merged";

const storageKey = "sshc.prototype.noticePosition";

function readNoticePosition(): NoticePosition {
  const chosen = window.localStorage.getItem(storageKey);
  return chosen === "bottom" || chosen === "navigation" || chosen === "merged" ? chosen : "current";
}

export const noticePosition: NoticePosition = readNoticePosition();
