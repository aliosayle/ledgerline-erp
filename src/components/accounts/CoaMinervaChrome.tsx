import { useEffect, useMemo, useState } from 'react';
import type { Account } from '../../types';
import {
  COA_CATEGORY_TABS,
  COA_VIEW_FILTERS,
  type CoaCategoryId,
  type CoaViewId,
} from '../../lib/coaCategories';
import { cn } from '../../lib/utils';

type Props = {
  category: CoaCategoryId;
  onCategory: (id: CoaCategoryId) => void;
  view: CoaViewId;
  onView: (id: CoaViewId) => void;
  accounts: Account[];
  selected: Account | null;
  onSelect: (row: Account | null) => void;
  onStatement: () => void;
  showMainAccounts: boolean;
  onToggleShowMain: () => void;
  currencyLabel?: string | null;
};

export function CoaMinervaChrome({
  category,
  onCategory,
  view,
  onView,
  accounts,
  selected,
  onSelect,
  onStatement,
  showMainAccounts,
  onToggleShowMain,
  currencyLabel,
}: Props) {
  const [listOpen, setListOpen] = useState(false);
  const [listQuery, setListQuery] = useState('');
  const [codeDraft, setCodeDraft] = useState(selected?.code || '');
  const [nameDraft, setNameDraft] = useState(selected?.name || '');

  useEffect(() => {
    setCodeDraft(selected?.code || '');
    setNameDraft(selected?.name || '');
  }, [selected?.id, selected?.code, selected?.name]);

  const filteredList = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    const rows = q
      ? accounts.filter(
          (a) =>
            String(a.code || '')
              .toLowerCase()
              .includes(q) ||
            String(a.name || '')
              .toLowerCase()
              .includes(q)
        )
      : accounts;
    return rows.slice(0, 80);
  }, [accounts, listQuery]);

  const pick = (row: Account) => {
    onSelect(row);
    setCodeDraft(row.code);
    setNameDraft(row.name);
    setListOpen(false);
    setListQuery('');
  };

  const commitCode = () => {
    const q = codeDraft.trim().toLowerCase();
    if (!q) {
      onSelect(null);
      setNameDraft('');
      return;
    }
    const exact = accounts.find((a) => String(a.code).toLowerCase() === q);
    const prefix = accounts.find((a) => String(a.code).toLowerCase().startsWith(q));
    const hit = exact || prefix || null;
    if (hit) pick(hit);
  };

  const commitName = () => {
    const q = nameDraft.trim().toLowerCase();
    if (!q) return;
    const hit =
      accounts.find((a) => String(a.name).toLowerCase() === q) ||
      accounts.find((a) => String(a.name).toLowerCase().includes(q)) ||
      null;
    if (hit) pick(hit);
  };

  return (
    <div className="coa-minerva-chrome shrink-0">
      <div className="coa-minerva-cats" role="tablist" aria-label="Account categories">
        {COA_CATEGORY_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={category === tab.id}
            className={cn('coa-minerva-cat', category === tab.id && 'is-active')}
            onClick={() => onCategory(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="coa-minerva-search">
        <div className="coa-minerva-listpick">
          <button
            type="button"
            className="coa-minerva-listbtn"
            onClick={() => setListOpen((v) => !v)}
            aria-expanded={listOpen}
          >
            List
          </button>
          {listOpen ? (
            <div className="coa-minerva-listdrop">
              <input
                autoFocus
                value={listQuery}
                onChange={(e) => setListQuery(e.target.value)}
                placeholder="Find code or name…"
                className="coa-minerva-listfind"
              />
              <div className="coa-minerva-listrows">
                {filteredList.length === 0 ? (
                  <div className="coa-minerva-listempty">No accounts</div>
                ) : (
                  filteredList.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className={cn(
                        'coa-minerva-listrow',
                        selected?.id === row.id && 'is-active'
                      )}
                      onClick={() => pick(row)}
                    >
                      <span className="coa-minerva-listcode">{row.code}</span>
                      <span className="coa-minerva-listname">{row.name}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </div>
        <input
          className="coa-minerva-code"
          value={codeDraft}
          onChange={(e) => setCodeDraft(e.target.value)}
          onBlur={commitCode}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitCode();
            }
          }}
          aria-label="Account code"
        />
        <input
          className="coa-minerva-name"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitName();
            }
          }}
          aria-label="Account name"
        />
        <button type="button" className="coa-minerva-stmt" onClick={onStatement}>
          Statement
        </button>
        <label className="coa-minerva-showmain">
          <input type="checkbox" checked={showMainAccounts} onChange={() => onToggleShowMain()} />
          Show Main Account
        </label>
        {currencyLabel ? <span className="coa-minerva-ccy">{currencyLabel}</span> : null}
      </div>

      <div className="coa-minerva-views" role="toolbar" aria-label="Chart of Accounts views">
        {COA_VIEW_FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn('coa-minerva-view', view === item.id && 'is-active')}
            onClick={() => onView(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
