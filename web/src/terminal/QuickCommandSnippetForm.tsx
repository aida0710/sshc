import { useState, type FormEvent } from "react";
import { useTranslate } from "../i18n/context";
import { snippetNameProblem } from "../rules/rules";
import { ActionArea } from "../ui/ActionArea";
import { control, Field } from "../ui/form";
import { commandProblemMessage } from "../snippets/snippetDraftProblems";
import { nameProblemMessage } from "../ui/nameProblemMessage";
import { literalTextEntry } from "../ui/softKeyboard";
import { Button } from "../ui/surface";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";

// QuickCommandSnippetForm は、クイックコマンドのパネルで新しいスニペットを作る欄である。ターミナルで見つけた
// コマンドを、その場で直してから保存できるよう、コマンドは編集できる欄にする。入れるのは名前とコマンドだけで、
// 説明と変数の型は Snippets の画面で変える。保存できなかったときも、入れた名前とコマンドは残す。
export function QuickCommandSnippetForm({ initialCommand, saving, disabled, onSave, onCancel }: {
  // initialCommand は、パネルを開いたときにターミナルで選んでいた文字である。選んでいなければ空。
  initialCommand: string;
  saving: boolean;
  // disabled は、パネルのほかの操作を待っている間である。
  disabled: boolean;
  onSave: (snippet: { name: string; command: string }) => void;
  onCancel: () => void;
}) {
  const t = useTranslate();
  const [name, setName] = useState("");
  const [command, setCommand] = useState(initialCommand);
  useInputLostOnLock(name !== "" || command !== initialCommand);
  const commandProblem = commandProblemMessage(t, command);
  const canBeSaved = snippetNameProblem(name.trim()) === null && command.trim() !== "" && commandProblem === "";

  function save(event: FormEvent) {
    event.preventDefault();
    onSave({ name: name.trim(), command });
  }

  return (
    <form onSubmit={save} className="grid gap-2 rounded-md border border-line p-2">
      <Field label={t("terminal.quickCommandName")} error={name === "" ? "" : nameProblemMessage(t, "snippet", name.trim())}>
        <input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={control}
        />
      </Field>
      <Field label={t("snippets.command")} hint={t("snippets.variableHint")} error={commandProblem}>
        <textarea
          {...literalTextEntry}
          rows={3}
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          className={`font-mono ${control}`}
        />
      </Field>
      <ActionArea placement="inline">
        <Button onClick={onCancel}>
          {t("terminal.quickCommandCancel")}
        </Button>
        <Button kind="primary" type="submit" busy={saving} busyLabel={t("busy.saving")} disabled={disabled || !canBeSaved}>
          {t("terminal.quickCommandSave")}
        </Button>
      </ActionArea>
    </form>
  );
}
