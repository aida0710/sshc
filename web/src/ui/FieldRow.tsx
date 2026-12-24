import { useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type Ref, type RefObject } from "react";
import { describeControl } from "./describeControl";
import { FieldErrorContext, useReportedFieldErrors } from "./fieldError";
import { fieldErrorText, fieldNoticeText } from "./form";
import { ResetToDefaultButton, type FieldReset } from "./ResetToDefaultButton";

// The two columns of a form: the names, then the controls. FieldRowNote lines up with the second. The names'
// column fits twelve characters, so names such as 現在のマスターパスワード do not break mid-word. Other
// name-and-value rows (FactRows) use the same columns so the pages line up.
export const formColumns = "lg:grid-cols-[184px_minmax(0,1fr)] lg:gap-x-6";

// The connection editor sits beside the list, so it is narrower than a page and its width does not follow the
// window. Its rows take a 132px names' column once the editor itself is 24rem wide (editorContainer marks the
// element they measure), and are not ruled, so a tab of settings fits on one screen.
export const editorContainer = "@container/editor";

type Density = "page" | "editor";

// A page row's one column below lg is minmax(0, 1fr), not the implicit auto: a control that is itself an
// auto-fill grid (Appearance's themes) needs a definite width to count its columns, or it lays all of them in
// one row past the edge.
//
// 2列のとき、説明などのある行は2段にする（detailed）。名前は2段にまたがらせ、2段目を伸びる段（1fr）にする。名前が2行に
// なって欄より高くなっても、欄の段は伸びず、説明が欄のすぐ下に残る。組の gap-y は、行の gap-y と同じにする。違うと、
// 段の間が違いの半分ずれる。
// 説明の升を決めてあるので、組の升も始まりの列まで決める。決めないと、説明を避けて右の列へ置かれる。
const looks: Record<Density, { row: string; name: string; pair: string; second: string; detailed: { row: string; pair: string; name: string; details: string } }> = {
  page: {
    row: `grid grid-cols-[minmax(0,1fr)] gap-y-1.5 border-t border-line py-3.5 first:border-t-0 first:pt-0.5 ${formColumns}`,
    name: "pt-1.5 text-sm font-medium text-ink",
    pair: "grid gap-2 lg:col-span-2 lg:grid-cols-subgrid lg:gap-x-6",
    second: "lg:col-start-2",
    detailed: {
      row: "lg:grid-rows-[auto_1fr]",
      pair: "lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:grid-rows-subgrid lg:gap-y-1.5",
      name: "lg:row-span-2",
      details: "gap-1.5 lg:row-start-2",
    },
  },
  editor: {
    row: "grid gap-y-1 py-1.5 @sm/editor:grid-cols-[132px_minmax(0,1fr)] @sm/editor:gap-x-3.5",
    name: "text-ui text-ink-muted @sm/editor:pt-1.5",
    pair: "grid gap-1.5 @sm/editor:col-span-2 @sm/editor:grid-cols-subgrid @sm/editor:gap-x-3.5",
    second: "@sm/editor:col-start-2",
    detailed: {
      row: "@sm/editor:grid-rows-[auto_1fr]",
      pair: "@sm/editor:col-start-1 @sm/editor:row-span-2 @sm/editor:row-start-1 @sm/editor:grid-rows-subgrid @sm/editor:gap-y-1",
      name: "@sm/editor:row-span-2",
      details: "gap-1 @sm/editor:row-start-2",
    },
  },
};

