import type { SplitArea } from "../splitView/geometry";

// sessionDetailsWidth は、ターミナルの右に出す、セッションの詳細の列の幅（px）である。ほかの画面では列が無く測れない
// ので、列の幅を決める CSS の変数（shell/sessionDetails.css。rem で書いてある）から求める。
function sessionDetailsWidth(layout: HTMLElement): number {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return (Number.parseFloat(getComputedStyle(layout).getPropertyValue("--session-details-width")) || 0) * rem;
}

// terminalArea は、ターミナルの画面を出したときに、その画面が使う広さである。main は画面を出す <main>。ほかの画面を
// 開いているあいだも測れるよう、main の広さではなく、ターミナルの画面では消えるもの（PC の右の詳細と、横向きのスマホの
// 左のレール）が使っている幅を含め、ターミナルの画面で出るもの（detailsOpen のときの、セッションの詳細の列）の幅を
// 除いた広さを返す。
export function terminalArea(main: HTMLElement, { detailsOpen }: { detailsOpen: boolean }): SplitArea | null {
  const layout = main.closest<HTMLElement>(".sshc-app-layout");
  if (layout === null) return null;
  const { right, height } = layout.getBoundingClientRect();
  const railWidth = Number.parseFloat(getComputedStyle(layout).marginLeft) || 0;
  const detailsWidth = detailsOpen ? sessionDetailsWidth(layout) : 0;
  return { width: right - main.getBoundingClientRect().left + railWidth - detailsWidth, height };
}
