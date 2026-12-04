import { useCallback, useEffect, useState } from 'react';
import SelectBox from 'devextreme-react/select-box';
import CheckBox from 'devextreme-react/check-box';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Currency } from '../../types';
import {
  useUserPreferences,
  type DateDisplayFormat,
} from '../../contexts/UserPreferencesContext';

const PAGE_SIZES = [25, 50, 100, 200, 500];
const DATE_FORMATS: Array<{ id: DateDisplayFormat; label: string }> = [
  { id: 'dd/MM/yyyy', label: 'DD/MM/YYYY (31/12/2026)' },
  { id: 'yyyy-MM-dd', label: 'YYYY-MM-DD (2026-12-31)' },
  { id: 'MM/dd/yyyy', label: 'MM/DD/YYYY (12/31/2026)' },
];

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid w-full gap-1.5 sm:grid-cols-[minmax(11rem,18rem)_minmax(0,1fr)] sm:items-start sm:gap-x-6">
      <span className="pt-1.5">
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        {hint ? (
          <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">{hint}</span>
        ) : null}
      </span>
      <span className="min-w-0 w-full">{children}</span>
    </label>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="w-full min-w-0 border-b border-slate-200/80 bg-white px-3 py-4 last:border-b-0 md:px-4">
      <h2 className="mb-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
        {title}
      </h2>
      <div className="w-full space-y-5">{children}</div>
    </section>
  );
}

