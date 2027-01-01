import { useEffect, useState, type ReactNode } from "react";
import { groupBaseName, parentGroupName } from "../rules/groupPath";
import type { GroupMetadata } from "../api/config";
import { useTranslate } from "../i18n/context";
import { formatDirectiveValues, parseDirectiveValues } from "../rules/rules";
import { ActionMenu, type ActionMenuItem } from "../ui/ActionMenu";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { Field, control, hintText, sectionHeading } from "../ui/form";
import { Icon } from "../ui/icons";
import { asciiTextEntry, literalTextEntry } from "../ui/softKeyboard";
import { Button, Card, Notice } from "../ui/surface";
import { usePendingResult } from "../ui/usePendingResult";
import { useToast } from "../ui/useToast";
import { DraftSaveBar } from "../ui/DraftSaveBar";
import { defaultFields, draftOf, groupFrom, repeatedFieldKeywords, sameDraft } from "./groupSettingsDraft";
import { IconButton } from "../ui/IconButton";
import { JumpHostField } from "./JumpHostField";

const proxyJumpKeyword = "ProxyJump";

type GroupEditorProps = {
  group: GroupMetadata;
  memberCount: number;
  actions: ActionMenuItem[];
  // folders は、見出しのすぐ下に置く、グループのフォルダの中身（GroupFolders）。
  folders?: ReactNode;
  // savedAliases は保存した接続先の名前で、踏み台の欄の選択肢にする。
  savedAliases: readonly string[];
  onSave: (next: GroupMetadata) => Promise<boolean>;
  // 保存していない変更があるかを知らせる。画面はほかへ移る前に捨ててよいかを確かめる。
  onDirtyChange: (dirty: boolean) => void;
};

