import { PureComponent, type RefObject } from "react";
import type { ConversationHistory } from "./conversationHistory";

// ReadPlace は、会話のまとまり1つの要素と、会話の区画の上の端から測った、その上の端の位置である。
type ReadPlace = { block: Element; top: number };

type ReadingPlaceKeeperProps = {
  // conversation は、描いている会話である。替わったときだけ、位置を直す。
  conversation: ConversationHistory;
  // scroller は、会話の区画である。中のまとまりの要素には data-conversation-block を付けておく。
  scroller: RefObject<HTMLElement | null>;
  // followsEnd は、会話の終わりを追っているかである。追っているあいだは、終わりへ送り直すので位置を直さない。
  followsEnd: RefObject<boolean>;
};

// ReadingPlaceKeeper は、会話をさかのぼって読んでいるあいだに、読んでいる所より前の項目が増えたり減ったりしても、読んで
// いる所を動かさない。前の部分を読み足したときと、持ちきれずに始めの側を落としたときに起きる。何も描かない。
//
// 会話の高さの差では直さない。同じときに終わりの側も伸びていると、その分だけずれる。要素の位置は、DOM が書き換わる直前に
// 読む必要があり、関数の部品にはその時点で呼ばれるものが無いので、クラスの部品の getSnapshotBeforeUpdate で読む。
export class ReadingPlaceKeeper extends PureComponent<ReadingPlaceKeeperProps> {
  override getSnapshotBeforeUpdate(): ReadPlace[] | null {
    const scroller = this.props.scroller.current;
    return scroller === null || this.props.followsEnd.current ? null : placesFromReadBlock(scroller);
  }

  override componentDidUpdate(_previous: ReadingPlaceKeeperProps, _state: unknown, before: ReadPlace[] | null): void {
    const scroller = this.props.scroller.current;
    // 読んでいるまとまりが残っているとは限らない。落とされたか、続けて呼んだ道具のまとまりが前の部分とつながって、別の
    // 要素に作り直されたときは、その下で残っている最初のまとまりに合わせる。
    const kept = before?.find(({ block }) => block.isConnected);
    if (scroller === null || kept === undefined) return;
    const shift = topInScroller(scroller, kept.block) - kept.top;
    if (shift !== 0) scroller.scrollTop += shift;
  }

  override render() {
    return null;
  }
}

// placesFromReadBlock は、区画の上の端に見えているまとまりから後ろの、全部の位置を返す。
function placesFromReadBlock(scroller: HTMLElement): ReadPlace[] {
  return [...scroller.querySelectorAll("[data-conversation-block]")]
    .filter((block) => block.getBoundingClientRect().bottom > scroller.getBoundingClientRect().top)
    .map((block) => ({ block, top: topInScroller(scroller, block) }));
}

function topInScroller(scroller: HTMLElement, block: Element): number {
  return block.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
}
