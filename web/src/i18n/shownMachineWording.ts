import { runTargetName } from "../api/runTargetNames";
import { interpolate, type Values } from "./interpolate";
import type { Locale } from "./locale";
import { en, type MessageKey } from "./messages/en";
import { ja } from "./messages/ja";

export type Catalogue = Record<MessageKey, string>;

// messageTemplates は、画面の文のひな形である。画面が相手にしている sshcエンジンのマシン（Sync、Vault、VPN などが
// 読み書きするマシン）の名前が入る所を {shownMachine}、画面を出している側のマシンの名前が入る所を {clientMachine} と書く。名前は
// shownMachineValues が決めるので、t() を呼ぶ側は渡さない。
export const messageTemplates = { en, ja } satisfies Record<Locale, Catalogue>;

// ShownMachine は、画面が相手にしている sshcエンジンである。runTarget は選んでいるリモートセッションで、
// null はクライアント（画面を出している側のマシン）のエンジン。
export type ShownMachine = { runTarget: string | null; inAndroidApp: boolean };

// client は、画面を出している側のマシンの呼び名である。
const client: Record<Locale, string> = { ja: "クライアント", en: "the client" };

// Android のアプリでは、クライアントは手に持っている電話である（docs/writing-style.md の「デバイス」）。
const thisDevice: Record<Locale, string> = { ja: "このデバイス", en: "this device" };

function atSentenceStart(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// shownMachineValues は、ひな形に入れるマシンの名前である。{clientMachine} は画面を出している側のマシンで、
// 「クライアント」、Android のアプリでは「このデバイス」。{shownMachine} は画面が相手にしているエンジンのマシンで、
// リモートセッションを選んでいるあいだは接続名をそのまま入れ、選んでいないときは {clientMachine} と同じ名前にする。
// {ClientMachine} と {ShownMachine} は、英語の文頭に置く形である。
export function shownMachineValues(locale: Locale, { runTarget, inAndroidApp }: ShownMachine): Values {
  const clientMachine = inAndroidApp ? thisDevice[locale] : client[locale];
  const names = { clientMachine, ClientMachine: atSentenceStart(clientMachine) };
  if (runTarget !== null) return { ...names, shownMachine: runTargetName(runTarget), ShownMachine: runTargetName(runTarget) };
  return { ...names, shownMachine: clientMachine, ShownMachine: names.ClientMachine };
}

// wordedCatalogue は、ひな形の全部の文に values を入れたものである。{count} のような、values に無い差し込みは残る。
export function wordedCatalogue(templates: Catalogue, values: Values): Catalogue {
  const entries = Object.entries(templates).map(([key, template]) => [key, interpolate(template, values)]);
  return Object.fromEntries(entries) as Catalogue;
}
