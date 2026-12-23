import { tr } from '../i18n';
import { useMemo, useState } from 'react';
import type { ComboItem } from './Combobox';
import { Modal } from './feedback';
import { ICheck, IPlus, ISearch, IChevron } from './icons';
import { initialOf } from './BillList';

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();


/**
 * 常用项快捷选择：一排按钮，一点就选上；最后一个「全部 / 新增」打开完整列表。
 * 手机上不用打字、也不会被键盘挡住列表。
 */
export function QuickPicks({ items, value, onPick, onMore, moreLabel, label, wrap = false }: { items: ComboItem[]; value: string | null; onPick: (id: string) => void; onMore: () => void; moreLabel: string; label: string; wrap?: boolean }) {
  return (
    <div className={`qpicks${wrap ? ' wrap' : ''}`} role="group" aria-label={label}>
      {items.map((it) => (
        <button key={it.id} type="button" className="qpick" aria-pressed={value === it.id} onClick={() => onPick(it.id)} title={it.sub}>
          <span className="qp-av" aria-hidden="true">
            {initialOf(it.label)}
          </span>
          <span className="qp-l">{it.label}</span>
          {value === it.id && <ICheck width={14} height={14} />}
        </button>
      ))}
      <button type="button" className="qpick qp-more" onClick={onMore}>
        {moreLabel}
        <IChevron width={14} height={14} />
      </button>
    </div>
  );
}

/** 完整列表（底部弹出）：顶部搜索，常用在前，其余按名称排序；搜不到可直接新增 */
export function PickerSheet({
  title,
  items,
  value,
  recentIds = [],
  onPick,
  onCreate,
  createLabel,
  onClose,
  emptyHint,
}: {
  title: string;
  items: ComboItem[];
  value: string | null;
  recentIds?: string[];
  onPick: (id: string | null) => void;
  onCreate?: (name: string) => Promise<string | null>;
  createLabel?: string;
  onClose: () => void;
  emptyHint?: string;
}) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const nq = norm(q);
  const { recent, rest, exact } = useMemo(() => {
    const hit = nq ? items.filter((i) => [i.label, i.sub ?? '', ...(i.terms ?? [])].some((t) => norm(t).includes(nq))) : items;
    const rank = new Map(recentIds.map((id, i) => [id, i]));
    const recent = nq ? [] : hit.filter((i) => rank.has(i.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    const rest = hit.filter((i) => nq || !rank.has(i.id)).sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || a.label.localeCompare(b.label, 'pt-BR'));
    return { recent, rest, exact: items.some((i) => norm(i.label) === nq || (i.terms ?? []).some((t) => norm(t) === nq)) };
  }, [items, nq, recentIds]);
  const pick = (id: string | null) => {
    onPick(id);
    onClose();
  };
  const create = async () => {
    if (!onCreate || !q.trim() || busy) return;
    setBusy(true);
    try {
      const id = await onCreate(q.trim());
      if (id) pick(id);
    } finally {
      setBusy(false);
    }
  };
  const row = (it: ComboItem) => (
    <li key={it.id}>
      <button type="button" className={`pk-row${value === it.id ? ' on' : ''}`} onClick={() => pick(it.id)} aria-pressed={value === it.id}>
        <span className="qp-av" aria-hidden="true">
          {initialOf(it.label)}
        </span>
        <span className="grow">
          <b>{it.label}</b>
          {it.isDefault && <span className="pill brand" style={{ marginLeft: 6 }}>{tr('默认')}</span>}
          {it.sub && <small>{it.sub}</small>}
        </span>
        {value === it.id && <ICheck width={18} height={18} />}
      </button>
    </li>
  );
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack picker">
        <label className="searchbox">
          <ISearch width={16} height={16} />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              const first = recent[0] ?? rest[0];
              if (first && nq) pick(first.id);
              else if (!exact) void create();
            }}
            placeholder={tr('搜索名称或别名')}
            aria-label={tr('搜索 {0}', title)}
          />
        </label>
        {onCreate && q.trim() && !exact && (
          <button type="button" className="btn btn-soft pk-create" disabled={busy} onClick={create}>
            {busy ? <span className="spin" /> : <IPlus />}
            {tr('＋ {0}「{1}」', createLabel ?? tr('新增并保存'), q.trim())}
          </button>
        )}
        <div className="pk-list">
          {recent.length > 0 && (
            <>
              <div className="pk-h">{tr('最近常用')}</div>
              <ul>{recent.map(row)}</ul>
            </>
          )}
          {rest.length > 0 && (
            <>
              {recent.length > 0 && <div className="pk-h">{tr('全部')}</div>}
              <ul>{rest.map(row)}</ul>
            </>
          )}
          {!recent.length && !rest.length && <p className="small muted" style={{ textAlign: 'center' }}>{nq ? tr('没有找到「{0}」', q.trim()) : emptyHint ?? tr('还没有，可以在上面输入名称新增')}</p>}
        </div>
        {value && (
          <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'center' }} onClick={() => pick(null)}>
            {tr('清除选择')}
          </button>
        )}
      </div>
    </Modal>
  );
}

/** 按使用次数（最近 180 天加权）排出常用的商家 / 账号 */
export function usageRank<T extends { billDate: string; deletedAt?: string | null }>(rows: T[], keyOf: (r: T) => string | null | undefined, today: string, limit = 8): string[] {
  const score = new Map<string, number>();
  const cut = new Date(`${today}T00:00:00Z`).getTime() - 180 * 86400000;
  for (const r of rows) {
    if (r.deletedAt) continue;
    const k = keyOf(r);
    if (!k) continue;
    const t = new Date(`${r.billDate}T00:00:00Z`).getTime();
    score.set(k, (score.get(k) ?? 0) + (t >= cut ? 3 : 1));
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k);
}
