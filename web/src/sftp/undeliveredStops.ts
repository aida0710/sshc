export type StopAction = "pause" | "cancel";

type UndeliveredStop = { action: StopAction; delivered: Promise<void>; settle: () => void; fail: (reason: unknown) => void };

// UndeliveredStops は、この画面が受け持っている転送に押した一時停止とキャンセルのうち、sshcエンジンに届かなかったものを
// 覚える。覚えておかないと、つながったときに、止めた転送が動き出すか、キャンセルが一時停止になる。
export class UndeliveredStops {
  private readonly stops = new Map<string, UndeliveredStop>();

  actionOf(id: string): StopAction | undefined {
    return this.stops.get(id)?.action;
  }

  // remember は、届かなかった要求を覚え、伝え終えるまで待つ Promise を返す。同じ転送のキャンセルは、一時停止より優先する。
  remember(id: string, action: StopAction): Promise<void> {
    const known = this.stops.get(id);
    if (known !== undefined) {
      if (action === "cancel") known.action = action;
      return known.delivered;
    }
    let settle = () => {};
    let fail: UndeliveredStop["fail"] = () => {};
    const delivered = new Promise<void>((resolve, reject) => { settle = resolve; fail = reject; });
    // 画面が結果を待っていないこともある（すべてキャンセルが、ほかの転送の失敗を先に知らせたときなど）。
    delivered.catch(() => undefined);
    this.stops.set(id, { action, delivered, settle, fail });
    return delivered;
  }

  // delivered は、覚えた要求を伝え終えたか、伝える必要がなくなったときに呼ぶ。
  delivered(id: string): void {
    this.stops.get(id)?.settle();
    this.stops.delete(id);
  }

  // refused は、覚えた要求をsshcエンジンが断ったか、もう伝えられないときに呼ぶ。
  refused(id: string, reason: unknown): void {
    this.stops.get(id)?.fail(reason);
    this.stops.delete(id);
  }
}
