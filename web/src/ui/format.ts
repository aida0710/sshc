// Numbers and moments shown to people, spelled once so the same value reads
// the same on every screen.

import type { Translate } from "../i18n/context";

export type ByteUnits = {
  // Object storage bills in decimal units (kB, MB); files on disk are shown in
  // the binary units (KiB, MiB) their tools use.
  decimal?: boolean;
  // BCP 47 tag for digit grouping and the decimal separator; the browser's
  // own locale when omitted.
  locale?: string;
};

// Up to exa so that a shared filesystem in the petabytes, and the 64-bit
// maximum (16 EiB) a server may report, still get a unit of their own.
const binaryUnits = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];
const decimalUnits = ["B", "kB", "MB", "GB", "TB", "PB", "EB"];

export function formatBytes(bytes: number, units: ByteUnits = {}): string {
  const names = units.decimal ? decimalUnits : binaryUnits;
  const step = units.decimal ? 1000 : 1024;
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= step && unit < names.length - 1) {
    value /= step;
    unit++;
  }
  // File sizes sit in columns, where "2.0 KiB" above "1.5 KiB" lines up;
  // a storage total stands alone, so "1 kB" reads better than "1.0 kB".
  const fraction = unit === 0 ? 0 : 1;
  const digits = new Intl.NumberFormat(units.locale, {
    minimumFractionDigits: units.decimal ? 0 : fraction,
    maximumFractionDigits: fraction,
  }).format(value);
  return `${digits} ${names[unit]}`;
}

function startOfDay(moment: Date): number {
  return new Date(moment.getFullYear(), moment.getMonth(), moment.getDate()).getTime();
}

const yesterdayOffset = -1;

// dayName is the locale's own word for today or yesterday (今日, Today), or null for any other day. Days are
// calendar days where the browser is, not 24-hour spans, so a connection at 23:00 is yesterday at 01:00.
function dayName(moment: Date, now: Date, locale: string | undefined): string | null {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + yesterdayOffset);
  const offset = startOfDay(moment) === startOfDay(now) ? 0 : startOfDay(moment) === startOfDay(yesterday) ? yesterdayOffset : null;
  if (offset === null) return null;
  const word = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(offset, "day");
  return word.charAt(0).toLocaleUpperCase(locale) + word.slice(1);
}

// formatDateTime is how every screen writes a timestamp from the engine: 今日 17:49, 昨日 9:02, then 11/1 9:02,
// with the year only when it is not this year. A value that is not a date is shown as it came, so a bad record
// is visible, not hidden.
export function formatDateTime(value: string, locale?: string, now: Date = new Date()): string {
  const moment = new Date(value);
  if (Number.isNaN(moment.getTime())) return value;
  const time = { hour: "numeric", minute: "2-digit" } as const;
  const day = dayName(moment, now, locale);
  if (day !== null) return `${day} ${new Intl.DateTimeFormat(locale, time).format(moment)}`;
  const year = moment.getFullYear() === now.getFullYear() ? {} : { year: "numeric" } as const;
  return new Intl.DateTimeFormat(locale, { ...year, month: "numeric", day: "numeric", ...time }).format(moment);
}

// A moment seen while the page is open, to the second: steps of one operation
// usually fall within the same minute and would otherwise read alike.
export function formatTimeOfDay(moment: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { timeStyle: "medium" }).format(moment);
}

const secondsPerMinute = 60;
const minutesPerHour = 60;

// A remaining time or an interval in whole seconds, in the largest units that
// keep it short. Minutes are rounded up, so a time left never reads shorter
// than it is; the rounding comes before the split into hours, so 59m 59s
// reads 1h 0m, not 60m. The unit names come from the catalogue.
export function formatDuration(seconds: number, t: Translate): string {
  if (seconds < secondsPerMinute) return t("duration.seconds", { seconds });
  const totalMinutes = Math.ceil(seconds / secondsPerMinute);
  if (totalMinutes < minutesPerHour) return t("duration.minutes", { minutes: totalMinutes });
  return t("duration.hoursMinutes", {
    hours: Math.floor(totalMinutes / minutesPerHour),
    minutes: totalMinutes % minutesPerHour,
  });
}

// formatRunningTime は、いま続いていることの時間を、秒まで数える形で言う（0:42、12:05、1:02:03）。進んでいることが
// 秒の動きで分かるようにするもので、言語によらない。
export function formatRunningTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / (secondsPerMinute * minutesPerHour));
  const minutes = Math.floor(whole / secondsPerMinute) % minutesPerHour;
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  const rest = twoDigits(whole % secondsPerMinute);
  return hours === 0 ? `${minutes}:${rest}` : `${hours}:${twoDigits(minutes)}:${rest}`;
}

// A moment the engine may not have recorded yet. A dash keeps the sentence
// around it readable instead of leaving a gap where the time would go.
export function formatOptionalDateTime(value: string | undefined, locale?: string): string {
  return value === undefined ? "—" : formatDateTime(value, locale);
}

const secondsPerHour = secondsPerMinute * minutesPerHour;
const secondsPerDay = 24 * secondsPerHour;

// formatElapsed は、過ぎた時間を、いちばん大きい単位の切り捨てで短く言う（12日、5時間、30分）。1分に満たない時間も
// 1分と言う。秒まで言うと、出しているあいだ字が動き続けるため。マシンが起動してからの時間と、セッションの状態が
// 変わってからの時間に使う。
export function formatElapsed(seconds: number, t: Translate): string {
  if (seconds >= secondsPerDay) return t("duration.days", { days: Math.floor(seconds / secondsPerDay) });
  if (seconds >= secondsPerHour) return t("duration.hours", { hours: Math.floor(seconds / secondsPerHour) });
  return t("duration.minutes", { minutes: Math.max(1, Math.floor(seconds / secondsPerMinute)) });
}
