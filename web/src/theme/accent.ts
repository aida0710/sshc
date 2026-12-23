import { forgetStoredValue, readStoredValue, writeStoredValue } from "../ui/browserStorage";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { isAccentColor, readableInkOn } from "./accentColor";

// The order the settings page shows the presets in. Amber, green and red are
// missing on purpose: they mean an unread notification, connected and an error.
export const presetAccents = ["lavender", "blue", "sky", "teal", "pink", "fuchsia", "slate", "mono"] as const;

// Accent is the name of a preset colour for the current item, buttons and the
// focused pane. The preset colours live in index.css under [data-accent]; this
// file only knows their names. The engine keeps one accent in its metadata: a
// preset's name or a colour of the user's own (AccentChoice.customColor).
export type Accent = (typeof presetAccents)[number];

const defaultAccent: Accent = "lavender";

function isAccent(value: unknown): value is Accent {
  return typeof value === "string" && (presetAccents as readonly string[]).includes(value);
}

// customAccent is the settings page's choice of a colour of one's own, and what index.css paints it under.
export const customAccent = "custom";

// AccentOption is one of the choices on the settings page: a preset, or a colour of one's own.
export type AccentOption = Accent | typeof customAccent;

// AccentChoice is what is on screen: a colour of the user's own when customColor is set, the preset
// otherwise. The preset stays chosen underneath, for an older sshc sharing the same metadata.
export type AccentChoice = { accent: Accent; customColor: string | null };

export const defaultAccentChoice: AccentChoice = { accent: defaultAccent, customColor: null };

// accentChoiceFrom は、保存した値（プリセットの色の名前か、自分で決めた色）が表すさし色。どちらでもなければ既定の色。
export function accentChoiceFrom(stored: unknown): AccentChoice {
  if (isAccentColor(stored)) return { accent: defaultAccent, customColor: stored };
  return { accent: isAccent(stored) ? stored : defaultAccent, customColor: null };
}

// storedAccent は、accentChoiceFrom が読む形にした choice。
export function storedAccent(choice: AccentChoice): string {
  return choice.customColor ?? choice.accent;
}

// copiedAccent は、同期した設定を読めないあいだ（起動してすぐ、ロック画面）に描くさし色で、前に読んだときの写し。
export function copiedAccent(): AccentChoice {
  return accentChoiceFrom(readStoredValue(localStorageKeys.accent));
}

// copyAccent は、次に設定を読めないときのためにさし色を写す。設定へ書き戻すことはない。既定の色は、写しが無いこと
// で表す。
export function copyAccent(choice: AccentChoice): void {
  const accent = storedAccent(choice);
  if (accent === defaultAccent) forgetStoredValue(localStorageKeys.accent);
  else writeStoredValue(localStorageKeys.accent, accent);
}

export function chosenOption(choice: AccentChoice): AccentOption {
  return choice.customColor === null ? choice.accent : customAccent;
}

// applyAccent puts the choice on <html>: the preset's name for index.css, or the custom colour with an ink
// that reads on it as the variables [data-accent="custom"] paints with.
export function applyAccent(root: HTMLElement, choice: AccentChoice): void {
  root.setAttribute("data-accent", chosenOption(choice));
  if (choice.customColor === null) {
    root.style.removeProperty("--ui-custom-accent");
    root.style.removeProperty("--ui-custom-accent-ink");
    return;
  }
  root.style.setProperty("--ui-custom-accent", choice.customColor);
  root.style.setProperty("--ui-custom-accent-ink", readableInkOn(choice.customColor));
}
