import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrowDestination, calendarDate, daysInMonth, monthKey, move, parseDay, today } from '../src/calendar.ts';

test('keyboard day and week steps cross months without treating Tab or Enter as a move', () => {
  const march = parseDay('2024-03-01')!;
  assert.deepEqual(arrowDestination(march, 'ArrowLeft'), parseDay('2024-02-29'));
  assert.deepEqual(arrowDestination(march, 'ArrowRight'), parseDay('2024-03-02'));
  assert.deepEqual(arrowDestination(march, 'ArrowUp'), parseDay('2024-02-23'));
  assert.deepEqual(arrowDestination(march, 'ArrowDown'), parseDay('2024-03-08'));
  assert.equal(arrowDestination(march, 'Tab'), undefined);
  assert.equal(arrowDestination(march, 'Enter'), undefined);
});

test('daily dates require a canonical, real calendar day, not a title or instant', () => {
  for (const value of ['March 1, 2024', '1/3/2024', '2024-02-30', '2023-02-29', '2100-02-29',
    '2024-13-01', '2024-00-01', '2024-02-00', '2024-1-1', '2024-03-01T00:00Z', null, {}, 1]) {
    assert.equal(parseDay(value), undefined);
  }
  assert.deepEqual(parseDay('2000-02-29'), { year: 2000, month: 2, day: 29 });
});

test('leap day, Monday-based grid origin, end-of-month clamping and January rollover', () => {
  const jan = parseDay('2024-01-31')!;
  assert.equal(monthKey(jan), '2024-01');
  assert.equal(calendarDate({ ...jan, day: 1 }).getUTCDay(), 1);
  assert.deepEqual(move(jan, -1), parseDay('2023-12-31'));
  assert.deepEqual(move(jan, 1), parseDay('2024-02-29'));
  assert.deepEqual(move(parseDay('2024-02-29')!, 0, 1), parseDay('2024-03-01'));
  assert.deepEqual(move(parseDay('2024-12-31')!, 1), parseDay('2025-01-31'));
  assert.equal(daysInMonth(parseDay('2100-02-01')!), 28);
  assert.equal(move(parseDay('1000-01-01')!, 0, -1), undefined);
  assert.equal(move(parseDay('9999-12-31')!, 1), undefined);
});

test('today follows local midnight on opposite sides of the date line; DST cannot skip or repeat a cell', () => {
  const previous = process.env.TZ;
  try {
    const instant = new Date('2023-12-31T10:15:00Z');
    process.env.TZ = 'Pacific/Kiritimati';
    assert.deepEqual(today(instant), parseDay('2024-01-01'));
    process.env.TZ = 'Pacific/Pago_Pago';
    assert.deepEqual(today(instant), parseDay('2023-12-30'));
    process.env.TZ = 'America/New_York';
    for (const [before, after, day, next] of [
      ['2024-03-10T06:59Z', '2024-03-10T07:01Z', '2024-03-10', '2024-03-11'],
      ['2024-11-03T05:59Z', '2024-11-03T06:01Z', '2024-11-03', '2024-11-04']
    ]) {
      assert.deepEqual(today(new Date(before)), parseDay(day));
      assert.deepEqual(today(new Date(after)), parseDay(day));
      assert.deepEqual(move(parseDay(day)!, 0, 1), parseDay(next));
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
