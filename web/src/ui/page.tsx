import { useContext, useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { PageChromeContext } from "./pageChrome";
import { PageChromePortal } from "./PageChromePortal";
import { mobileViewportQuery, useMediaQuery } from "./useMediaQuery";
import { sectionHeading } from "./form";

// PageHeader is the top of a page: its name, a line on what it is for, and its main actions on the right.
// On a phone the app's top bar already shows the section's name, so the heading is only for screen
// readers there, unless the page is named apart from its section (titleOnPhone, as in Settings); its
// actions then go to the top bar too, so they do not take a row of their own.
export function PageHeader({
  title,
  headingId,
  meta,
  description,
  actions,
  titleOnPhone = false,
  className = "",
}: {
  title: string;
  headingId?: string;
  // meta goes beside the name in small faint type, such as how many connections there are.
  meta?: ReactNode;
  description?: string | undefined;
  actions?: ReactNode;
  titleOnPhone?: boolean;
  className?: string;
}) {
  const compact = useMediaQuery(mobileViewportQuery);
  const { inspectorToggle, phoneActionsSlot } = useContext(PageChromeContext);
  const titleHidden = compact && !titleOnPhone;
  const actionsInTopBar = titleHidden && phoneActionsSlot !== null;
  const rowActions = compact ? actions : <>{inspectorToggle}{actions}</>;
  const hasRowActions = compact ? actions !== undefined : actions !== undefined || inspectorToggle !== null;
  // With the name only for screen readers and the actions in the top bar, nothing is left to see. The
  // header then keeps no room either, or its padding would stay behind as an empty band.
  const nothingShown = titleHidden && description === undefined && (actionsInTopBar || !hasRowActions);
  return (
    <header className={nothingShown ? "sr-only" : `flex flex-wrap items-start justify-between gap-4 ${className}`}>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h2 id={headingId} className={titleHidden ? "sr-only" : "shrink-0 text-xl font-semibold leading-[29px] text-ink"}>{title}</h2>
          {/* 名前は縮めず、横の添え書きが残りの幅に収まる。長さの決まらない添え書きは、自分で縮む（Tag の truncate）。 */}
          {meta === undefined ? null : <span className={titleHidden ? "sr-only" : "min-w-0 text-xs text-ink-faint"}>{meta}</span>}
        </div>
        {description === undefined ? null : <p className="mt-0.5 max-w-3xl text-xs leading-[18px] text-ink-faint">{description}</p>}
      </div>
      {actionsInTopBar
        ? actions === undefined ? null : <PageChromePortal slot={phoneActionsSlot}>{actions}</PageChromePortal>
        : hasRowActions ? (
          <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2 sm:w-auto sm:shrink-0">{rowActions}</div>
        ) : null}
    </header>
  );
}

// PageStateFrame is a page whose contents are not there yet: its heading, then the state in their place
// (reading, or why they could not be read). The heading stays where it will be once the contents arrive,
// so it does not appear late and push the page down.
export function PageStateFrame({ title, description, children }: { title: string; description?: string | undefined; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-[22px]">
      <PageHeader title={title} description={description} />
      {children}
    </div>
  );
}

// SummaryStats is the row of small counts under a page's heading.
export function SummaryStats({ children, className = "", ...rest }: ComponentPropsWithoutRef<"dl">) {
  return (
    <dl className={`flex flex-wrap gap-2 ${className}`} {...rest}>
      {children}
    </dl>
  );
}

// SummaryStat is one of those counts. attention paints it amber, for a count that asks for a look; a page leaves
// such a count out at 0, since nothing asks for a look then.
export function SummaryStat({ label, value, attention = false }: { label: string; value: string | number; attention?: boolean }) {
  return (
    <div className={`inline-flex h-[30px] items-center gap-2 rounded-md px-3 text-xs ${attention ? "bg-notice text-notice-ink" : "bg-well text-ink-muted"}`}>
      <dt>{label}</dt>
      <dd className={`font-mono text-ui font-semibold ${attention ? "text-notice-ink" : "text-ink"}`}>{value}</dd>
    </div>
  );
}

// phoneCardFrame is how a part of a page looks on a phone: a card of its own. Each part sets its padding.
export const phoneCardFrame = "rounded-card border border-line bg-sidebar";

function usePageSectionFrameClass(): string {
  return useMediaQuery(mobileViewportQuery) ? `${phoneCardFrame} px-3.5 py-3` : "border-t border-line pt-5";
}

// PageSectionFrame is a section's frame for content that brings its own heading.
export function PageSectionFrame({ children }: { children: ReactNode }) {
  return <div className={usePageSectionFrameClass()}>{children}</div>;
}

// PageSection is one part of a page, set off from the part above by a line, as in the design: a heading
// with details beside it (meta, such as a file path) and controls on its right (actions), a hint under
// it, then the contents. On a phone each part is a card of its own instead.
// scope は、この節の設定がどこまで効くかのバッジ（SettingScopeTag）で、ページの見出しのバッジと違うときだけ付ける。
export function PageSection({
  heading,
  headingId,
  scope,
  meta,
  actions,
  hint,
  children,
}: {
  heading: string;
  headingId?: string;
  scope?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  hint?: string;
  children: ReactNode;
}) {
  const frameClass = usePageSectionFrameClass();
  const fallbackId = useId();
  const id = headingId ?? fallbackId;
  return (
    <section aria-labelledby={id} className={frameClass}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id={id} className={sectionHeading}>{heading}</h3>
        {scope}
        {meta === undefined ? null : <span title={typeof meta === "string" ? meta : undefined} className="min-w-0 truncate font-mono text-xs text-ink-faint">{meta}</span>}
        {/* It takes the room left on its line and keeps its controls at the end of it, so a field marked w-full fills a phone. */}
        {actions === undefined ? null : <div className="flex min-w-0 grow flex-wrap items-center justify-end gap-2">{actions}</div>}
      </div>
      {hint === undefined ? null : <p className="-mt-1.5 mb-3 text-xs leading-[18px] text-ink-faint">{hint}</p>}
      {/* Its own box, so that a first row (FieldRow's first:) is first here and not after the heading. */}
      <div>{children}</div>
    </section>
  );
}
