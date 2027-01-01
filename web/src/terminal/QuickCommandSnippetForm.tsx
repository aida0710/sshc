import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { snippetNameProblem } from "../rules/rules";
import { ActionArea } from "../ui/ActionArea";
import { control, Field, hintText } from "../ui/form";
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
  const canBeSaved = snippetNameProblem(name.trim()) === null && command.trim() !== "";
  return (
    <div className="grid gap-2 rounded-md border border-line p-2">
      <Field label={t("terminal.quickCommandName")} error={name === "" ? "" : nameProblemMessage(t, "snippet", name.trim())}>
        <input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={control}
        />
      </Field>
      <label className="text-xs text-ink-muted">
        {t("snippets.command")}
        <textarea
          {...literalTextEntry}
          rows={3}
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          className={`mt-1 block font-mono ${control}`}
        />
      </label>
      <p className={hintText}>{t("snippets.variableHint")}</p>
      <ActionArea placement="inline">
        <Button onClick={onCancel}>
          {t("terminal.quickCommandCancel")}
        </Button>
        <Button kind="primary" busy={saving} busyLabel={t("busy.saving")} disabled={disabled || !canBeSaved} onClick={() => onSave({ name: name.trim(), command })}>
          {t("terminal.quickCommandSave")}
        </Button>
      </ActionArea>
    </div>
  );
}
