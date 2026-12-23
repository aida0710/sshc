import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { compareText } from "../ui/compareText";
import { control } from "../ui/form";
import { asciiTextEntry } from "../ui/softKeyboard";
import { noProxyJump } from "./createConnectionDraft";

// customChoice は、一覧に無い行き先（user@host:port、いくつもの踏み台の並び）を自分で打つ選択肢の値である。
// 接続名に使えない文字（空白）を含むので、接続名とぶつからない。
const customChoice = "custom choice";

// JumpHostField は、経由する接続先（ProxyJump）を選ぶ欄である。保存した接続先を全部ドロップダウンに並べ、
// 一覧に無い行き先は［その他（直接入力）］で打てる。
export function JumpHostField({ id, label, value, candidates, defaultJump = "", disabled = false, describedBy, onChange }: {
  id?: string;
  // label は、読み上げの名前である。label 要素が別にあるときは渡さない。
  label?: string;
  // value は ProxyJump の値。"" は何も書かない（defaultJump があればそれに従い、無ければ直接つなぐ）。
  value: string;
  // candidates は、選べる接続名（編集している接続先自身は除く）。並びは問わない。一覧には名前の順で並べる。
  candidates: readonly string[];
  // defaultJump は、何も書かないときに効く踏み台（グループの既定値など）である。無ければ ""。
  defaultJump?: string;
  disabled?: boolean;
  describedBy?: string | undefined;
  onChange: (value: string) => void;
}) {
  const t = useTranslate();
  // 一覧に無い値（いくつもの踏み台、ホスト名）は、打つ欄で出す。［その他］を選んだあとも、打つまでは値が
  // 空なので、選んだことを別に覚える。
  const [typing, setTyping] = useState(false);
  const direct = value.toLowerCase() === noProxyJump;
  const custom = typing || (value !== "" && !direct && !candidates.includes(value));
  // 既定の踏み台が無ければ、none と書いてあっても何も書いていなくても、直接つなぐのは同じである。
  const listed = direct ? (defaultJump === "" ? "" : noProxyJump) : value;
  return (
    <span className="flex min-w-0 grow flex-col gap-1.5">
      <select id={id} aria-label={label} aria-describedby={describedBy} value={custom ? customChoice : listed} disabled={disabled} className={`${control} ${candidates.includes(value) ? "font-name" : ""}`}
        onChange={(event) => {
          const chosen = event.target.value;
          setTyping(chosen === customChoice);
          if (chosen !== customChoice) onChange(chosen);
        }}>
        <option value="">{defaultJump === "" ? t("advanced.jumpNone") : t("advanced.jumpDefault", { jump: defaultJump })}</option>
        {defaultJump === "" ? null : <option value={noProxyJump}>{t("advanced.jumpNone")}</option>}
        {[...candidates].sort(compareText).map((alias) => <option key={alias} value={alias} className="font-name">{alias}</option>)}
        <option value={customChoice}>{t("advanced.jumpCustom")}</option>
      </select>
      {custom ? (
        // oxlint-disable-next-line sshc/no-literal-ui-text -- 踏み台の入力例で、どの言語でも同じ
        <input {...asciiTextEntry} aria-label={t("advanced.jumpCustomValue")} value={value} disabled={disabled} placeholder="user@host:22"
          onChange={(event) => onChange(event.target.value)} className={`${control} font-mono`} />
      ) : null}
    </span>
  );
}
