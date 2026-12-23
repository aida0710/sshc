import { useId, type MouseEvent, type ReactNode } from "react";
import { runsInAndroidApp } from "../android/native";
import type { UpdateApi } from "../api/update";
import { useEngineApis } from "./engineApis";
import { ShownMachineWording, useLanguage } from "../i18n/context";
import { localeLabelKeys, locales, type Locale } from "../i18n/locale";
import { useSignOutConfirmation } from "../session/useSignOutConfirmation";
import { useSignOutOthersConfirmation } from "../session/useSignOutOthersConfirmation";
import { ChevronSelect } from "../ui/ChevronSelect";
import { Icon, type IconName } from "../ui/icons";
import { opensInThisPage } from "../ui/linkClick";
import { PageHeader } from "../ui/page";
import { PageBoard } from "../ui/PageBoard";
import { Notice } from "../ui/surface";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { useSettingsTabs } from "../settings/useSettingsTabs";
import type { MenuBand, MenuItem } from "./menuEntries";
import { availableRelease, useUpdateStatus } from "./useUpdateStatus";

// MenuPanel は、サイドバーに無いページをすべて、何のためのページかの1行と一緒に並べる。誰のものかで帯に分け、
// 帯の見出しは Settings のタブと同じ名前と説明にする。広い画面では1枚の板で、帯の中はまとまりの列。スマホでは
// まとまりごとに板にする。
export function MenuPanel({
  bands,
  onNavigate,
  onOpenSearch,
  api: givenApi,
}: {
  bands: MenuBand[];
  onNavigate: (href: string) => void;
  // onOpenSearch opens the search. On a phone the Menu leads with it: the pages fill three screens, and the
  // search in the side navigation is behind the drawer.
  onOpenSearch?: () => void;
  // api は、渡さなければ、選んでいる sshc エンジン（リモートセッション）の更新の API。
  api?: UpdateApi;
}) {
  const { t } = useLanguage();
  const engineUpdates = useEngineApis().update;
  const api = givenApi ?? engineUpdates;
  const compact = useMediaQuery(mobileViewportQuery);
  const release = availableRelease(useUpdateStatus(api).status);
  const settingsTabs = useSettingsTabs().tabs;

  // About tells of a published version in place of its usual line, so the Menu shows it without a badge.
  function describe(item: MenuItem) {
    if (item.key === "About" && release !== undefined) return { text: t("menu.updateAvailable", { version: release }), notice: true };
    return { text: t(item.description), notice: false };
  }

  const links = (items: MenuItem[]) => items.map((item) => (
    <MenuLink key={item.key} item={item} description={describe(item)} compact={compact} onNavigate={onNavigate} />
  ));
  const grid = "grid items-start gap-x-7 gap-y-[18px] @2xl:grid-cols-2 @4xl:grid-cols-3";

  function bandBody(band: MenuBand) {
    const columns = band.columns.map((column, index) => (
      <div key={index} className="flex min-w-0 flex-col gap-[18px]">
        {column.map((group) => (
          <MenuGroupSection key={group.label} label={t(group.label)} compact={compact}>{links(group.items)}</MenuGroupSection>
        ))}
      </div>
    ));
    const preferences = band.tab !== "app" ? null : (
      <MenuGroupSection label={t("menu.displaySettings")} compact={compact}>
        <LanguageRow compact={compact} />
        {/* Signing out sends a person back to the URL sshc open prints, which the Android app has no way to reach. */}
        {/* サインアウトの相手は、リモートセッションを選んでいても、クライアントのエンジンである。 */}
        {runsInAndroidApp() ? null : <ShownMachineWording runTarget={null}><SignOutOthersRow compact={compact} /></ShownMachineWording>}
        {runsInAndroidApp() ? null : <SignOutRow compact={compact} />}
      </MenuGroupSection>
    );
    return compact ? <div className="flex flex-col gap-[18px]">{columns}{preferences}</div> : <div className={grid}>{columns}{preferences}</div>;
  }

  const sections = bands.map((band, index) => {
    const owner = band.tab === "app"
      ? { label: "sshc", caption: t("menu.appCaption"), icon: "info" as const }
      : settingsTabs.find((candidate) => candidate.tab === band.tab);
    if (owner === undefined) return null;
    return (
      <section key={band.tab} data-menu-band={band.tab} className={index === 0 ? "" : compact ? "mt-2" : "mt-6 border-t border-line pt-5"}>
        <header className={`mb-3 flex items-center gap-2.5 ${compact ? "px-1.5" : "px-2.5"}`}>
          <Icon name={owner.icon} className="size-[18px] shrink-0 text-accent" />
          <h2 className="min-w-0 truncate text-base font-medium text-ink">{owner.label}</h2>
          <span className="min-w-0 truncate text-xs text-ink-faint">{owner.caption}</span>
        </header>
        {bandBody(band)}
      </section>
    );
  });

  return (
    // 板は、Home や Connections と同じく区画の幅いっぱいに広げる（wide）。幅に上限を付けると、広い画面で板が
    // ほかのページより狭くなり、中央に寄る。
    <PageBoard wide labelledBy="menu-heading" className={compact ? "flex flex-col gap-[18px]" : ""}>
      <PageHeader title={t("section.menu")} headingId="menu-heading" className="mb-[18px]" />
      {compact && onOpenSearch !== undefined ? (
        <button
          type="button"
          onClick={onOpenSearch}
          className="flex h-11 w-full items-center gap-2 rounded-card border border-line bg-sidebar px-3.5 text-left text-base text-ink-faint"
        >
          <Icon name="search" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t("menu.search")}</span>
        </button>
      ) : null}
      {sections}
    </PageBoard>
  );
}

