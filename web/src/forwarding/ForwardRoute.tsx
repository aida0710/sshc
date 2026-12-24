import { useTranslate } from "../i18n/context";
import { editorContainer } from "../ui/FieldRow";
import { forwardRoutePoints, type ForwardDraft, type ForwardRoutePoint } from "./forwardRoutePoints";

// 枠の地は、置く場所の地と見分けられる色にする。ダイアログの地は、ページで使う well と同じ色のテーマがある。
const boxLooksByPlacement = {
  page: "bg-well",
  dialog: "border border-line bg-surface-subtle",
} as const;

type Placement = keyof typeof boxLooksByPlacement;

// ForwardRoute は、入力中のポート転送の向きを、待ち受けるマシンと接続するマシンの2つの枠で示す。狭い所では縦に並べる。
export function ForwardRoute({ draft, placement }: { draft: ForwardDraft; placement: Placement }) {
  const t = useTranslate();
  const { listening, connecting } = forwardRoutePoints(t, draft);
  return (
    <div className={editorContainer}>
      <div data-forward-route="" className="flex flex-col gap-1.5 text-xs wide-editor:flex-row">
        <RouteBox heading={t("forwardRoute.listensOn", { machine: listening.machine })} point={listening} placement={placement} />
        <span aria-hidden="true" className="self-center text-ink-faint">
          <span className="wide-editor:hidden">↓</span>
          <span className="hidden wide-editor:inline">→</span>
        </span>
        <RouteBox heading={t("forwardRoute.connectsFrom", { machine: connecting.machine })} point={connecting} placement={placement} />
      </div>
    </div>
  );
}

function RouteBox({ heading, point, placement }: { heading: string; point: ForwardRoutePoint; placement: Placement }) {
  return (
    <div className={`min-w-0 flex-1 rounded-md px-2.5 py-1.5 [overflow-wrap:anywhere] ${boxLooksByPlacement[placement]}`}>
      <p className="text-2xs text-ink-faint">{heading}</p>
      <p className={`font-mono ${point.entered ? "text-ink" : "text-ink-faint"}`}>{point.address}</p>
    </div>
  );
}
