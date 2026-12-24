import test from 'node:test';
import assert from 'node:assert/strict';
import { words, fy, total, nextNoLocal, inr, fd } from '../src/utils.js';

test('words formats Indian numbering system accurately', () => {
  assert.equal(words(0), 'Zero');
  assert.equal(words(700), 'Seven Hundred');
  assert.equal(words(15000), 'Fifteen Thousand');
  assert.equal(words(125500), 'One Lakh Twenty Five Thousand Five Hundred');
  assert.equal(words(10000000), 'One Crore');
});

test('fy computes Indian financial year (April-March)', () => {
  assert.equal(fy('2026-03-31'), '2025-26');
  assert.equal(fy('2026-04-01'), '2026-27');
  assert.equal(fy('2026-12-23'), '2026-27');
  assert.equal(fy('2027-01-15'), '2026-27');
});

test('total subtracts discount and clamps at 0', () => {
  assert.equal(total({ items: [{ a: 700 }, { a: 300 }], disc: 100 }), 900);
  assert.equal(total({ items: [{ a: 500 }], disc: 900 }), 0);
  assert.equal(total({ items: [], disc: 0 }), 0);
});

test('nextNoLocal increments per financial year', () => {
  const invoices = [
    { no: 'JKR/2025-26/009' },
    { no: 'JKR/2026-27/001' },
    { no: 'JKR/2026-27/004' },
  ];
  assert.equal(nextNoLocal(invoices, '2026-12-23'), 'JKR/2026-27/005');
  assert.equal(nextNoLocal(invoices, '2027-04-01'), 'JKR/2027-28/001');
});

test('inr and fd format currency and dates', () => {
  assert.equal(inr(15000), '₹15,000');
  assert.equal(fd('2026-12-23'), '23 Dec 2026');
});
