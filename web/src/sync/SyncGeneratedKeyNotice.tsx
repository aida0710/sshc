import { useTranslate } from "../i18n/context";
import { CopyButton } from "../ui/CopyButton";
import { InlinePanel } from "../ui/InlinePanel";
import { Notice } from "../ui/surface";

// SyncGeneratedKeyNotice は、sshc が作った暗号化キーを1回だけ見せる。ボタンでコピーしても、字を選んでコピーしても
// onCopied を呼ぶ。
export function SyncGeneratedKeyNotice({ value, onCopied }: { value: string; onCopied: () => void }) {
  const t = useTranslate();
  return (
    <InlinePanel>
      <Notice tone="notice" actions={<CopyButton value={value} labelKey="copy.syncKey" onCopied={onCopied} />}>
        <span className="block">{t("sync.keyShownOnce")}</span>
        <output className="mt-2 block select-all break-all font-mono text-sm" onCopy={onCopied}>
          {value}
        </output>
      </Notice>
    </InlinePanel>
  );
}
