import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { FieldEdit, FormField, HostDetail } from "../api/config";
import { useTranslate, type Translate } from "../i18n/context";
import { forwardDirective, forwardLabelKeys, forwardKindForKeyword, validForwardDestination, validForwardPort, type PortForwardKind } from "../forwarding/portForwarding";
import type { AdvancedArea } from "../routing/connectionRoute";
import { control, fieldErrorText, fieldNoticeText, hintText } from "../ui/form";
import { Icon } from "../ui/icons";
import { Button, Notice } from "../ui/surface";
import { formatDirectiveValues, parseDirectiveValues } from "../rules/rules";
import { ForwardRoute } from "../forwarding/ForwardRoute";
import { repeatedForwardPorts } from "../forwarding/repeatedForwardPorts";
import { fieldsIn, forwardEnds, isForwardAddition } from "./advancedFields";
import { draftResetKey } from "./draftResetKey";
import { DraftSaveBar } from "../ui/DraftSaveBar";
import { EditorSection } from "./EditorSection";
import { HostBlockText } from "./HostBlockText";
import { useDraftSave } from "./useDraftSave";
import { useReportDirty } from "./useReportDirty";
import { useRestartOnChange } from "./useRestartOnChange";
import { useDraftHeldOnLock, useHeldDraft } from "../routing/useDraftAcrossLock";
import { asciiTextEntry, literalTextEntry } from "../ui/softKeyboard";
import { IconButton } from "../ui/IconButton";

type AdvancedSettingsProps = {
  detail: HostDetail;
  area: AdvancedArea;
  onAreaChange: (area: AdvancedArea) => void;
  // onFieldEdits と onBlockRaw は、下書きを保存する。保存できなかったときは reject する。
  onFieldEdits: (edits: FieldEdit[]) => Promise<void>;
  onBlockRaw: (raw: string) => Promise<void>;
  disabled: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onDiscardReady?: ((discard: (() => void) | null) => void) | undefined;
};

// AdvancedDraft は、保存していないディレクティブの変更と、Host ブロックの文である。
type AdvancedDraft = {
  drafts: Record<string, string>;
  removed: number[];
  additions: FieldEdit[];
  blockRaw: string;
};

function fieldKey(field: FormField): string {
  return `${field.line}-${field.keyword}`;
}


// 1行の追加欄と表の行の、小さな文字の入力欄。
const compactControl = `${control} h-[30px] py-0!`;

// ポート転送の追加欄（種類、待ち受け、転送先、［追加］）の並べ方。編集画面が狭いあいだは、1つずつ縦に積む。広ければ
// 1行に並べるが、転送先に「127.0.0.1:5432」が収まる幅に少し足りないあいだは2行にする。1行のとき、種類の列は一番長い
// 種類の名前に合わせ、表示言語やフォントが変わっても切れないようにする。
const forwardColumns = [
  "wide-editor:grid-cols-[minmax(0,1fr)_4.25rem]",
  "wide-editor:@min-[26.5rem]/editor:grid-cols-[max-content_4.25rem_minmax(0,1fr)_auto]",
].join(" ");

