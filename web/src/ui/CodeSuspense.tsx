import { Component, Suspense, type ReactNode } from "react";
import { CodeLoadError } from "./codeLoadError";
import { CodeLoadFailure } from "./CodeLoadFailure";

// CodeSuspense は、lazyWithPreload の部品を置く Suspense である。コードを読み込めなかったときは、その部品の場所だけに
// failed を出し、画面のほかの部分は使えるままにする。failed を渡さなければ、ページの再読み込みを勧める。勝手に
// 再読み込みしないのは、ブラウザを通しているファイルの転送と、保存していない入力が失われるためである。
export function CodeSuspense({ fallback, failed = <CodeLoadFailure />, children }: {
  fallback: ReactNode;
  failed?: ReactNode;
  children: ReactNode;
}) {
  return (
    <CodeLoadBoundary failed={failed}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </CodeLoadBoundary>
  );
}

type BoundaryProps = { failed: ReactNode; children: ReactNode };
type BoundaryState = { caught: { error: unknown } | null };

class CodeLoadBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { caught: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { caught: { error } };
  }

  render() {
    const { caught } = this.state;
    if (caught === null) return this.props.children;
    // 部品そのものの不具合は、外側の CrashBoundary に任せる。
    if (!(caught.error instanceof CodeLoadError)) throw caught.error;
    return this.props.failed;
  }
}
