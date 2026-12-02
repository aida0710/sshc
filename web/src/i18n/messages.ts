import { messageTemplates, shownMachineValues, wordedCatalogue, type ShownMachine } from "./shownMachineWording";

export type { MessageKey } from "./messages/en";

// en、ja、messages は、ブラウザでリモートセッションを選んでいないときの文である。画面が相手にしている sshcエンジンの
// マシンの名前（shownMachineWording.ts）は「クライアント」になる。画面は useTranslate の t を使う。
const browserClient: ShownMachine = { runTarget: null, inAndroidApp: false };

export const en = wordedCatalogue(messageTemplates.en, shownMachineValues("en", browserClient));
export const ja = wordedCatalogue(messageTemplates.ja, shownMachineValues("ja", browserClient));

export const messages = { en, ja };