// AdvancedSettings は、接続エディタの「転送・その他」のタブである。ポート転送とその他の設定の
// 2つの節に、Host ブロックのディレクティブを並べる。area が Raw のときは、ブロックの文を直接編集する。
// ディレクティブの下書きと文の下書きは、同時には持たない（片方を変えている間はもう片方を止める）。
export function AdvancedSettings({
  detail,
  area,
  onAreaChange,
  onFieldEdits,
  onBlockRaw,
  disabled,
  onDirtyChange,
  onDiscardReady,
}: AdvancedSettingsProps) {
  const t = useTranslate();
  // resetKey は、どの接続の、ファイルのどの版をもとにした下書きかである。変わったら下書きをやり直し、同じ版を読み直した
  // だけなら残す。行の番号で変更を持つので、別の版には当てられない。
  const resetKey = draftResetKey(detail.form.entry.identity, detail.file.contents);
  const draftName = `connection-advanced:${resetKey}`;
  const held = useHeldDraft<AdvancedDraft>(draftName);
  const [drafts, setDrafts] = useState<Record<string, string>>(held?.drafts ?? {});
  const [removed, setRemoved] = useState<number[]>(held?.removed ?? []);
  const [additions, setAdditions] = useState<FieldEdit[]>(held?.additions ?? []);
  const [newKeyword, setNewKeyword] = useState("");
  const [newValue, setNewValue] = useState("");
  const [newForwardKind, setNewForwardKind] = useState<PortForwardKind>("local");
  const [newListenPort, setNewListenPort] = useState("");
  const [newDestination, setNewDestination] = useState("");
  const [blockRaw, setBlockRaw] = useState(held?.blockRaw ?? detail.form.raw);
  const [localError, setLocalError] = useState("");

  const discard = useCallback(() => {
    setDrafts({});
    setRemoved([]);
    setAdditions([]);
    setNewKeyword("");
    setNewValue("");
    setNewForwardKind("local");
    setNewListenPort("");
    setNewDestination("");
    setBlockRaw(detail.form.raw);
    setLocalError("");
  }, [detail.form.raw]);

  const restarting = useRestartOnChange(resetKey, discard);

  const forwardFields = fieldsIn(detail.form.fields, "forwards");
  const otherFields = fieldsIn(detail.form.fields, "other");
  // draft は、保存する下書き（ディレクティブの変更と文）をまとめたものである。どれかを変えたときだけ
  // 別の参照になるので、useDraftSave が保存した下書きかを見分けられる。
  const draft = useMemo<AdvancedDraft>(() => ({ drafts, removed, additions, blockRaw }), [drafts, removed, additions, blockRaw]);
  const { saving, written, save } = useDraftSave({ draft, saved: detail });
  const fieldDirty = !written && (removed.length > 0 || additions.length > 0 || Object.entries(drafts).some(([key, value]) => {
    const field = detail.form.fields.find((candidate) => fieldKey(candidate) === key);
    return field !== undefined && value !== formatDirectiveValues(field.keyword, field.values);
  }));
  const rawDirty = !written && blockRaw !== detail.form.raw;
  const dirty = fieldDirty || rawDirty;
  const fieldsDisabled = disabled || saving || rawDirty;

  useReportDirty(dirty, onDirtyChange);
  useDraftHeldOnLock(draftName, dirty ? draft : null);

  useEffect(() => {
    onDiscardReady?.(discard);
    return () => onDiscardReady?.(null);
  }, [discard, onDiscardReady]);

  function draftFor(field: FormField): string {
    return drafts[fieldKey(field)] ?? formatDirectiveValues(field.keyword, field.values) ?? "";
  }

  function toggleRemoved(field: FormField) {
    setRemoved(removed.includes(field.line) ? removed.filter((line) => line !== field.line) : [...removed, field.line]);
  }

  function submitFieldEdits() {
    const edits: FieldEdit[] = [];
    try {
      for (const field of detail.form.fields) {
        if (removed.includes(field.line)) {
          edits.push({ action: "remove", line: field.line });
          continue;
        }
        const fieldDraft = drafts[fieldKey(field)];
        if (fieldDraft === undefined || fieldDraft === formatDirectiveValues(field.keyword, field.values)) continue;
        const values = parseDirectiveValues(field.keyword, fieldDraft);
        // 値を空にした保存は、継承した値に戻す操作である。値の無い行を残すと、OpenSSH は設定全体を読まずに止まる。
        edits.push(values.length === 0 ? { action: "remove", line: field.line } : { action: "set", line: field.line, values });
      }
      edits.push(...additions);
    } catch {
      setLocalError(t("host.unbalancedQuote"));
      return;
    }
    if (edits.length === 0) return;
    setLocalError("");
    void save(() => onFieldEdits(edits));
  }

  function addDirective() {
    const keyword = newKeyword.trim();
    if (keyword === "") {
      setLocalError(t("host.needsKeyword"));
      return;
    }
    let values: string[];
    try {
      values = parseDirectiveValues(keyword, newValue);
    } catch {
      setLocalError(t("host.unbalancedQuote"));
      return;
    }
    if (values.length === 0) {
      setLocalError(t("host.needsValue", { keyword }));
      return;
    }
    setAdditions([...additions, { action: "add", keyword, values }]);
    setNewKeyword("");
    setNewValue("");
    setLocalError("");
  }

  function addForward() {
    if (!validForwardPort(newListenPort)) {
      setLocalError(t("conn.forwardInvalidPort"));
      return;
    }
    if (newForwardKind !== "dynamic" && !validForwardDestination(newDestination)) {
      setLocalError(t("conn.forwardInvalidDestination"));
      return;
    }
    setAdditions([...additions, { action: "add", ...forwardDirective(newForwardKind, newListenPort, newDestination) }]);
    setNewListenPort("");
    setNewDestination("");
    setLocalError("");
  }

  if (area === "Raw") {
    return (
      <HostBlockText
        raw={blockRaw}
        dirty={rawDirty}
        onChange={setBlockRaw}
        onBack={() => onAreaChange("Settings")}
        blockedByFields={fieldDirty}
        disabled={disabled || saving || fieldDirty}
        saving={saving}
        onDiscard={discard}
        onSave={() => void save(() => onBlockRaw(blockRaw))}
      />
    );
  }

  const removeButton = (field: FormField) => (
    <RemoveToggle removed={removed.includes(field.line)} disabled={fieldsDisabled} label={field.keyword} onToggle={() => toggleRemoved(field)} />
  );
  const pendingForwards = additions.filter(isForwardAddition);
  const pendingOthers = additions.filter((edit) => !isForwardAddition(edit));
  // 保存した直後は、読み直した値に、保存した転送がもう入っている。下書きをやり直すまでは、同じ転送を2つと数えない。
  const repeatedPorts = restarting ? [] : repeatedForwardPorts([
    ...forwardFields.filter((field) => !removed.includes(field.line)).map(({ keyword, values }) => ({ keyword, values, pending: false })),
    ...pendingForwards.map(({ keyword = "", values = [] }) => ({ keyword, values, pending: true })),
  ]);
  // addsRepeatedPort は、保存前の転送が、ほかの転送と重なるかである。前から重なっている転送は知らせるだけにして、ほかの
  // 変更の保存を止めない。
  const addsRepeatedPort = repeatedPorts.some(({ forwards }) => forwards.some((forward) => forward.pending));

  return (
    <section aria-label={t("conn.advancedLabel")} className="flex flex-col">
      {localError === "" ? null : <Notice tone="danger">{localError}</Notice>}
      {rawDirty ? <Notice>{t("conn.advancedRawBlocksFields")}</Notice> : null}

      <EditorSection title={t("conn.portForwarding")}>
        {forwardFields.length === 0 && pendingForwards.length === 0 ? <p className="pb-1 text-xs text-ink-faint">{t("conn.forwardNoneSaved")}</p> : (
          <table className="w-full table-fixed text-xs">
            <thead>
              <tr className="text-left align-top text-xs text-ink-faint">
                <th scope="col" className="w-[7.5rem] pb-1.5 pr-2 font-normal wide-editor:w-[8.75rem]">
                  {t("conn.forwardType")}
                  <span className="block wide-editor:hidden">{t("advanced.forwardListen")}</span>
                </th>
                <th scope="col" className="hidden w-[4.75rem] pb-1.5 pr-2 font-normal wide-editor:table-cell">{t("advanced.forwardListen")}</th>
                <th scope="col" className="pb-1.5 pr-2 font-normal">{t("conn.forwardDestination")}</th>
                <th scope="col" className="w-14 pb-1.5"><span className="sr-only">{t("advanced.rowActions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {forwardFields.map((field) => (
                <ForwardRow key={fieldKey(field)} keyword={field.keyword} values={field.values} removed={removed.includes(field.line)} action={removeButton(field)} />
              ))}
              {pendingForwards.map((addition, index) => (
                <ForwardRow key={`new-forward-${index}`} keyword={addition.keyword ?? ""} values={addition.values ?? []} pending
                  action={<RemoveToggle removed={false} disabled={fieldsDisabled} label={addition.keyword ?? ""} onToggle={() => setAdditions(additions.filter((candidate) => candidate !== addition))} />} />
              ))}
            </tbody>
          </table>
        )}
        {repeatedPorts.map(({ port, onServer, forwards }) => (
          <p key={`${onServer}-${port}`} aria-live="polite" className={`mt-1 ${forwards.some((forward) => forward.pending) ? fieldErrorText : fieldNoticeText}`}>
            {t(onServer ? "conn.forwardServerPortRepeated" : "conn.forwardLocalPortRepeated", {
              port, forwards: forwards.map((forward) => forwardName(t, forward)).join(t("conn.forwardSeparator")),
            })}
          </p>
        ))}
        <div className={`mb-2.5 mt-2 grid gap-2 ${forwardColumns}`}>
          <select aria-label={t("conn.forwardType")} value={newForwardKind} disabled={fieldsDisabled} onChange={(event) => setNewForwardKind(event.currentTarget.value as PortForwardKind)} className={compactControl}>
            <option value="local">{t("conn.forwardLocal")}</option>
            <option value="remote">{t("conn.forwardRemote")}</option>
            <option value="dynamic">{t("conn.forwardDynamic")}</option>
          </select>
          <input {...asciiTextEntry} aria-label={t(newForwardKind === "remote" ? "conn.forwardRemoteListenPort" : "conn.forwardListenPort")} inputMode="numeric" placeholder={t("advanced.portPlaceholder")} value={newListenPort} disabled={fieldsDisabled} onChange={(event) => setNewListenPort(event.currentTarget.value)} className={`${compactControl} font-mono`} />
          {newForwardKind === "dynamic" ? <span /> : (
            <input {...asciiTextEntry} aria-label={t("conn.forwardDestination")} placeholder="127.0.0.1:5432" value={newDestination} disabled={fieldsDisabled} onChange={(event) => setNewDestination(event.currentTarget.value)} className={`${compactControl} font-mono`} />
          )}
          <Button className="h-[30px] py-0!" disabled={fieldsDisabled} onClick={addForward}>{t("advanced.add")}</Button>
        </div>
        <ForwardRoute placement="page" draft={{ kind: newForwardKind, sshServer: detail.form.entry.identity.alias, listenPort: newListenPort, destination: newDestination }} />
        <p className={`mt-1.5 ${hintText} text-ink-faint`}>
          {newForwardKind === "remote" ? `${t("conn.forwardRemotePermission")} ` : ""}{t("conn.forwardLoopbackOnly")}
        </p>
      </EditorSection>

      <EditorSection title={t("advanced.otherHeading")} meta={otherFields.length + pendingOthers.length === 0 ? undefined : t("advanced.count", { count: otherFields.length + pendingOthers.length })}>
        <ul className="flex flex-col">
          {otherFields.map((field) => {
            const warning = [
              field.dangerous === true ? t("host.dangerousField", { keyword: field.keyword }) : "",
              field.duplicate === true ? t("host.duplicateKeyword") : "",
            ].filter(Boolean).join(" ");
            return (
              <li key={fieldKey(field)} className="border-t border-line py-1 first:border-t-0">
                <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
                  <span className={`truncate font-mono text-xs ${removed.includes(field.line) ? "text-ink-faint line-through" : "text-ink-muted"}`} title={field.keyword}>{field.keyword}</span>
                  <input {...literalTextEntry}
                    aria-label={field.keyword}
                    value={draftFor(field)}
                    disabled={fieldsDisabled || !field.editable || removed.includes(field.line)}
                    onChange={(event) => setDrafts({ ...drafts, [fieldKey(field)]: event.target.value })}
                    className={`${compactControl} font-mono`}
                  />
                  {removeButton(field)}
                </div>
                {warning === "" ? null : <p className="mt-1 text-xs text-notice-ink">{warning}</p>}
              </li>
            );
          })}
          {pendingOthers.map((addition, index) => (
            <li key={`new-directive-${index}`} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2 border-t border-line py-1.5 first:border-t-0">
              <span title={addition.keyword} className="truncate font-mono text-xs text-ink-muted">{addition.keyword}</span>
              <span title={(addition.values ?? []).join(" ")} className="truncate font-mono text-xs text-ink">{(addition.values ?? []).join(" ")}<span className="ml-2 font-sans text-2xs text-notice-ink">{t("advanced.pending")}</span></span>
              <RemoveToggle removed={false} disabled={fieldsDisabled} label={addition.keyword ?? ""} onToggle={() => setAdditions(additions.filter((candidate) => candidate !== addition))} />
            </li>
          ))}
        </ul>
        <div className="mt-2 grid gap-2 wide-editor:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto]">
          <input {...asciiTextEntry} id="new-directive" aria-label={t("host.newDirective")} placeholder={t("advanced.keywordPlaceholder")} value={newKeyword} disabled={fieldsDisabled} onChange={(event) => setNewKeyword(event.target.value)} className={`${compactControl} font-mono`} />
          <input {...literalTextEntry} id="new-value" aria-label={t("host.newValue")} placeholder={t("advanced.valuePlaceholder")} value={newValue} disabled={fieldsDisabled} onChange={(event) => setNewValue(event.target.value)} className={`${compactControl} font-mono`} />
          <Button className="h-[30px] py-0!" disabled={fieldsDisabled} onClick={addDirective}>{t("advanced.add")}</Button>
        </div>
      </EditorSection>

      {fieldDirty ? (
        <DraftSaveBar
          saving={saving}
          saveDisabled={fieldsDisabled}
          inputInvalid={addsRepeatedPort}
          onDiscard={discard}
          onSave={submitFieldEdits}
        />
      ) : null}
    </section>
  );
}

