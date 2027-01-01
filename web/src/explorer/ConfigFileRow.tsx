import { Icon } from "../ui/icons";

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

// ConfigFileRow は、SSH Config の一覧の、選ぶと開く設定ファイルの1行である。狭い列にパスを頭から出すと、ファイルの名前が
// 切れて見えないので、行には名前だけを出し、パスはボタンの名前とツールチップに入れる。どのフォルダのファイルかは、
// Include の木か note が示す。
export function ConfigFileRow({
  path,
  current,
  note,
  indentPx = 0,
  onOpen,
}: {
  path: string;
  current: boolean;
  // note は、名前の下に小さく添える文（ファイルの状態か、入っているフォルダ）である。空なら出さない。
  note: string;
  indentPx?: number;
  onOpen: (path: string) => void;
}) {
  return (
    <li
      style={{ marginLeft: indentPx }}
      className={`rounded-lg ${current ? "bg-select-fill" : "transition-colors hover:bg-hover"}`}
    >
      <button
        type="button"
        aria-current={current ? "true" : "false"}
        aria-label={path}
        title={path}
        onClick={() => onOpen(path)}
        className="flex min-h-10 w-full min-w-0 items-center gap-2 px-2.5 py-2 text-left md:min-h-0"
      >
        <span data-config-node-icon aria-hidden="true" className={`shrink-0 ${current ? "text-ink" : "text-ink-muted"}`}>
          <Icon name="config" className="size-4" />
        </span>
        <span title={path} className={`min-w-0 truncate font-mono text-ui text-ink ${current ? "font-semibold" : ""}`}>{fileName(path)}</span>
      </button>
      {/* note は名前に寄せるためにボタンの下端へ 4px 重ねる。重なった所を押してもボタンに届くように、押す相手にしない。 */}
      {note === "" ? null : (
        <p className="pointer-events-none -mt-1 pb-2 pl-[34px] pr-2.5 text-xs text-ink-faint [overflow-wrap:anywhere]">{note}</p>
      )}
    </li>
  );
}
