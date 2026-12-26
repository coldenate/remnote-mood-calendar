export interface Day { year: number; month: number; day: number }

export function today(now = new Date()): Day {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

// UTC is only a neutral arithmetic frame for civil components, never the user's clock.
export function daysInMonth({ year, month }: Day) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidDay(date: Day) {
  const { year, month, day } = date;
  return Number.isInteger(year) && year >= 1000 && year <= 9999 &&
    Number.isInteger(month) && month >= 1 && month <= 12 &&
    Number.isInteger(day) && day >= 1 && day <= daysInMonth(date);
}

export function parseDay(value: unknown): Day | undefined {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return;
  const [year, month, day] = value.split('-').map(Number);
  const date = { year, month, day };
  if (isValidDay(date)) return date;
}

export function monthKey({ year, month }: Day) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function calendarDate({ year, month, day }: Day) {
  return new Date(Date.UTC(year, month - 1, day));
}

export function arrowDestination(date: Day, key: string) {
  switch (key) {
    case 'ArrowLeft': return move(date, 0, -1);
    case 'ArrowRight': return move(date, 0, 1);
    case 'ArrowUp': return move(date, 0, -7);
    case 'ArrowDown': return move(date, 0, 7);
  }
}

export function move(date: Day, months: number, days = 0): Day | undefined {
  const base = calendarDate({ ...date, month: date.month + months, day: 1 });
  const target = { year: base.getUTCFullYear(), month: base.getUTCMonth() + 1, day: 1 };
  base.setUTCDate(Math.min(date.day, daysInMonth(target)) + days);
  const year = base.getUTCFullYear();
  if (year < 1000 || year > 9999) return;
  return { year, month: base.getUTCMonth() + 1, day: base.getUTCDate() };
}
