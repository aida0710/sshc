import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRunTargetNames } from "../api/runTargetNames";
import { updateThisMachineGlobalSettings, useShownRunTarget, useThisMachineSettings } from "../settings/settingsStore";
import { runsInAndroidApp } from "../android/native";
import { androidCatalogue } from "./androidCatalogue";
import { interpolate, type Values } from "./interpolate";
import { messages, type MessageKey } from "./messages";
import { browserLocale, copyLocale, defaultLocale, detectLocale, forgetLocale, isLocale, type Locale } from "./locale";
import { messageTemplates, shownMachineValues, type ShownMachine } from "./shownMachineWording";

export type { Values };

export type Translate = (key: MessageKey, values?: Values) => string;

type LanguageState = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: Translate;
};

const LanguageContext = createContext<LanguageState | null>(null);

// translateFor は、shown のエンジンを相手にする画面の t である。ひな形の {shownMachine} には、呼び出し側が渡さなくても
// そのエンジンのマシンの名前を入れる。接続名に { } があっても読み替えないよう、呼び出し側の値と一度に入れる。
function translateFor(locale: Locale, shown: ShownMachine): Translate {
  const templates = shown.inAndroidApp ? androidCatalogue(locale, { showingThisDevice: shown.runTarget === null }) : messageTemplates[locale];
  const machine = shownMachineValues(locale, shown);
  return (key, values) => interpolate(templates[key] ?? messageTemplates[defaultLocale][key], { ...machine, ...values });
}

// LanguageProvider draws with the copied language (or the browser's) until the synced settings arrive, then
// with the language they choose. While they choose none, the language on screen stays, so one picked before
// unlocking, or kept in this browser before settings were synced, is not replaced by the browser's. A test
// that passes initial keeps that language.
export function LanguageProvider({ children, initial }: { children: ReactNode; initial?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => initial ?? detectLocale());
  // 言語は目の前の機器で読む人のものなので、どのリモートセッションを選んでいても、このマシンの設定から読む。
  const settings = useThisMachineSettings().document;
  const settingsRead = settings !== null;
  const chosen = settings?.global.language;
  const synced = isLocale(chosen) ? chosen : null;

  useEffect(() => {
    if (initial !== undefined || synced === null) return;
    setLocaleState(synced);
    copyLocale(synced);
  }, [initial, synced]);

  // A language the settings chose and then dropped (the settings page, here or on another machine) means following
  // the browser from then on.
  const chosenBefore = useRef(synced);
  useEffect(() => {
    const dropped = chosenBefore.current !== null && synced === null && settingsRead;
    chosenBefore.current = synced;
    if (initial !== undefined || !dropped) return;
    setLocaleState(browserLocale());
    forgetLocale();
  }, [initial, settingsRead, synced]);

  // The browser chooses fallback fonts, line breaks and the screen reader's voice from this. A layout
  // effect sets it before the first paint, so the first frame is not drawn with the fonts of another language.
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    copyLocale(next);
    // ロック画面でも選べるが、ロック中は設定を読み書きできない。保存できなくても、次に設定を読めるまでは選んだ言語で描く。
    void updateThisMachineGlobalSettings((settings) => ({ ...settings, language: next }), "keep").catch(() => undefined);
  }, []);

  // 画面は、選んでいるリモートセッションのエンジンを相手にする。文に入れるマシンの名前もそれに合わせる。
  const runTarget = useShownRunTarget();
  // 接続名が変わると t を作り直す。接続名を出す部品はどれも t を使うので、これで新しい名前に描き直される。
  const runTargetNames = useRunTargetNames();
  const value = useMemo<LanguageState>(
    () => ({ locale, setLocale, t: translateFor(locale, { runTarget, inAndroidApp: runsInAndroidApp() }) }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [locale, setLocale, runTarget, runTargetNames],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

// ShownMachineWording は、この部品の木の文に入れるマシンの名前を、runTarget のエンジン（null はクライアント）のものに
// する。リモートセッションを選んでいるあいだもクライアントのエンジンを相手にする画面（クライアントの Vault のロック
// 画面、Settings のクライアントのページ）を包む。
export function ShownMachineWording({ runTarget, children }: { runTarget: string | null; children: ReactNode }) {
  const language = useLanguage();
  const value = useMemo<LanguageState>(
    () => ({ ...language, t: translateFor(language.locale, { runTarget, inAndroidApp: runsInAndroidApp() }) }),
    [language, runTarget],
  );
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

// Provider の外（部品だけを描く単体テスト）では、リモートセッションを選んでいないときの文を返す。
const fallback: LanguageState = {
  locale: defaultLocale,
  setLocale: () => undefined,
  t: (key, values) => interpolate(messages[defaultLocale][key], values),
};

export function useLanguage(): LanguageState {
  return useContext(LanguageContext) ?? fallback;
}

export function useTranslate(): Translate {
  return useLanguage().t;
}
