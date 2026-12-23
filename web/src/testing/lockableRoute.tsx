import type { ComponentType } from "react";
import { withRoute, type RouteProps } from "./withRoute";

// lockableRoute は、withRoute に、Vault のロックで画面だけが閉じる動きを足す。locked のあいだは画面を出さず、URL と履歴は
// アプリと同じく残す。
export function lockableRoute<Props extends RouteProps>(Page: ComponentType<Props>) {
  return withRoute<Props & { locked: boolean }>(function LockablePage({ locked, ...props }: Props & { locked: boolean }) {
    return locked ? null : <Page {...(props as unknown as Props)} />;
  });
}
