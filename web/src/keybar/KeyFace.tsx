import type { Translate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { keyLook } from "./keyBarCatalog";
import type { KeyBarKey } from "./keySequences";

// KeyFace is what a key of the key bar shows, the same on the bar and on the settings page.
export function KeyFace({ barKey, iconClassName }: { barKey: KeyBarKey; iconClassName: string }) {
  const { face } = keyLook(barKey);
  switch (face.kind) {
    case "icon":
      return <Icon name={face.icon} className={`mx-auto ${iconClassName}`} />;
    case "iconOverText":
      return (
        <span className="flex flex-col items-center">
          <Icon name={face.icon} className="size-3" />
          <span className="text-2xs leading-3"><span className="sshc-key-letters">{face.text}</span></span>
        </span>
      );
    default:
      return <span className="sshc-key-letters">{face.text}</span>;
  }
}

// spokenKeyName is the name a screen reader gives a key whose face does not say it well, or undefined to read
// the face.
export function spokenKeyName(t: Translate, barKey: KeyBarKey): string | undefined {
  const { spoken } = keyLook(barKey);
  if (spoken === undefined) return undefined;
  return "message" in spoken ? t(spoken.message) : spoken.text;
}
