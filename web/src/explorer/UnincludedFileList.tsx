import { useTranslate } from "../i18n/context";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { ConfigFileRow } from "./ConfigFileRow";

// folderOf は、~/.ssh からの相対パスの、ファイルの名前の前まで（conf.d/）を返す。~/.ssh の直下なら空になる。
function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/") + 1);
}

// UnincludedFileList は、Include階層の下に、どの Include からも読まれない設定ファイルを並べる。使わなくなった設定を残して
// いると数が増えるので、折りたためるようにする。作ったばかりのファイルを開き直しに来る場所なので、初めは開いておく。
export function UnincludedFileList({
  paths,
  openPath,
  onOpen,
}: {
  paths: readonly string[];
  openPath: string;
  onOpen: (path: string) => void;
}) {
  const t = useTranslate();
  if (paths.length === 0) return null;
  return (
    <details open className="mt-2">
      <DisclosureSummary className="px-2.5 pb-1 pt-2.5 text-xs text-ink-faint">
        {t("explorer.unincludedFiles", { count: paths.length })}
      </DisclosureSummary>
      <p className="px-2.5 pb-1.5 text-xs leading-[18px] text-ink-faint">{t("explorer.unincludedFilesNotRead")}</p>
      <ul className="flex flex-col gap-0.5">
        {paths.map((path) => (
          <ConfigFileRow key={path} path={path} current={path === openPath} note={folderOf(path)} onOpen={onOpen} />
        ))}
      </ul>
    </details>
  );
}
