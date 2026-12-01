import { useTranslate } from "../i18n/context";
import { Button, Notice } from "../ui/surface";
import { settingsPageMeta, settingsPagePath, type SettingsPage } from "./settingsRoute";

// ClientEngineSettingsNote は、リモートセッションを選んでいるあいだに開いた、クライアント側のマシンの sshc エンジン
// の設定のページに出す。ここで変えても選んでいるリモートセッションには効かないので、効くほうの同じページへ案内する。
export function ClientEngineSettingsNote({ page, client, remote, onNavigate }: {
  page: SettingsPage;
  client: string;
  remote: string;
  onNavigate?: ((path: string) => void) | undefined;
}) {
  const t = useTranslate();
  const pageName = t(settingsPageMeta[page].label);
  return (
    <div data-client-engine-note className="mt-3">
      <Notice compact live={false} actions={onNavigate === undefined ? undefined : (
        <Button small onClick={() => onNavigate(settingsPagePath(page))}>
          {t("settings.clientEngineNoteOpen", { remote, page: pageName })}
        </Button>
      )}>
        {t("settings.clientEngineNote", { client, remote, page: pageName })}
      </Notice>
    </div>
  );
}
