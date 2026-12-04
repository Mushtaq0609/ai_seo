export type DatePreset = "7d" | "28d" | "90d" | "prev_month" | "custom";
export type CompareMode = "previous_period" | "previous_year";

export interface DateWindow {
  from: string;
  to: string;
  days: number;
}

export interface ResolvedDateRanges {
  preset: DatePreset;
  compareMode: CompareMode;
  current: DateWindow;
  previous: DateWindow;
  includesRecentGscLag: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;

export function parseIsoDateStrict(iso: string): Date {
  if (!ISO_DATE_RE.test(iso)) {
    throw new Error(`Invalid date format "${iso}". Expected YYYY-MM-DD.`);
  }
  const [yStr, mStr, dStr] = iso.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date "${iso}".`);
  }
  return dt;
}

export function formatIsoDateUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDaysUtc(iso: string, deltaDays: number): string {
  const dt = parseIsoDateStrict(iso);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoDateUtc(dt);
}

export function diffDaysInclusive(fromIso: string, toIso: string): number {
  const from = parseIsoDateStrict(fromIso);
  const to = parseIsoDateStrict(toIso);
  if (from > to) {
    throw new Error("Start date (from) must be on or before end date (to).");
  }
  return Math.floor((to.getTime() - from.getTime()) / 86_400_000) + 1;
}

function shiftOneYearBack(iso: string): string {
  const dt = parseIsoDateStrict(iso);
  const targetYear = dt.getUTCFullYear() - 1;
  const month = dt.getUTCMonth();
  const day = dt.getUTCDate();
  const shifted = new Date(Date.UTC(targetYear, month, day));
  // Handle Feb 29 -> Feb 28 in non-leap years
  if (shifted.getUTCMonth() !== month) {
    return formatIsoDateUtc(new Date(Date.UTC(targetYear, month + 1, 0)));
  }
  return formatIsoDateUtc(shifted);
}

export function resolveDateRanges(options: {
  preset?: string | null;
  from?: string | null;
  to?: string | null;
  compare?: string | null;
  now?: Date;
}): ResolvedDateRanges {
  const now = options.now ?? new Date();
  const todayUtc = formatIsoDateUtc(
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  );
  const yesterdayUtc = addDaysUtc(todayUtc, -1);

  const rawPreset = (options.preset ?? "28d").toLowerCase();
  const preset: DatePreset =
    rawPreset === "7d" ||
    rawPreset === "28d" ||
    rawPreset === "90d" ||
    rawPreset === "prev_month" ||
    rawPreset === "custom"
      ? rawPreset
      : "28d";

  const compareMode: CompareMode =
    options.compare === "previous_year" ? "previous_year" : "previous_period";

  let currentFrom: string;
  let currentTo: string;

  if (preset === "custom") {
    if (!options.from || !options.to) {
      throw new Error("Both 'from' and 'to' dates are required for custom preset.");
    }
    currentFrom = options.from;
    currentTo = options.to;
  } else if (preset === "prev_month") {
    const firstOfThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const lastOfPrevMonth = new Date(firstOfThisMonth.getTime() - 86_400_000);
    const firstOfPrevMonth = new Date(
      Date.UTC(lastOfPrevMonth.getUTCFullYear(), lastOfPrevMonth.getUTCMonth(), 1)
    );
    currentFrom = formatIsoDateUtc(firstOfPrevMonth);
    currentTo = formatIsoDateUtc(lastOfPrevMonth);
  } else {
    const span = preset === "7d" ? 7 : preset === "90d" ? 90 : 28;
    currentTo = yesterdayUtc;
    currentFrom = addDaysUtc(currentTo, -(span - 1));
  }

  const days = diffDaysInclusive(currentFrom, currentTo);
  if (days > MAX_RANGE_DAYS) {
    throw new Error(`Date range cannot exceed ${MAX_RANGE_DAYS} days.`);
  }

  let prevFrom: string;
  let prevTo: string;

  if (compareMode === "previous_year") {
    prevFrom = shiftOneYearBack(currentFrom);
    prevTo = shiftOneYearBack(currentTo);
  } else {
    prevTo = addDaysUtc(currentFrom, -1);
    prevFrom = addDaysUtc(prevTo, -(days - 1));
  }

  const prevDays = diffDaysInclusive(prevFrom, prevTo);
  const lagCutoff = addDaysUtc(todayUtc, -3);

  return {
    preset,
    compareMode,
    current: { from: currentFrom, to: currentTo, days },
    previous: { from: prevFrom, to: prevTo, days: prevDays },
    includesRecentGscLag: currentTo > lagCutoff,
  };
}