const phoneCard = "overflow-hidden rounded-card border border-line bg-sidebar [&>li+li>:first-child]:border-t [&>li+li>:first-child]:border-line";

function MenuGroupSection({ label, compact, children }: { label: string; compact: boolean; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className={`pb-1.5 text-xs leading-[17px] text-ink-faint ${compact ? "px-1.5" : "px-2.5"}`}>{label}</h3>
      <ul className={compact ? phoneCard : ""}>
        {children}
      </ul>
    </section>
  );
}

// The row's look, shared by the links and the two controls under Preferences. On a phone a select is
// 44px tall (index.css), so the Language row passes tighter padding to stay 56px like the others.
function rowClassName(compact: boolean, phonePadding = "py-2") {
  return compact ? `flex min-h-14 items-center gap-3 px-3 ${phonePadding}` : "flex min-h-[46px] items-center gap-3 rounded-md px-2.5 py-1.5";
}

function RowIcon({ name, compact, tone = "plain" }: { name: IconName; compact: boolean; tone?: "plain" | "danger" }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-md ${compact ? "size-8" : "size-[30px]"} ${tone === "danger" ? "bg-danger/12 text-danger" : "bg-well text-ink-muted"}`}>
      <Icon name={name} className="size-4" />
    </span>
  );
}

function MenuLink({ item, description, compact, onNavigate }: {
  item: MenuItem;
  description: { text: string; notice: boolean };
  compact: boolean;
  onNavigate: (href: string) => void;
}) {
  const { t } = useLanguage();
  const label = t(item.label);
  const descriptionId = useId();

  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (!opensInThisPage(event)) return;
    event.preventDefault();
    onNavigate(item.href);
  }

  return (
    <li>
      <a href={item.href} aria-label={t("menu.open", { section: label })} aria-describedby={descriptionId} onClick={follow}
        className={`${rowClassName(compact)} transition-colors ${compact ? "active:bg-hover" : "hover:bg-hover"}`}>
        <RowIcon name={item.icon} compact={compact} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-[18px] text-ink">{label}</span>
          <span id={descriptionId} className={`block truncate text-xs leading-4 ${description.notice ? "text-accent" : "text-ink-faint"}`}>{description.text}</span>
        </span>
        <Icon name="chevronRight" className="size-[15px] text-ink-faint" />
      </a>
    </li>
  );
}

function LanguageRow({ compact }: { compact: boolean }) {
  const { t, locale, setLocale } = useLanguage();
  const selectId = useId();
  return (
    <li>
      <div className={rowClassName(compact, "py-1.5")}>
        <RowIcon name="language" compact={compact} />
        <label htmlFor={selectId} className="min-w-0 flex-1 text-sm text-ink">{t("menu.language")}</label>
        <ChevronSelect id={selectId} value={locale} onChange={(event) => setLocale(event.target.value as Locale)} className="bg-well">
          {locales.map((candidate) => <option key={candidate} value={candidate}>{t(localeLabelKeys[candidate])}</option>)}
        </ChevronSelect>
      </div>
    </li>
  );
}

function SignOutOthersRow({ compact }: { compact: boolean }) {
  const { t } = useLanguage();
  const hintId = useId();
  const { requestSignOutOthers, busy, error, dismissError, confirmation } = useSignOutOthersConfirmation();
  // 広い画面では、押し間違えないよう Language から離す。
  return (
    <li className={compact ? "" : "mt-2.5"}>
      {/* 行そのものが大きい押す場所なので、スマホの 44px の下限（index.css）から外す。 */}
      <button type="button" data-touch-compact aria-label={t("menu.signOutOthers")} aria-describedby={hintId} disabled={busy} onClick={requestSignOutOthers}
        className={`${rowClassName(compact)} w-full text-left transition-colors ${compact ? "active:bg-hover" : "hover:bg-hover"}`}>
        <RowIcon name="signOut" compact={compact} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-[18px] text-ink">{t("menu.signOutOthers")}</span>
          <span id={hintId} className="block truncate text-xs leading-4 text-ink-faint">{t("menu.signOutOthersRowHint")}</span>
        </span>
      </button>
      {error === "" ? null : <div className="px-2.5 pb-2"><Notice tone="danger" compact onDismiss={dismissError}>{error}</Notice></div>}
      {confirmation}
    </li>
  );
}

function SignOutRow({ compact }: { compact: boolean }) {
  const { t } = useLanguage();
  const hintId = useId();
  const { requestSignOut, busy, error, dismissError, confirmation } = useSignOutConfirmation();
  return (
    <li>
      {/* The row is already a large target, so it opts out of the phone's 44px minimum (index.css). */}
      <button type="button" data-touch-compact aria-label={t("menu.signOut")} aria-describedby={hintId} disabled={busy} onClick={requestSignOut}
        className={`${rowClassName(compact)} w-full text-left transition-colors hover:bg-danger/10`}>
        <RowIcon name="signOut" compact={compact} tone="danger" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-[18px] text-danger">{t("menu.signOut")}</span>
          <span id={hintId} className="block truncate text-xs leading-4 text-ink-faint">{t("menu.signOutRowHint")}</span>
        </span>
      </button>
      {error === "" ? null : <div className="px-2.5 pb-2"><Notice tone="danger" compact onDismiss={dismissError}>{error}</Notice></div>}
      {confirmation}
    </li>
  );
}
