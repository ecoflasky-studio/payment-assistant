import { tr } from '../i18n';
import { useState } from 'react';
import type { Bill } from '../lib/types';
import { INST_MAX, buildPlanBills, canSplit, parseDaysList, planInstallments, type InstMode, type InstRow } from '../lib/installments';
import { formatBRL, parseBRL } from '../lib/money';
import { formatBR, parseBRDate, weekdayCN } from '../lib/dates';
import { uuid, nowISO } from '../lib/ids';
import { useStore } from '../store';
import { useFeedback, Modal } from './feedback';
import { DateField } from './Calendar';
import { ICheck } from './icons';

/** 分期设置（界面上的文字状态） */
export interface InstUI {
  count: string;
  mode: InstMode;
  every: string;
  days: string;
  entry: string;
}

export const DEFAULT_INST: InstUI = { count: '3', mode: 'monthly', every: '30', days: '30/60/90', entry: '' };

/** 文字状态 → 每期到期日和金额 */
export function planFromUI(ui: InstUI, totalCents: number, billISO: string | null, firstDueISO: string | null): { rows: InstRow[]; error: string | null } {
  const entry = ui.entry.trim() ? parseBRL(ui.entry).cents : 0;
  if (entry === null) return { rows: [], error: tr('首付金额格式不对，例如 500,00') };
  const days = ui.mode === 'custom' ? parseDaysList(ui.days) : null;
  if (ui.mode === 'custom' && !days) return { rows: [], error: tr('天数写成 30/60/90 这样，逐期递增') };
  return planInstallments({
    count: Number(ui.count),
    mode: ui.mode,
    every: Number(ui.every),
    customDays: days,
    firstDue: firstDueISO ?? '',
    billDate: billISO ?? '',
    entryCents: entry,
    totalCents,
  });
}

