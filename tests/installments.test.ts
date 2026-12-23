import { describe, it, expect } from 'vitest';
import { planInstallments, buildPlanBills, dueAutoPay, applyAutoPay, parseDaysList, canSplit } from '../src/lib/installments';
import { usageRank } from '../src/ui/Pickers';
import type { Bill } from '../src/lib/types';

let n = 0;
const key = () => `k${++n}`;
const bill = (o: Partial<Bill> = {}): Bill =>
  ({ id: 'b1', merchantId: 'm1', merchantNameSnapshot: 'Loja', orderNumber: '7', billDate: '2026-09-01', dueDate: '2026-10-01', accountId: null, accountLabelSnapshot: '', reminderDays: 3, paidAt: null, notes: '', items: [{ id: 'i', quantity: 1, description: 'x', unitPriceCents: 100000, subtotalCents: 100000 }], amountMode: 'total', totalCents: 100000, ocrReview: null, createdAt: '', updatedAt: '', schemaVersion: 1, ...o }) as Bill;

describe('分期付款', () => {
  it('每月同一天 / 每隔几天 / 30-60-90：到期日和金额（分精确拆分，余数在第一期）', () => {
    const m = planInstallments({ count: 3, mode: 'monthly', every: 30, customDays: null, firstDue: '2026-01-31', billDate: '2026-01-10', entryCents: 0, totalCents: 10000 });
    expect(m.error).toBeNull();
    expect(m.rows.map((r) => [r.due, r.cents])).toEqual([['2026-01-31', 3334], ['2026-02-28', 3333], ['2026-03-31', 3333]]);
    const d = planInstallments({ count: 2, mode: 'days', every: 15, customDays: null, firstDue: '2026-02-01', billDate: '2026-01-10', entryCents: 0, totalCents: 100 });
    expect(d.rows.map((r) => r.due)).toEqual(['2026-02-01', '2026-02-16']);
    const c = planInstallments({ count: 0, mode: 'custom', every: 0, customDays: [30, 60, 90], firstDue: '', billDate: '2026-01-10', entryCents: 0, totalCents: 90000 });
    expect(c.rows.map((r) => r.due)).toEqual(['2026-02-09', '2026-03-11', '2026-04-10']);
  });
  it('首付：开单当天已付，剩下的再分期；参数不对给出原因', () => {
    const p = planInstallments({ count: 2, mode: 'monthly', every: 30, customDays: null, firstDue: '2026-02-10', billDate: '2026-01-10', entryCents: 20000, totalCents: 100000 });
    expect(p.rows.map((r) => [r.entry, r.due, r.cents])).toEqual([[true, '2026-01-10', 20000], [false, '2026-02-10', 40000], [false, '2026-03-10', 40000]]);
    expect(planInstallments({ count: 1, mode: 'monthly', every: 30, customDays: null, firstDue: '2026-02-10', billDate: '2026-01-10', entryCents: 0, totalCents: 100 }).error).toMatch(/至少 2 期/);
    expect(planInstallments({ count: 2, mode: 'monthly', every: 30, customDays: null, firstDue: '2026-02-10', billDate: '2026-01-10', entryCents: 100, totalCents: 100 }).error).toMatch(/首付/);
    expect(planInstallments({ count: 2, mode: 'monthly', every: 30, customDays: null, firstDue: '2026-01-01', billDate: '2026-01-10', entryCents: 0, totalCents: 100 }).error).toMatch(/早于开单日/);
    expect(parseDaysList('30/60/90')).toEqual([30, 60, 90]);
    expect(parseDaysList('30, 60')).toEqual([30, 60]);
    expect(parseDaysList('60/30')).toBeNull();
  });
  it('拆成多笔：同一分期组、合计不变、首付记为已付；第一期沿用原 id', () => {
    const p = planInstallments({ count: 2, mode: 'monthly', every: 30, customDays: null, firstDue: '2026-10-01', billDate: '2026-09-01', entryCents: 10000, totalCents: 100000 });
    const list = buildPlanBills(bill({ recurrence: { unit: 'month', every: 1, seriesId: 's' } as never }), p.rows, key, { autoPay: true, now: '2026-09-01T00:00:00Z' });
    expect(list).toHaveLength(3);
    expect(list[0].id).toBe('b1');
    expect(new Set(list.map((b) => b.installment!.groupId)).size).toBe(1);
    expect(list.reduce((s, b) => s + b.totalCents, 0)).toBe(100000);
    expect(list[0].paidAt).not.toBeNull();
    expect(list[1].paidAt).toBeNull();
    expect(list.every((b) => b.autoPay && !b.recurrence)).toBe(true);
    expect(canSplit(list[1])).toMatch(/已经是分期/);
    expect(canSplit(bill())).toBeNull();
  });
  it('自动扣款：到期（含今天）未付的自动记为已付，付款日期 = 到期日', () => {
    const bills = [bill({ id: 'a', autoPay: true, dueDate: '2026-09-10' }), bill({ id: 'b', autoPay: true, dueDate: '2026-09-21' }), bill({ id: 'c', dueDate: '2026-09-01' })];
    const due = dueAutoPay(bills, '2026-09-20');
    expect(due.map((b) => b.id)).toEqual(['a']);
    const paid = applyAutoPay(due[0], key, '2026-09-20T12:00:00Z');
    expect(paid.paidAt?.slice(0, 10)).toBe('2026-09-10');
    expect(paid.payments).toEqual([expect.objectContaining({ date: '2026-09-10', cents: 100000 })]);
  });
  it('常用排序：最近半年用得多的在前', () => {
    const rows = [{ billDate: '2026-09-01', id: 'x' }, { billDate: '2026-08-01', id: 'y' }, { billDate: '2025-01-01', id: 'y' }, { billDate: '2026-09-02', id: 'x' }, { billDate: '2026-09-03', id: null }];
    expect(usageRank(rows, (r) => r.id, '2026-09-20')).toEqual(['x', 'y']);
  });
});