// forwardName は、文の中で転送を指す、種類と転送先である（SOCKS プロキシには転送先が無い）。
function forwardName(t: Translate, { keyword, values }: { keyword: string; values: readonly string[] }): string {
  return `${t(forwardLabelKeys[forwardKindForKeyword(keyword) ?? "local"])} ${forwardEnds(values).target}`.trim();
}

// ForwardRow は、ポート転送の表の1行である。狭い入れ物（スマホ、細い右の欄）では、待ち受けを種類の下に重ね、転送先に
// 幅を残す。長くなるのは転送先だけで、指では title を読めないので、転送先は折り返す。
function ForwardRow({ keyword, values, removed = false, pending = false, action }: { keyword: string; values: string[]; removed?: boolean; pending?: boolean; action: ReactNode }) {
  const t = useTranslate();
  const ends = forwardEnds(values);
  return (
    <tr className={`border-t border-line ${removed ? "text-ink-faint line-through" : "text-ink"}`}>
      <td className="py-1.5 pr-2">
        <span className="block truncate">{t(forwardLabelKeys[forwardKindForKeyword(keyword) ?? "local"])}</span>
        <span title={ends.listen} className="block truncate font-mono wide-editor:hidden">{ends.listen}</span>
      </td>
      <td title={ends.listen} className="hidden truncate py-1.5 pr-2 font-mono wide-editor:table-cell">{ends.listen}</td>
      <td className="py-1.5 pr-2 font-mono [overflow-wrap:anywhere]">
        {ends.target}
        {pending ? <span className="ml-2 font-sans text-2xs text-notice-ink">{t("advanced.pending")}</span> : null}
      </td>
      <td className="py-1.5 text-right">{action}</td>
    </tr>
  );
}

// RemoveToggle は、行を消す印を付ける（保存するまで消さない）ボタンと、その印を外す［戻す］である。
function RemoveToggle({ removed, disabled, label, onToggle }: { removed: boolean; disabled: boolean; label: string; onToggle: () => void }) {
  const t = useTranslate();
  if (removed) {
    return (
      <button type="button" aria-label={t("advanced.keepNamed", { keyword: label })} disabled={disabled} onClick={onToggle} className="h-[30px] shrink-0 rounded-md px-2 text-xs text-accent hover:bg-hover">
        {t("host.keep")}
      </button>
    );
  }
  const name = t("advanced.removeNamed", { keyword: label });
  return (
    <IconButton label={name} size="toolbar" tone="danger" disabled={disabled} onClick={onToggle}>
      <Icon name="close" className="size-3.5" />
    </IconButton>
  );
}