// GroupEditor は、グループを選んで接続先を開いていないときに右側に出す、グループの編集欄である。
// SSH の設定はキーワードを打ち込ませず、接続先の編集と同じ名前の欄で既定値として見せる。
export function GroupEditor({ group, memberCount, actions, folders, savedAliases, onSave, onDirtyChange }: GroupEditorProps) {
  const t = useTranslate();
  const showToast = useToast();
  const [saved, setSaved] = useState(() => draftOf(group));
  // 欄にしないで「その他の設定」で編集する項目（2回以上指定されているもの）。
  const repeated = repeatedFieldKeywords(group);
  const [draft, setDraft] = useState(saved);
  // discards は、下書きを破棄した回数である。踏み台を直接打つ欄を出しているかは下書きに入らないので、踏み台の欄の
  // key にして、下書きと一緒にはじめに戻す。
  const [discards, setDiscards] = useState(0);
  const [newKeyword, setNewKeyword] = useState("");
  const [newValue, setNewValue] = useState("");
  const pendingSave = usePendingResult();
  const saving = pendingSave.pending;
  const [draftError, setDraftError] = useState("");
  const dirty = !sameDraft(draft, saved);
  const parent = parentGroupName(group.name) === "" ? "" : `${parentGroupName(group.name)}/`;
  const label = groupBaseName(group.name);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  // 編集欄が閉じたら（別のグループや接続先へ移ったら）、下書きはもう無い。
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  function addOther() {
    const keyword = newKeyword.trim();
    if (keyword === "") return;
    const field = defaultFields.find((candidate) => candidate.keyword.toLowerCase() === keyword.toLowerCase());
    if (field !== undefined && !repeated.has(field.keyword)) {
      setDraftError(t("groupEditor.useFieldAbove", { field: t(field.label) }));
      return;
    }
    let values: string[];
    try {
      values = parseDirectiveValues(keyword, newValue);
    } catch {
      setDraftError(t("groups.unbalancedQuote"));
      return;
    }
    // 値の無い行をグループの設定ファイルに書くと、OpenSSH は設定全体を読まずに止まる。
    if (values.length === 0) {
      setDraftError(t("host.needsValue", { keyword }));
      return;
    }
    setDraftError("");
    setDraft({ ...draft, other: [...draft.other, { keyword, values }] });
    setNewKeyword("");
    setNewValue("");
  }

  async function save() {
    let next: GroupMetadata;
    try {
      next = groupFrom(group, draft);
    } catch {
      setDraftError(t("groups.unbalancedQuote"));
      return;
    }
    setDraftError("");
    const ok = await pendingSave.wait(onSave(next)).catch(() => false);
    if (!ok) return;
    setSaved(draft);
    showToast(t("groupEditor.saved", { name: group.name }), { tone: "success" });
  }

  return (
    <Card as="section" aria-labelledby="group-editor-heading" className="flex shrink-0 flex-col gap-5 p-5">
      <header className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-subtle"
          style={draft.colour === "" ? undefined : { color: draft.colour }}
        >
          <Icon name="groups" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-ink-faint">{t("groupEditor.label")}</p>
          <h3 id="group-editor-heading" title={`${parent}${label}`} className="truncate text-base font-semibold tracking-tight text-ink">
            {parent === "" ? null : <span className="font-normal text-ink-faint">{parent}</span>}
            {label}
          </h3>
          <p className={`mt-0.5 ${hintText}`}>{t("groupEditor.members", { count: memberCount })}</p>
        </div>
        <ActionMenu
          label={t("tree.groupActions", { name: group.name })}
          items={actions}
          triggerSize="large"
        />
      </header>

      {folders}

      {/* 保存を待つあいだは止める。保存したあとに読み直した設定で編集欄を作り直すので、待つあいだに打ったものは消える。 */}
      <fieldset disabled={saving} className="contents">
      <div className="flex flex-col gap-3 border-t border-line pt-5">
        <h4 className={sectionHeading}>{t("groupEditor.defaults")}</h4>
        <p className={hintText}>{t("groupEditor.defaultsHint")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {defaultFields.map((field) => field.keyword === proxyJumpKeyword && !repeated.has(field.keyword) ? (
            <Field key={field.keyword} label={t(field.label)} interactiveChildren>
              <JumpHostField key={discards} label={t(field.label)} value={draft.defaults[field.keyword] ?? ""} candidates={savedAliases}
                onChange={(next) => setDraft({ ...draft, defaults: { ...draft.defaults, [field.keyword]: next } })} />
            </Field>
          ) : (
            <Field
              key={field.keyword}
              label={t(field.label)}
              {...(repeated.has(field.keyword) ? { hint: t("groupEditor.repeatedField") } : {})}
            >
              <input {...asciiTextEntry}
                value={draft.defaults[field.keyword] ?? ""}
                disabled={repeated.has(field.keyword)}
                placeholder={repeated.has(field.keyword) ? "" : t("groupEditor.example", { value: field.placeholder })}
                onChange={(event) => setDraft({ ...draft, defaults: { ...draft.defaults, [field.keyword]: event.currentTarget.value } })}
                className={control}
              />
            </Field>
          ))}
        </div>
      </div>

      <details className="border-t border-line pt-4" open={draft.other.length > 0}>
        <DisclosureSummary className={sectionHeading}>{t("groupEditor.other")}</DisclosureSummary>
        <ul className="mt-3 flex flex-col gap-1.5">
          {draft.other.map((setting, index) => (
            <li key={`${setting.keyword}-${index}`} className="flex items-center gap-2 rounded-md bg-surface-subtle px-2 py-1.5 font-mono text-xs text-ink">
              <span title={`${setting.keyword} ${formatDirectiveValues(setting.keyword, setting.values) ?? ""}`} className="min-w-0 flex-1 truncate">{`${setting.keyword} ${formatDirectiveValues(setting.keyword, setting.values) ?? ""}`}</span>
              <IconButton label={t("groupEditor.removeOther", { keyword: setting.keyword })} size="toolbar" tone="danger" ground="none"
                onClick={() => setDraft({ ...draft, other: draft.other.filter((_, position) => position !== index) })}>
                <Icon name="close" className="size-3.5" />
              </IconButton>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-40 flex-1">
            <Field label={t("groupEditor.keyword")}>
              {/* oxlint-disable-next-line sshc/no-literal-ui-text -- ssh_config のキーワードの入力例で、どの言語でも同じ */}
              <input {...asciiTextEntry} value={newKeyword} placeholder="ServerAliveInterval" onChange={(event) => setNewKeyword(event.currentTarget.value)} className={control} />
            </Field>
          </div>
          <div className="min-w-32 flex-1">
            <Field label={t("groupEditor.value")}>
              <input {...literalTextEntry} value={newValue} placeholder="30" onChange={(event) => setNewValue(event.currentTarget.value)} className={control} />
            </Field>
          </div>
          <Button disabled={newKeyword.trim() === ""} onClick={addOther}>{t("groupEditor.addOther")}</Button>
        </div>
      </details>

      <div className="flex items-center gap-3 border-t border-line pt-4">
        <label className="flex items-center gap-2 text-sm text-ink-muted">
          {t("groupEditor.colour")}
          <input
            type="color"
            value={draft.colour === "" ? "#8e8e93" /* palette-exempt: ネイティブコントロール自身の中立色 */ : draft.colour}
            onChange={(event) => setDraft({ ...draft, colour: event.currentTarget.value })}
            className="h-8 w-12 rounded-md border border-control-line bg-control mobile-layout:h-11"
          />
        </label>
      </div>
      </fieldset>

      {draftError === "" ? null : <Notice tone="danger">{draftError}</Notice>}
      {dirty ? (
        <DraftSaveBar
          saving={saving}
          onDiscard={() => {
            setDraft(saved);
            setDiscards((count) => count + 1);
          }}
          onSave={() => void save()}
        />
      ) : null}
    </Card>
  );
}
