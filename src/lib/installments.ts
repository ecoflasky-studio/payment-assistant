/** 分期付款：按期数 / 间隔 / 首付拆成多笔账单，可选「到期自动记为已付」 */
import { tr } from '../i18n';
import type { Bill } from './types';
import { addDays, addMonths, isValidISO, diffDays } from './dates';
import { formatBRL } from './money';
import { splitCents } from './terms';
import { openCents, paymentsOf, withPayment } from './payments';

export type InstMode = 'monthly' | 'days' | 'custom';

export interface InstPlanInput {
  /** 期数（不含首付）；custom 模式以 customDays 的长度为准 */
  count: number;
  mode: InstMode;
  /** days 模式：每隔几天 */
  every: number;
  /** custom 模式：从开单日算起的天数，如 30/60/90 */
  customDays: number[] | null;
  /** 第一期到期日（monthly / days 模式） */
  firstDue: string;
  /** 开单日（首付日期、custom 模式的起点） */
  billDate: string;
  /** 首付（开单当天已付），0 = 没有 */
  entryCents: number;
  totalCents: number;
}

export interface InstRow {
  /** 1 起 */
  index: number;
  due: string;
  cents: number;
  /** 首付（开单当天已付） */
  entry: boolean;
}

export const INST_MAX = 60;

/** 算出每期的到期日和金额（整数分精确拆分，余数在第一期） */
export function planInstallments(p: InstPlanInput): { rows: InstRow[]; error: string | null } {
  const fail = (error: string) => ({ rows: [] as InstRow[], error });
  if (!Number.isInteger(p.totalCents) || p.totalCents <= 0) return fail(tr('先填金额'));
  if (!isValidISO(p.billDate)) return fail(tr('先填开单日期'));
  const entry = Math.max(0, Math.round(p.entryCents || 0));
  if (entry >= p.totalCents) return fail(tr('首付要小于总金额'));
  let dues: string[] = [];
  if (p.mode === 'custom') {
    const days = p.customDays ?? [];
    if (!days.length) return fail(tr('天数写成 30/60/90 这样，逐期递增'));
    dues = days.map((d) => addDays(p.billDate, d));
  } else {
    if (!Number.isInteger(p.count) || p.count < (entry ? 1 : 2) || p.count > INST_MAX) return fail(entry ? tr('期数 1–{0}', INST_MAX) : tr('分期至少 2 期，最多 {0} 期', INST_MAX));
    if (!isValidISO(p.firstDue)) return fail(tr('先填第一期到期日'));
    if (p.mode === 'days' && (!Number.isInteger(p.every) || p.every < 1 || p.every > 365)) return fail(tr('间隔天数 1–365'));
    for (let i = 0; i < p.count; i++) dues.push(p.mode === 'monthly' ? addMonths(p.firstDue, i) : addDays(p.firstDue, i * p.every));
  }
  if (dues.some((d) => diffDays(p.billDate, d) < 0)) return fail(tr('到期日不能早于开单日'));
  const parts = splitCents(p.totalCents - entry, dues.length);
  const rows: InstRow[] = [];
  if (entry) rows.push({ index: 1, due: p.billDate, cents: entry, entry: true });
  dues.forEach((due, i) => rows.push({ index: rows.length + 1, due, cents: parts[i], entry: false }));
  return { rows, error: null };
}

/** 每期账单上的说明 */
export function rowLabel(r: InstRow, count: number, groupTotal: number): string {
  return r.entry ? tr('首付（整单 {0}）', formatBRL(groupTotal)) : tr('第 {0}/{1} 期（整单 {2}）', r.index, count, formatBRL(groupTotal));
}

/** 把一笔账单拆成多期（第一期沿用原账单 id；首付记为开单当天已付） */
export function buildPlanBills(base: Bill, rows: InstRow[], keyGen: () => string, opts: { autoPay?: boolean; now: string }): Bill[] {
  const n = rows.length;
  const groupId = keyGen();
  return rows.map((r, i) => {
    const b: Bill = {
      ...base,
      id: i === 0 ? base.id : keyGen(),
      dueDate: r.due,
      amountMode: 'total',
      items: [{ id: keyGen(), quantity: 1, description: rowLabel(r, n, base.totalCents), unitPriceCents: r.cents, subtotalCents: r.cents }],
      totalCents: r.cents,
      ocrReview: i === 0 ? base.ocrReview : null,
      payments: [],
      paidAt: null,
      // 分期本身就是多期，不再叠加重复规则
      recurrence: null,
      estimated: false,
      autoPay: opts.autoPay ? true : undefined,
      installment: { groupId, index: i + 1, count: n, groupTotalCents: base.totalCents, sourceItems: base.amountMode === 'total' ? undefined : base.items },
      updatedAt: opts.now,
    };
    return r.entry ? withPayment(b, { id: keyGen(), date: r.due, cents: r.cents, note: tr('首付') }, opts.now) : b;
  });
}

/** 能不能把已有账单改成分期：未付、没有部分付款、本身不是分期 */
export function canSplit(b: Bill): string | null {
  if (b.paidAt) return tr('已付清的账单不用分期');
  if (b.installment) return tr('这笔已经是分期账单');
  if (paymentsOf(b).length) return tr('已有部分付款，先在详情里删除付款记录再分期');
  if (openCents(b) <= 0) return tr('金额为 0');
  return null;
}

/** 到期该自动记为已付的账单（自动扣款 / 信用卡分期） */
export function dueAutoPay(bills: Bill[], today: string): Bill[] {
  return bills.filter((b) => b.autoPay && !b.paidAt && !b.deletedAt && b.dueDate <= today && openCents(b) > 0);
}

/** 自动记为已付：付款日期 = 到期日（不是今天） */
export function applyAutoPay(b: Bill, keyGen: () => string, now: string): Bill {
  return withPayment(b, { id: keyGen(), date: b.dueDate, cents: openCents(b), note: tr('自动扣款') }, now, new Date(`${b.dueDate}T15:00:00.000Z`));
}

/** 解析「30/60/90」→ 递增天数 */
export function parseDaysList(text: string): number[] | null {
  const parts = text.split(/[\/,，;；\s]+/).filter(Boolean);
  if (!parts.length || parts.length > INST_MAX) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((x) => Number.isNaN(x) || x > 1095)) return null;
  for (let i = 1; i < nums.length; i++) if (nums[i] <= nums[i - 1]) return null;
  return nums;
}
