// ターミナルの箱（[data-terminal-host]）を囲むもののうち、箱の大きさを決めるクラス。描く部品と、セッションを開く前に
// 箱の大きさを測る所（openingHost.ts）が同じものを使い、測った大きさが描いた大きさとずれないようにする。

// 分割表示の領域の周りと、ペインの周りの余白。
export const splitViewInset = "p-1";
export const paneInset = "p-1";
// ペインの線と、PC のターミナルの見出しの高さ。
export const paneBorder = "border";
export const desktopHeaderHeight = "h-10";
// スマホのターミナルの左右の余白と線と、上のバーとの間。間を空けるのは、上のバーの下の端に出る進み具合の線
// （TerminalProgressBar）が、枠の上の辺に接して重なって見えないようにするためである。作業中かどうかで枠の高さが
// 変わらないよう、いつも空けておく。
export const phoneTerminalInset = "mx-2 mt-1.5 border";
