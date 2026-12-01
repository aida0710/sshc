import { interpolate, type Values } from "./interpolate";
import type { Locale } from "./locale";
import { en, type MessageKey } from "./messages/en";
import { ja } from "./messages/ja";

export type Catalogue = Record<MessageKey, string>;

// messageTemplates は、画面の文のひな形である。画面が相手にしている sshcエンジンのマシン（Sync、Vault、VPN などが
// 読み書きするマシン）の名前が入る所を {shownMachine} と書く。英語の文頭は {ShownMachine} と書く。名前は
// shownMachineValues が決めるので、t() を呼ぶ側は渡さない。
export const messageTemplates = { en, ja } satisfies Record<Locale, Catalogue>;

// ShownMachine は、画面が相手にしている sshcエンジンである。runTarget は選んでいるリモートセッションの接続名で、
// null はクライアント（画面を出している側のマシン）のエンジン。
export type ShownMachine = { runTarget: string | null; inAndroidApp: boolean };

// Android のアプリでは、クライアントは手に持っている電話である（docs/writing-style.md の「デバイス」）。
const thisDevice: Record<Locale, string> = { ja: "このデバイス", en: "this device" };

function atSentenceStart(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// shownMachineValues は、ひな形の {shownMachine} と {ShownMachine} に入れる名前である。リモートセッションを選んで
// いるあいだは接続名をそのまま入れる。選んでいないときは「クライアント」、Android のアプリでは「このデバイス」。
export function shownMachineValues(locale: Locale, { runTarget, inAndroidApp }: ShownMachine): Values {
  if (runTarget !== null) return { shownMachine: runTarget, ShownMachine: runTarget };
  // 「クライアント」は、リモートセッションの一覧が localhost に添える語と同じにする。
  const name = inAndroidApp ? thisDevice[locale] : messageTemplates[locale]["runTarget.thisMachineNote"];
  return { shownMachine: name, ShownMachine: atSentenceStart(name) };
}

// wordedCatalogue は、ひな形の全部の文に values を入れたものである。{count} のような、values に無い差し込みは残る。
export function wordedCatalogue(templates: Catalogue, values: Values): Catalogue {
  const entries = Object.entries(templates).map(([key, template]) => [key, interpolate(template, values)]);
  return Object.fromEntries(entries) as Catalogue;
}
