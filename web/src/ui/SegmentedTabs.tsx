import { segmentClass, segmentedStrip } from "./segmentedStyle";
import { activateTabFromKeyboard } from "./tabKeyboard";

export type SegmentedTab<T extends string> = { value: T; label: string; disabled?: boolean };

// SegmentedTabs is a second level of tabs inside a page or a panel (Settings > Terminal, the views of a
// connection's Advanced). It looks like Segmented (segmentedStyle.ts) but is a tab list: the page draws
// the panel itself, and tabId and panelId tie the two together for screen readers.
// stretch は、狭い枠（接続先を選ぶダイアログ）で、タブを枠の幅いっぱいに広げる。
export function SegmentedTabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  tabId,
  panelId,
  stretch = false,
}: {
  label: string;
  tabs: readonly SegmentedTab<T>[];
  value: T;
  onChange: (value: T) => void;
  tabId: (value: T) => string;
  panelId: string;
  stretch?: boolean;
}) {
  // 押せないタブにはフォーカスが入らないので、矢印キーで移る先からも外す。
  const values = tabs.filter((tab) => tab.disabled !== true).map((tab) => tab.value);
  return (
    <div role="tablist" aria-label={label} className={`${segmentedStrip} ${stretch ? "w-full" : ""}`}>
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            id={tabId(tab.value)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => onChange(tab.value)}
            onKeyDown={(event) => activateTabFromKeyboard(event, { index: values.indexOf(tab.value), values, onActivate: onChange })}
            className={`${segmentClass(selected)} ${stretch ? "grow" : ""}`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