export function SettingsPage() {
  const { prefs, ready, setPref } = useUserPreferences();
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [txnOptions, setTxnOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [payingAccounts, setPayingAccounts] = useState<
    Array<{ id: string; code: string; name: string }>
  >([]);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    void apiService.getCurrencies().then((r) => setCurrencies(r.data || [])).catch(() => {});
    void apiService
      .getLookups('transaction_types')
      .then((r) => {
        const rows = (r.data || []).map((m: any) => ({
          id: String(m.id),
          name: String(m.name || m.id),
        }));
        const base = [
          { id: 'ALL', name: 'ALL' },
          { id: 'NOM', name: 'NOM' },
        ];
        const extra = rows.filter((row) => !base.some((b) => b.id === row.id));
        setTxnOptions([...base, ...extra]);
      })
      .catch(() => setTxnOptions([{ id: 'ALL', name: 'ALL' }, { id: 'NOM', name: 'NOM' }]));
    void apiService
      .searchAccounts('', { limit: 80, postableOnly: true, scope: 'view' })
      .then((r) => {
        setPayingAccounts(
          (r.data || []).map((a: any) => ({
            id: String(a.id),
            code: String(a.code || ''),
            name: String(a.name || ''),
          }))
        );
      })
      .catch(() => setPayingAccounts([]));
  }, []);

  useEffect(() => {
    const id = prefs.default_paying_account_id;
    if (!id) return;
    if (payingAccounts.some((a) => a.id === id)) return;
    void apiService
      .getAccount(id)
      .then((r) => {
        if (!r.data?.id) return;
        setPayingAccounts((prev) =>
          prev.some((a) => a.id === r.data.id)
            ? prev
            : [{ id: r.data.id, code: r.data.code || '', name: r.data.name || '' }, ...prev]
        );
      })
      .catch(() => {});
  }, [prefs.default_paying_account_id, payingAccounts]);

  const save = useCallback(
    async <K extends keyof typeof prefs>(key: K, value: (typeof prefs)[K], label: string) => {
      setSaving(key);
      try {
        await setPref(key, value);
        toast.success(`${label} saved`);
      } catch (e: any) {
        toast.error(e?.message || `Failed to save ${label}`);
      } finally {
        setSaving(null);
      }
    },
    [setPref]
  );

  const currencyItems = [
    { id: '', code: '— System default —', name: 'First secondary / base currency' },
    ...currencies.filter((c) => c.isActive !== false),
  ];

  return (
    <div
      data-settings-page="1"
      className="flex h-full min-h-0 w-full max-w-none flex-col overflow-auto bg-white"
    >
      <div className="flex w-full min-w-0 max-w-none flex-col">
        <Section title="Forms & documents">
          <Row
            label="Default currency"
            hint="Preselects Curr 2 on Journal Entry and blank currency fields on vouchers, sales, and purchases."
          >
            <SelectBox
              dataSource={currencyItems}
              value={prefs.default_currency_id || ''}
              valueExpr="id"
              displayExpr={(c: any) =>
                !c?.id
                  ? c?.code || '— System default —'
                  : `${c.code}${c.name ? ` · ${c.name}` : ''}`
              }
              searchEnabled
              stylingMode="outlined"
              width="100%"
              disabled={!ready || saving === 'default_currency_id'}
              onValueChanged={(e) => {
                const next = e.value ? String(e.value) : null;
                if ((prefs.default_currency_id || null) === next) return;
                void save('default_currency_id', next, 'Default currency');
              }}
            />
          </Row>

          <Row
            label="Default transaction type"
            hint="Used on new Journal Entry headers (Transaction field)."
          >
            <SelectBox
              dataSource={txnOptions}
              value={prefs.default_transaction_type || 'ALL'}
              valueExpr="id"
              displayExpr={(r: any) => r?.name || r?.id || ''}
              searchEnabled
              stylingMode="outlined"
              width="100%"
              disabled={!ready || saving === 'default_transaction_type'}
              onValueChanged={(e) => {
                const next = String(e.value || 'ALL');
                if (prefs.default_transaction_type === next) return;
                void save('default_transaction_type', next, 'Default transaction type');
              }}
            />
          </Row>

          <Row
            label="Default paying account"
            hint="Preselects Paying Account (credit/source) on Payment and Pay Check when no sticky CoA account is active."
          >
            <SelectBox
              dataSource={[
                { id: '', code: '— None —', name: 'No default' },
                ...payingAccounts,
              ]}
              value={prefs.default_paying_account_id || ''}
              valueExpr="id"
              displayExpr={(a: any) =>
                !a?.id ? a?.code || '— None —' : `${a.code}${a.name ? ` — ${a.name}` : ''}`
              }
              searchEnabled
              searchExpr={['code', 'name']}
              showClearButton
              stylingMode="outlined"
              width="100%"
              disabled={!ready || saving === 'default_paying_account_id'}
              onValueChanged={(e) => {
                const next = e.value ? String(e.value) : null;
                if ((prefs.default_paying_account_id || null) === next) return;
                void save('default_paying_account_id', next, 'Default paying account');
              }}
            />
          </Row>
        </Section>

        <Section title="Statements & grids">
          <Row
            label="Include sub-accounts"
            hint="Default for account statements and movements when opening a leaf account."
          >
            <div className="pt-1.5">
              <CheckBox
                text="Include child / sub-accounts by default"
                value={prefs.statement_include_children}
                disabled={!ready || saving === 'statement_include_children'}
                onValueChanged={(e) => {
                  const next = Boolean(e.value);
                  if (prefs.statement_include_children === next) return;
                  void save('statement_include_children', next, 'Include sub-accounts');
                }}
              />
            </div>
          </Row>

          <Row
            label="Hide main accounts"
            hint="Chart of Accounts starts with header/parent accounts hidden (same as the CoA toolbar toggle)."
          >
            <div className="pt-1.5">
              <CheckBox
                text="Hide main accounts on Chart of Accounts"
                value={prefs.coa_hide_main_accounts}
                disabled={!ready || saving === 'coa_hide_main_accounts'}
                onValueChanged={(e) => {
                  const next = Boolean(e.value);
                  if (prefs.coa_hide_main_accounts === next) return;
                  void save('coa_hide_main_accounts', next, 'Hide main accounts');
                }}
              />
            </div>
          </Row>

          <Row
            label="Default page size"
            hint="Initial rows-per-page on shared ERP grids (saved layouts may still override)."
          >
            <SelectBox
              items={PAGE_SIZES}
              value={prefs.default_page_size}
              stylingMode="outlined"
              width="100%"
              disabled={!ready || saving === 'default_page_size'}
              onValueChanged={(e) => {
                const next = Number(e.value) || 25;
                if (prefs.default_page_size === next) return;
                void save('default_page_size', next, 'Default page size');
              }}
            />
          </Row>

          <Row
            label="Date format"
            hint="Display format for date pickers and date columns across forms."
          >
            <SelectBox
              dataSource={DATE_FORMATS}
              value={prefs.date_display_format}
              valueExpr="id"
              displayExpr="label"
              stylingMode="outlined"
              width="100%"
              disabled={!ready || saving === 'date_display_format'}
              onValueChanged={(e) => {
                const next = (e.value || 'dd/MM/yyyy') as DateDisplayFormat;
                if (prefs.date_display_format === next) return;
                void save('date_display_format', next, 'Date format');
              }}
            />
          </Row>
        </Section>
      </div>

      <p className="mt-auto w-full border-t border-slate-100 px-3 py-3 text-[11px] leading-relaxed text-slate-500 md:px-4">
        Journal Entry and Payment line column visibility stay on each form (Columns menu) — not
        duplicated here. Changes apply to new forms and freshly opened tabs.
      </p>
    </div>
  );
}
