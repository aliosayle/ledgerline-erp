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
    <label className="grid gap-1.5 sm:grid-cols-[minmax(0,14rem)_minmax(0,22rem)] sm:items-start sm:gap-x-6">
      <span className="pt-1.5">
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs text-slate-500">{hint}</span> : null}
      </span>
      <span className="min-w-0">{children}</span>
    </label>
  );
}

export function SettingsPage() {
  const { prefs, ready, setPref } = useUserPreferences();
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [txnOptions, setTxnOptions] = useState<Array<{ id: string; name: string }>>([]);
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
  }, []);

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
    <div className="flex h-full min-h-0 flex-col overflow-auto bg-slate-50/80 p-4 md:p-6">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <section className="rounded-brand border border-slate-200/90 bg-white p-4 shadow-sm md:p-5">
          <h2 className="mb-4 text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
            Forms &amp; documents
          </h2>
          <div className="space-y-5">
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
                disabled={!ready || saving === 'default_transaction_type'}
                onValueChanged={(e) => {
                  const next = String(e.value || 'ALL');
                  if (prefs.default_transaction_type === next) return;
                  void save('default_transaction_type', next, 'Default transaction type');
                }}
              />
            </Row>
          </div>
        </section>

        <section className="rounded-brand border border-slate-200/90 bg-white p-4 shadow-sm md:p-5">
          <h2 className="mb-4 text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
            Statements &amp; grids
          </h2>
          <div className="space-y-5">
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
                disabled={!ready || saving === 'date_display_format'}
                onValueChanged={(e) => {
                  const next = (e.value || 'dd/MM/yyyy') as DateDisplayFormat;
                  if (prefs.date_display_format === next) return;
                  void save('date_display_format', next, 'Date format');
                }}
              />
            </Row>
          </div>
        </section>

        <p className="px-1 text-xs text-slate-500">
          Journal Entry column visibility stays on the JE form (Columns menu) — not duplicated here.
          Changes apply to new forms and freshly opened tabs.
        </p>
      </div>
    </div>
  );
}
