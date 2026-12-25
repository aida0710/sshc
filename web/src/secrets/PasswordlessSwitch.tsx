import { useId } from "react";
import { useLanguage } from "../i18n/context";
import { SwitchMark } from "../ui/SwitchMark";

// PasswordlessSwitch is the choice to use the vault without a master password, drawn as a switch in a
// tinted row as in the design. The checkbox stays a checkbox for assistive technology. Its explanation
// shows once it is on, where the password fields were.
export function PasswordlessSwitch({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useLanguage();
  const hintId = useId();
  return (
    <div className="rounded-inset bg-well px-3 py-2.5">
      <label className="flex cursor-pointer items-center gap-2.5 text-ui text-ink">
        {/* The checkbox lies transparent over the drawn switch, so pressing the switch presses the checkbox. */}
        <span className="relative flex shrink-0 rounded-full outline-offset-2 outline-accent has-[:focus-visible]:outline-2">
          <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)}
            aria-describedby={checked ? hintId : undefined} className="absolute inset-0 z-10 m-0 cursor-pointer opacity-0" />
          <SwitchMark on={checked} />
        </span>
        {t("lock.withoutPassword")}
      </label>
      {checked ? <p id={hintId} className="mt-1 pl-10 text-xs leading-[17px] text-ink-faint">{t("lock.withoutPasswordHint")}</p> : null}
    </div>
  );
}
