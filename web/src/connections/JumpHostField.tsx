import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { control } from "../ui/form";
import { asciiTextEntry } from "../ui/softKeyboard";

// customChoice は、一覧に無い行き先（user@host:port、いくつもの踏み台の並び）を自分で打つ選択肢の値である。
// 接続名に使えない文字（空白）を含むので、接続名とぶつからない。
const customChoice = "custom choice";

// JumpHostField は、経由する接続先（ProxyJump）を選ぶ欄である。保存した接続先を全部ドロップダウンに並べ、
// 一覧に無い行き先は［その他（直接入力）］で打てる。
export function JumpHostField({ label, value, candidates, disabled, allowNone, struck = false, onChange }: {
  // label は、読み上げの名前である。
  label: string;
  // value は ProxyJump の値。"" は踏み台なし。
  value: string;
  // candidates は、選べる接続名（編集している接続先自身は除く）。
  candidates: readonly string[];
  disabled: boolean;
  // allowNone は、［なし（直接接続）］を選べるか。今ある ProxyJump の行は、消す操作が別にあるので選ばせない。
  allowNone: boolean;
  // struck は、この行を消すと決めていて、値に取り消し線を引くか。
  struck?: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslate();
  // 一覧に無い値（いくつもの踏み台、ホスト名）は、打つ欄で出す。［その他］を選んだあとも、打つまでは値が
  // 空なので、選んだことを別に覚える。
  const [typing, setTyping] = useState(false);
  const listed = value === "" ? allowNone : candidates.includes(value);
  const custom = typing || !listed;
  return (
    <span className="flex min-w-0 grow flex-col gap-1.5">
      <select aria-label={label} value={custom ? customChoice : value} disabled={disabled} className={`${control} ${struck ? "line-through" : ""}`}
        onChange={(event) => {
          const chosen = event.target.value;
          setTyping(chosen === customChoice);
          if (chosen !== customChoice) onChange(chosen);
        }}>
        {allowNone ? <option value="">{t("advanced.jumpNone")}</option> : null}
        {candidates.map((alias) => <option key={alias} value={alias}>{alias}</option>)}
        <option value={customChoice}>{t("advanced.jumpCustom")}</option>
      </select>
      {custom ? (
        // oxlint-disable-next-line sshc/no-literal-ui-text -- 踏み台の入力例で、どの言語でも同じ
        <input {...asciiTextEntry} aria-label={t("advanced.jumpCustomValue")} value={value} disabled={disabled} placeholder="user@host:22"
          onChange={(event) => onChange(event.target.value)} className={`${control} font-mono ${struck ? "line-through" : ""}`} />
      ) : null}
    </span>
  );
}
