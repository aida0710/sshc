import { useId, useState, type KeyboardEvent } from "react";
import { useTranslate } from "../i18n/context";
import { control, fieldErrorText } from "../ui/form";
import { Icon } from "../ui/icons";
import { Button } from "../ui/surface";
import { keyboardOwnerProps } from "../ui/useDismissibleLayer";
import { usePendingResult } from "../ui/usePendingResult";
import { groupSegmentProblem } from "./groupNameRules";

type NewGroupFieldProps = {
  groupNames: readonly string[];
  // onCreate は、グループを作れたかを返す。作れたら onCreated で、そのグループを選ばせる。
  onCreate: (name: string) => Promise<boolean>;
  onCreated: (name: string) => void;
};

// NewGroupField は、接続先を作る欄の［新しいグループ］である。押すとその場に名前の欄を開き、
// いちばん上の階層にグループを作る。ほかのダイアログを重ねずに、作りかけの接続先を残したまま作れる。
export function NewGroupField({ groupNames, onCreate, onCreated }: NewGroupFieldProps) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const creation = usePendingResult();
  const busy = creation.pending;
  const [problem, setProblem] = useState("");
  const problemId = useId();

  function close() {
    setOpen(false);
    setName("");
    setProblem("");
  }

  async function create() {
    const taken = new Set(groupNames.map((group) => group.toLowerCase()));
    const found = groupSegmentProblem(t, { parent: "", value: name, current: null, taken });
    if (found !== "") {
      setProblem(found);
      return;
    }
    const created = await creation.wait(onCreate(name)).catch(() => false);
    if (!created) {
      setProblem(t("conn.createGroupFailed"));
      return;
    }
    onCreated(name);
    close();
  }

  // この欄は接続先を作るフォームの中にあるので、Enter でフォームを送らず、グループを作る。
  // Esc は欄だけを閉じ、作りかけの接続先の画面は閉じない（欄がキーを先に受け取る keyboardOwnerProps）。
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (name !== "" && !busy) void create();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  if (!open) {
    return (
      <Button className="mt-2 inline-flex items-center gap-1.5" onClick={() => setOpen(true)}>
        <Icon name="plus" className="size-4" />
        {t("tree.newGroup")}
      </Button>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {/* 狭い欄では、名前の欄を1行に取り、ボタンを次の行へ送る。 */}
      <div {...keyboardOwnerProps} onKeyDown={keyDown} className="flex flex-wrap items-center justify-end gap-2">
        <input
          autoFocus
          aria-label={t("conn.createNewGroupName")}
          value={name}
          // oxlint-disable-next-line sshc/no-literal-ui-text -- グループの名前の入力例
          placeholder="work"
          disabled={busy}
          onChange={(event) => {
            setName(event.currentTarget.value);
            setProblem("");
          }}
          aria-invalid={problem !== ""}
          aria-describedby={problem === "" ? undefined : problemId}
          className={`${control} min-w-0 flex-[999_1_9rem]`}
        />
        <Button disabled={busy} onClick={close}>{t("groupDialog.cancel")}</Button>
        <Button busy={busy} busyLabel={t("busy.creating")} disabled={name === ""} onClick={() => void create()}>{t("groupDialog.create")}</Button>
      </div>
      {problem === "" ? null : <p id={problemId} role="alert" className={fieldErrorText}>{problem}</p>}
    </div>
  );
}
