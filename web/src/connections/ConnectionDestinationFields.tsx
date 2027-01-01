import { useId } from "react";
import { useTranslate, type Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { FieldProblems, type FieldProblem } from "../ui/FieldProblems";
import { control } from "../ui/form";
import { Icon } from "../ui/icons";
import { asciiTextEntry } from "../ui/softKeyboard";
import type { BasicFieldState } from "./basicFields";
import { inheritsValue, resetValue, typedValue, type DraftField } from "./basicFormDraft";

type DestinationName = "hostName" | "user" | "port";

type DestinationEntry = {
  draft: DraftField;
  error: string;
  onChange: (next: DraftField) => void;
};

// 継承した値を見本の文字で出すときは、右端の「継承」「既定」の下に見本が入らないよう右を空ける。
const inputWithTail = `${control} pr-9`;

// 戻すボタンは、マウスを載せたときとフォーカスしているときだけ、値の右端に重ねて出す（タッチの画面では
// いつも出す）。いつも出すと、狭い欄で値がボタンの分だけ切れる。入力欄の高さいっぱいに置くので、
// スマホの押す場所の決まり（44px）は data-touch-compact で外す。
const resetButtonLook =
  "absolute inset-y-px right-px flex w-8 items-center justify-center rounded-r-md bg-control text-ink-faint " +
  "opacity-0 transition-opacity hover:bg-hover hover:text-ink focus-visible:opacity-100 " +
  "group-hover/field:opacity-100 group-focus-within/field:opacity-100 mobile-layout:opacity-100 [@media(any-hover:none)]:opacity-100";
// Where the reset button is always shown, the value gives way to it, or the end of a value (the last digits of a
// port) is hidden under the button.
const resetButtonRoom = "mobile-layout:pr-9 [@media(any-hover:none)]:pr-9";

const labels: Record<DestinationName, { label: MessageKey; reset: MessageKey }> = {
  hostName: { label: "conn.basicHostName", reset: "conn.basicUseInheritedHost" },
  user: { label: "conn.basicUser", reset: "conn.basicUseInheritedUser" },
  port: { label: "conn.basicPort", reset: "conn.basicUseInheritedPort" },
};

function sourceTitle(state: BasicFieldState, t: Translate): string {
  if (state.origin === "default") return t("conn.basicSSHDefault");
  const path = state.source?.path ?? state.source?.absolute ?? "";
  return t("conn.basicInheritedFrom", { path, line: state.source?.line ?? 0 });
}

// destinationProblem は、欄の問題の文。書き方が込み入っていて編集できない欄は、誤りではないので注意（琥珀）にする。
function destinationProblem(t: Translate, { name, entry, id }: { name: DestinationName; entry: DestinationEntry; id: string }): FieldProblem {
  const complex = entry.draft.state.origin === "complex";
  return {
    id,
    field: t(labels[name].label),
    text: complex ? t("conn.basicComplex", { keyword: entry.draft.state.keyword }) : entry.error,
    tone: complex ? "notice" : "danger",
  };
}

function DestinationInput({ name, entry, problem, numeric = false }: {
  name: DestinationName;
  entry: DestinationEntry;
  // problem は、この欄の問題の文。文そのものは ConnectionDestinationFields が欄の並びの下に出す。
  problem: FieldProblem;
  numeric?: boolean;
}) {
  const t = useTranslate();
  const id = useId();
  const sourceId = useId();
  const { draft: field, onChange } = entry;
  const complex = field.state.origin === "complex";
  const inherits = !complex && inheritsValue(field);
  // 書いてある値を外したときは、保存したあとに何を継承するかが、この画面には分からない。
  const placeholder = !inherits ? "" : field.inherit ? t("conn.basicInheritPlaceholder") : field.state.value;
  const tail = !inherits || field.inherit ? "" : t(field.state.origin === "default" ? "conn.basicDefaultTail" : "conn.basicInheritedTail");
  const canReset = !inherits && !complex && field.state.editable;
  const descriptions = [problem.text === "" ? "" : problem.id, tail === "" ? "" : sourceId].filter((id) => id !== "").join(" ");
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs text-ink-muted">{t(labels[name].label)}</label>
      <span className="group/field relative flex min-w-0">
        <input
          {...asciiTextEntry}
          id={id}
          // type="number" の欄は、数字でない字が混ざると値を空にして渡す。空にしたのと見分けられず、書いてある値を
          // 外してしまうので、数の欄も文字の欄にして、打ったまま確かめる。
          inputMode={numeric ? "numeric" : asciiTextEntry.inputMode}
          value={inherits ? "" : field.value}
          placeholder={placeholder}
          disabled={!field.state.editable || complex}
          aria-invalid={problem.text === "" ? undefined : true}
          data-field-tone={problem.tone === "notice" ? "notice" : undefined}
          aria-describedby={descriptions === "" ? undefined : descriptions}
          onChange={(event) => onChange(typedValue(field, event.target.value))}
          className={`${tail === "" ? control : inputWithTail} ${canReset ? resetButtonRoom : ""} font-mono`}
        />
        {tail === "" ? null : (
          <span title={sourceTitle(field.state, t)} className="absolute inset-y-0 right-2.5 flex items-center text-xs text-ink-faint">
            <span aria-hidden="true">{tail}</span>
            <span id={sourceId} className="sr-only">{sourceTitle(field.state, t)}</span>
          </span>
        )}
        {canReset ? (
          // icon-button-exempt: 入力欄の中、高さいっぱいに重ねる戻すボタン（右の角だけ丸め、載せたときだけ出す）。
          <button
            type="button"
            data-touch-compact
            aria-label={t(labels[name].reset)}
            title={t(labels[name].reset)}
            onClick={() => onChange(resetValue(field))}
            className={resetButtonLook}
          >
            <Icon name="close" className="size-3.5" />
          </button>
        ) : null}
      </span>
    </div>
  );
}