// FieldRow is one input of a form, as in the design: its name on the left, the control and a hint on the
// right, and a line above it unless it is the first row. Narrow screens put the name above the control.
// label is a ReactNode so a row can add a quiet note under its name, such as "optional".
export function FieldRow({
  label,
  hint,
  error,
  warning,
  actions,
  interactiveChildren = false,
  density = "page",
  reset,
  rowProps,
  children,
}: {
  label: ReactNode;
  hint?: string | undefined;
  // error は、値のどこが誤りか。hint の下に赤い字で出し、入力欄は aria-invalid で枠が赤になる（index.css）。
  // 入力欄はこれを説明として読む。変わったときに控えめに読み上げる。最初から出ている誤りもあり、alert にすると
  // 画面を開いたときに読み上げが割り込むため。
  error?: string | undefined;
  // warning は、誤りではないが知っておいてほしいこと（保存していない踏み台の名前など）。琥珀の字で出し、入力欄は
  // 誤りにしない（枠は赤くしない）。
  warning?: string | undefined;
  // actions are buttons about the field (such as going back to the inherited value), under the hint and
  // outside the <label>, so a click on them does not land on the control.
  actions?: ReactNode;
  // interactiveChildren is for a control made of several parts (a field with a show button); the row then
  // does not wrap them in one <label>, which would send every click to the first part.
  interactiveChildren?: boolean;
  // density "editor" is for the connection editor's rows (see editorContainer).
  density?: Density;
  // reset は、既定に戻せる行で渡す。既定から変えてあるあいだ、名前の右に戻すボタン（ResetToDefaultButton）を出す。
  reset?: FieldReset | undefined;
  // rowProps は、行そのものに付ける属性（設定の項目の印など。settings/SettingRow.tsx）。
  rowProps?: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> | undefined };
  children: ReactNode;
}) {
  const look = looks[density];
  const hintId = useId();
  const errorId = useId();
  const warningId = useId();
  // reported は、行の中の部品が伝えた誤り（useFieldError）。
  const { reported, reportError } = useReportedFieldErrors();
  const { controlKey, onReset, resetSlot } = useResetFocus(reset);
  // 1列のときは、名前の行の右の端に戻すボタンを重ねるので、名前をその手前で折り返す。2列（lg）のときは、ボタンを名前の
  // 列と欄の列の間の空き（gap-x-6、24px）に置き、名前の列の幅（12文字）を削らない。
  const hasDetails = hint !== undefined || error !== undefined || warning !== undefined || actions !== undefined || reported.size > 0;
  const name = <span className={`${look.name} ${hasDetails ? look.detailed.name : ""} ${reset === undefined ? "" : "pr-7 lg:pr-0"}`}>{label}</span>;
  const control = (
    // 戻したら、欄を作り直す。打った文字を自分で持つ欄（IntegerSetting など）が、戻した値を出すようにするため。
    <span key={controlKey} className="flex min-w-0 flex-col">
      {describeControl(children, {
        descriptionIds: [hint === undefined ? undefined : hintId, error === undefined ? undefined : errorId, warning === undefined ? undefined : warningId],
        invalid: error !== undefined,
      })}
    </span>
  );
  // The name and the control share a subgrid, so the <label> holds just them and the hint below stays out
  // of the control's accessible name (it is its description instead).
  // 戻すボタンは名前と同じ升（1行目の1列目）の右の端に重ねる。名前と欄の組を <label> の外に置かないと、ボタンの名前が
  // 欄の名前に混ざる。組も升を明示しないと、先に置いたボタンを避けて2行目へずれる。組の幅を決める col-span（lg: など）は
  // 始まりの列を消してしまうので、ここは important で全部の列に広げる。
  const pairPlace = `${look.pair} ${hasDetails ? look.detailed.pair : ""} ${reset === undefined ? "" : "row-start-1! col-span-full!"}`;
  return (
    <div data-field-row {...rowProps} className={`${look.row} ${hasDetails ? look.detailed.row : ""} ${reset === undefined ? "" : "group/row"} ${rowProps?.className ?? ""}`}>
      <FieldErrorContext.Provider value={reportError}>
        {interactiveChildren ? <div className={pairPlace}>{name}{control}</div> : <label className={pairPlace}>{name}{control}</label>}
      </FieldErrorContext.Provider>
      {reset === undefined ? null : (
        <div ref={resetSlot} className="row-start-1 col-start-1 mt-1 self-start justify-self-end lg:-mr-6">
          <ResetToDefaultButton name={typeof label === "string" ? label : null} reset={{ ...reset, onReset }} />
        </div>
      )}
      {hasDetails ? (
        <div className={`flex min-w-0 flex-col ${look.second} ${look.detailed.details}`}>
          {hint === undefined ? null : <span id={hintId} className="text-xs leading-[18px] text-ink-faint">{hint}</span>}
          {error === undefined ? null : <span id={errorId} aria-live="polite" className={fieldErrorText}>{error}</span>}
          {[...reported].map(([id, text]) => (
            <span key={id} id={id} aria-live="polite" className={fieldErrorText}>{text}</span>
          ))}
          {warning === undefined ? null : <span id={warningId} aria-live="polite" className={fieldNoticeText}>{warning}</span>}
          {actions === undefined ? null : <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      ) : null}
    </div>
  );
}

// useResetFocus は、戻したあと、行の欄へフォーカスを移す。戻すと値が既定になってボタンが消えるので、そのままでは
// フォーカスがページの先頭へ飛ぶ。欄は作り直す（controlKey）ので、作り直したあとの欄を選ぶ。
function useResetFocus(reset: FieldReset | undefined): { controlKey: number; onReset: () => void; resetSlot: RefObject<HTMLDivElement | null> } {
  const [controlKey, setControlKey] = useState(0);
  const resetSlot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (controlKey === 0) return;
    resetSlot.current?.closest("[data-field-row]")?.querySelector<HTMLElement>(resetFocusTarget)?.focus();
  }, [controlKey]);
  return {
    controlKey,
    resetSlot,
    onReset: () => {
      reset?.onReset();
      setControlKey((count) => count + 1);
    },
  };
}

// resetFocusTarget は、戻したあとにフォーカスを移す、行の中の最初の操作できる欄。
const resetFocusTarget = "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not([data-reset-default])";

// FieldRowNote is something under a row that belongs with the controls, such as a notice about the value
// or a box that asks for the vault's password; it lines up with the controls' column.
export function FieldRowNote({ density = "page", children }: { density?: Density; children: ReactNode }) {
  const look = looks[density];
  const columns = density === "page" ? `pb-3.5 ${formColumns}` : "pb-1.5 @sm/editor:grid-cols-[132px_minmax(0,1fr)] @sm/editor:gap-x-3.5";
  return (
    <div className={`grid ${columns}`}>
      <div className={`flex min-w-0 flex-col gap-2 ${look.second}`}>{children}</div>
    </div>
  );
}