/** 期数、方式、首付的设置区 + 每期预览 */
export function InstallmentPlanner({
  ui,
  onChange,
  totalCents,
  billISO,
  firstDueISO,
  firstDueNode,
  recv = false,
}: {
  ui: InstUI;
  onChange: (patch: Partial<InstUI>) => void;
  totalCents: number;
  billISO: string | null;
  firstDueISO: string | null;
  /** 第一期到期日的输入框（编辑页用上方的到期日期，不重复显示） */
  firstDueNode?: React.ReactNode;
  recv?: boolean;
}) {
  const plan = planFromUI(ui, totalCents, billISO, firstDueISO);
  const n = plan.rows.filter((r) => !r.entry).length;
  return (
    <div className="stack instplan" style={{ gap: 10 }}>
      <div className="seg seg-sm" role="group" aria-label={tr('分期方式')} style={{ alignSelf: 'flex-start' }}>
        <button type="button" aria-pressed={ui.mode === 'monthly'} onClick={() => onChange({ mode: 'monthly' })}>
          {tr('每月同一天')}
        </button>
        <button type="button" aria-pressed={ui.mode === 'days'} onClick={() => onChange({ mode: 'days' })}>
          {tr('每隔几天')}
        </button>
        <button type="button" aria-pressed={ui.mode === 'custom'} onClick={() => onChange({ mode: 'custom' })}>
          {tr('30/60/90 天')}
        </button>
      </div>
      {ui.mode === 'custom' ? (
        <div className="field">
          <label htmlFor="inst-days">{tr('开单后第几天付（用 / 隔开）')}</label>
          <input id="inst-days" className="input num" inputMode="numeric" value={ui.days} onChange={(e) => onChange({ days: e.target.value })} placeholder="30/60/90" />
          <div className="qchips">
            {['30/60', '30/60/90', '28/56/84', '30/60/90/120'].map((d) => (
              <button key={d} type="button" aria-pressed={ui.days === d} onClick={() => onChange({ days: d })}>
                {d}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid2 stack-sm">
          <div className="field">
            <label htmlFor="inst-count">{tr('分几期')}</label>
            <input id="inst-count" className="input num" inputMode="numeric" value={ui.count} onChange={(e) => onChange({ count: e.target.value.replace(/\D/g, '').slice(0, 2) })} />
            <div className="qchips">
              {[2, 3, 4, 6, 10, 12].map((k) => (
                <button key={k} type="button" aria-pressed={ui.count === String(k)} onClick={() => onChange({ count: String(k) })}>
                  {tr('{0} 期', k)}
                </button>
              ))}
            </div>
          </div>
          {ui.mode === 'days' && (
            <div className="field">
              <label htmlFor="inst-every">{tr('每隔几天')}</label>
              <input id="inst-every" className="input num" inputMode="numeric" value={ui.every} onChange={(e) => onChange({ every: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
              <div className="qchips">
                {[7, 14, 15, 28, 30].map((k) => (
                  <button key={k} type="button" aria-pressed={ui.every === String(k)} onClick={() => onChange({ every: String(k) })}>
                    {tr('{0} 天', k)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {ui.mode !== 'custom' && firstDueNode}
      <div className="field" style={{ maxWidth: 320 }}>
        <label htmlFor="inst-entry">{recv ? tr('首付 / 订金（开单当天已收，可空）') : tr('首付 / 订金（开单当天已付，可空）')}</label>
        <input id="inst-entry" className="input num" inputMode="decimal" value={ui.entry} onChange={(e) => onChange({ entry: e.target.value })} placeholder={tr('例如 500,00')} />
      </div>
      {plan.error ? (
        <span className="hint warn-hint">{plan.error}</span>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl num" aria-label={tr('每期金额')}>
            <tbody>
              {plan.rows.map((r) => (
                <tr key={r.index}>
                  <td>{r.entry ? (recv ? tr('首付（已收）') : tr('首付（已付）')) : tr('第 {0}/{1} 期', r.index - (plan.rows[0]?.entry ? 1 : 0), n)}</td>
                  <td>
                    {formatBR(r.due)} <span className="xs muted">{weekdayCN(r.due)}</span>
                  </td>
                  <td className="r" style={{ fontWeight: 800 }}>
                    {formatBRL(r.cents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** 账单详情里「改成分期付」：把一笔未付账单拆成多期 */
export function SplitModal({ bill, onClose, onDone }: { bill: Bill; onClose: () => void; onDone?: () => void }) {
  const { repo, guard, reload, today, requireFeature } = useStore();
  const fb = useFeedback();
  const recv = bill.kind === 'receivable';
  const [ui, setUi] = useState<InstUI>({ ...DEFAULT_INST });
  const [firstDue, setFirstDue] = useState(formatBR(bill.dueDate));
  const [autoPay, setAutoPay] = useState(!!bill.autoPay);
  const [busy, setBusy] = useState(false);
  const firstISO = parseBRDate(firstDue).iso ?? null;
  const plan = planFromUI(ui, bill.totalCents, bill.billDate, firstISO);
  const blocked = canSplit(bill);
  const save = async () => {
    if (!requireFeature('edit') || plan.error || plan.rows.length < 2) return;
    setBusy(true);
    try {
      const list = buildPlanBills(bill, plan.rows, uuid, { autoPay, now: nowISO() });
      const ok = await guard(async () => {
        await repo.upsertMany({ bills: list });
        return true;
      });
      if (!ok) return;
      await reload();
      fb.toast(tr('已改成 {0} 期，共 {1}', list.length, formatBRL(bill.totalCents)));
      onDone?.();
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={tr('改成分期付 · {0}', formatBRL(bill.totalCents))} onClose={onClose}>
      {blocked ? (
        <p className="small">{blocked}</p>
      ) : (
        <div className="stack">
          <p className="small muted" style={{ margin: 0 }}>
            {recv ? tr('和客户谈好分几次收款时使用：原账单拆成多笔，每期单独提醒。') : tr('和商家谈好分几次付款时使用：原账单拆成多笔，每期单独提醒。')}
          </p>
          <InstallmentPlanner
            ui={ui}
            onChange={(p) => setUi((u) => ({ ...u, ...p }))}
            totalCents={bill.totalCents}
            billISO={bill.billDate}
            firstDueISO={firstISO}
            recv={recv}
            firstDueNode={
              <div className="field" style={{ maxWidth: 320 }}>
                <label htmlFor="inst-first">{tr('第一期到期日')}</label>
                <DateField id="inst-first" title={tr('选择第一期到期日')} value={firstDue} today={today} onChange={setFirstDue} />
              </div>
            }
          />
          <label className="check" style={{ padding: 0 }}>
            <input type="checkbox" checked={autoPay} onChange={(e) => setAutoPay(e.target.checked)} />
            <span>{recv ? tr('到期自动记为已收') : tr('到期自动记为已付（自动扣款 / 信用卡分期）')}</span>
          </label>
          <div className="row end">
            <button className="btn btn-ghost" onClick={onClose}>
              {tr('取消')}
            </button>
            <button className="btn btn-primary" disabled={busy || !!plan.error || plan.rows.length < 2} onClick={save}>
              {busy ? <span className="spin" /> : <ICheck />}
              {tr('拆成 {0} 期', plan.rows.length)}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export { INST_MAX };
