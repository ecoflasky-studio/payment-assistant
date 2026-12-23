import { tr } from '../i18n';
import { useEffect, useRef } from 'react';
import { useStore } from '../store';
import { useFeedback } from './feedback';
import { applyAutoPay, dueAutoPay } from '../lib/installments';
import { needsNextRecurring, nextRecurring } from '../lib/recurrence';
import { formatBRL } from '../lib/money';
import { uuid, nowISO } from '../lib/ids';
import type { Bill } from '../lib/types';

/** 自动扣款 / 信用卡分期：到期那天自动记为已付（付款日期 = 到期日），重复账单顺便生成下一期 */
export function AutoPayRunner() {
  const { ready, bills, receivables, today, gate, repo, guard, reload } = useStore();
  const fb = useFeedback();
  const running = useRef(false);
  useEffect(() => {
    if (!ready || gate.readOnly || running.current) return;
    const all: Bill[] = [...bills, ...receivables];
    const due = dueAutoPay(all, today);
    if (!due.length) return;
    running.current = true;
    void (async () => {
      const now = nowISO();
      const writes: Bill[] = [];
      for (const b of due) {
        const paid = applyAutoPay(b, uuid, now);
        writes.push(paid);
        const n = needsNextRecurring(paid, all) ? nextRecurring(paid, uuid(), now) : null;
        if (n) {
          writes.push(n);
          all.push(n);
        }
      }
      const ok = await guard(async () => {
        await repo.upsertMany({ bills: writes });
        return true;
      });
      if (!ok) return;
      await reload();
      const cents = due.reduce((s, b) => s + b.totalCents - (b.payments ?? []).reduce((a, p) => a + p.cents, 0), 0);
      fb.toast(tr('{0} 笔自动扣款到期，已自动记账（共 {1}）', due.length, formatBRL(cents)));
    })().finally(() => {
      running.current = false;
    });
  }, [ready, bills, receivables, today, gate.readOnly, repo, guard, reload, fb]);
  return null;
}
