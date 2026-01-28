export type PeriodType = "week" | "month" | "quarter";

export interface DateRange {
  start: Date;
  end: Date;
  label: string;
}

export function getWeekRange(startDate: Date): DateRange {
  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  end.setHours(23, 59, 59, 999);

  const label = `Week of ${start.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;

  return { start, end, label };
}

export function getMonthRange(year: number, month: number): DateRange {
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 0, 23, 59, 59, 999);

  const label = start.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  return { start, end, label };
}

export function getQuarterRange(year: number, quarter: number): DateRange {
  const startMonth = (quarter - 1) * 3;
  const start = new Date(year, startMonth, 1);
  const end = new Date(year, startMonth + 3, 0, 23, 59, 59, 999);

  const label = `Q${quarter} ${year}`;

  return { start, end, label };
}

export function parseDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function formatDateForFile(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatDateISO(date: Date): string {
  return date.toISOString().split("T")[0];
}

export function getDateRange(
  type: PeriodType,
  startDate: string
): DateRange {
  const date = parseDate(startDate);

  switch (type) {
    case "week":
      return getWeekRange(date);
    case "month":
      return getMonthRange(date.getFullYear(), date.getMonth());
    case "quarter": {
      const quarter = Math.floor(date.getMonth() / 3) + 1;
      return getQuarterRange(date.getFullYear(), quarter);
    }
  }
}

export function getAllWeeksInRange(
  exportStart: Date,
  exportEnd: Date
): DateRange[] {
  const weeks: DateRange[] = [];
  let current = new Date(exportStart);
  current.setHours(0, 0, 0, 0);

  // Align to Monday (day 1). If exportStart is not Monday, move to previous Monday.
  const day = current.getDay();
  if (day !== 1) {
    const daysSinceMonday = day === 0 ? 6 : day - 1;
    current.setDate(current.getDate() - daysSinceMonday);
  }

  while (current <= exportEnd) {
    weeks.push(getWeekRange(current));
    current.setDate(current.getDate() + 7);
  }

  return weeks;
}

export function getAllMonthsInRange(
  exportStart: Date,
  exportEnd: Date
): DateRange[] {
  const months: DateRange[] = [];
  let current = new Date(exportStart.getFullYear(), exportStart.getMonth(), 1);

  while (current <= exportEnd) {
    months.push(getMonthRange(current.getFullYear(), current.getMonth()));
    current.setMonth(current.getMonth() + 1);
  }

  return months;
}

export function getAllQuartersInRange(
  exportStart: Date,
  exportEnd: Date
): DateRange[] {
  const quarters: DateRange[] = [];
  const startQuarter = Math.floor(exportStart.getMonth() / 3) + 1;
  let currentYear = exportStart.getFullYear();
  let currentQuarter = startQuarter;

  while (true) {
    const range = getQuarterRange(currentYear, currentQuarter);
    if (range.start > exportEnd) break;
    quarters.push(range);

    currentQuarter++;
    if (currentQuarter > 4) {
      currentQuarter = 1;
      currentYear++;
    }
  }

  return quarters;
}