// ConnectionDestinationFields は、基本タブの「接続先」の3つの欄（ホスト名・ユーザー・ポート）である。
// 1行に並べ、狭い欄ではホスト名を1行に、ユーザーとポートを下の1行にする。継承した値と既定値は入力欄の
// 見本の文字で見せ、自分で書いた値には右端に戻すボタンを出す。欄の問題の文は、狭い欄の下で折り返さないよう、
// 3つの欄の並びの下に幅いっぱいで出す。
// The port column holds five digits beside the reset button. A phone draws the fields' text larger (16px, so that the
// browser does not zoom into a field) and always shows the button, so there the column is wider.
export function ConnectionDestinationFields({ hostName, user, port }: Record<DestinationName, DestinationEntry>) {
  const t = useTranslate();
  const problemIds = { hostName: useId(), user: useId(), port: useId() };
  const problems = {
    hostName: destinationProblem(t, { name: "hostName", entry: hostName, id: problemIds.hostName }),
    user: destinationProblem(t, { name: "user", entry: user, id: problemIds.user }),
    port: destinationProblem(t, { name: "port", entry: port, id: problemIds.port }),
  };
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_var(--port-column)] gap-x-2.5 gap-y-2 [--port-column:84px] mobile-layout:[--port-column:6.5rem] wide-editor:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_var(--port-column)]">
        <div className="col-span-2 wide-editor:col-span-1">
          <DestinationInput name="hostName" entry={hostName} problem={problems.hostName} />
        </div>
        <DestinationInput name="user" entry={user} problem={problems.user} />
        <DestinationInput name="port" entry={port} problem={problems.port} numeric />
      </div>
      {/* 編集できない理由は最初から出ているので、変わったときだけ控えめに読み上げる。 */}
      <div aria-live="polite">
        <FieldProblems className="mt-1.5" problems={[problems.hostName, problems.user, problems.port]} />
      </div>
    </div>
  );
}
