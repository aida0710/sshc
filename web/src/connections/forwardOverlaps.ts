import { repeatedForwardPorts } from "../forwarding/repeatedForwardPorts";
import type { ForwardOrigin, InheritedForward } from "./inheritedForwards";

type ConnectionForward = {
  keyword: string;
  values: readonly string[];
  // pending は、まだ保存していない転送かである。
  pending: boolean;
  // origin は、継承した転送の継承元。接続先のブロックの転送では null。
  origin: ForwardOrigin | null;
};

// ForwardOverlap は、接続先のブロックの転送と同じポートで待ち受ける転送の組である。
export type ForwardOverlap = {
  port: string;
  onServer: boolean;
  forwards: ConnectionForward[];
  // blocksSave は、保存を止めるかである。保存前の転送が、同じブロックのほかの転送と重なるときだけ止める（sshcエンジンも
  // 断る）。前から重なっている転送と、継承した転送との重なりは、知らせるだけにして、ほかの変更の保存を止めない。
  blocksSave: boolean;
};

type WrittenForward = Pick<ConnectionForward, "keyword" | "values">;

// forwardOverlaps は、接続先のブロックの転送を、同じブロックの転送と、継承した転送の両方と比べる。継承した転送どうしの
// 重なりは、この接続先の画面では直せないので返さない。
export function forwardOverlaps({ saved, pending, inherited }: {
  saved: readonly WrittenForward[];
  pending: readonly WrittenForward[];
  inherited: readonly InheritedForward[];
}): ForwardOverlap[] {
  const forwards: ConnectionForward[] = [
    ...saved.map(({ keyword, values }) => ({ keyword, values, pending: false, origin: null })),
    ...pending.map(({ keyword, values }) => ({ keyword, values, pending: true, origin: null })),
    ...inherited.map(({ keyword, values, origin }) => ({ keyword, values, pending: false, origin })),
  ];
  return repeatedForwardPorts(forwards).flatMap((repeated) => {
    const own = repeated.forwards.filter((forward) => forward.origin === null);
    return own.length === 0 ? [] : [{ ...repeated, blocksSave: own.length > 1 && own.some((forward) => forward.pending) }];
  });
}
