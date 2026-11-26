import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Selection,
  Toolbar,
  Item as GridItem,
  Button as GridButton,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import TextBox from 'devextreme-react/text-box';
import DateBox from 'devextreme-react/date-box';
import SelectBox from 'devextreme-react/select-box';
import CustomStore from 'devextreme/data/custom_store';
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import type { Account } from '../../types';
import {
  AtlasSoLinesFilter,
  atlasSoAddLineHeader,
  atlasSoField,
  attachLinesArrowOnEditorPreparing,
  confirmLineDeleteIfNeeded,
  handleLinesArrowKey,
  isGlLineEmpty,
  prepareLinesFilterEditors,
} from '../../lib/atlasSoForm';
import {
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { cn } from '../../lib/utils';

type JournalDocType = 'journal_entry' | 'opening_entry' | 'multi_credit' | 'multi_debit';

const LABELS: Record<JournalDocType, string> = {
  journal_entry: 'Journal Entry',
  opening_entry: 'Opening Entry',
  multi_credit: 'Multi Credit',
  multi_debit: 'Multi Debit',
};

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayFrom(v: Date | string) {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function blankLine(n: number) {
  return { lineNo: n, accountId: '', accountCode: '', accountName: '', debit: 0, credit: 0, note: '' };
}

export function JournalsPage({
  docType,
  controlAccountId,
  controlAccountCode,
  controlAccountName,
  startNew = false,
}: {
  docType: JournalDocType;
  controlAccountId?: string;
  controlAccountCode?: string;
  controlAccountName?: string;
  /** Open on blank New form (sidebar document ops). */
  startNew?: boolean;
}) {
  const label = LABELS[docType];
  const isMulti = docType === 'multi_credit' || docType === 'multi_debit';
  const storageKey = `ledgerline-journals-${docType}-grid-v1`;
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(startNew ? 'form' : 'list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [posting, setPosting] = useState(false);
  const gridRef = useRef<DataGridRef>(null);
  const [header, setHeader] = useState({
    docNo: '',
    journalDate: today(),
    note: '',
    controlAccountId: controlAccountId || '',
    controlAccountCode: controlAccountCode || '',
    controlAccountName: controlAccountName || '',
    status: 'draft',
    postedJournalId: null as string | null,
  });
  const [lines, setLines] = useState([blankLine(1)]);

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(storageKey, gridRef, true);

  const accountStore = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        useDefaultSearch: false,
        byKey: async (key: string) => (await apiService.getAccount(String(key))).data,
        load: async (opts) => {
          const q = String(opts.searchValue ?? '').trim();
          return (await apiService.searchAccounts(q, { limit: 40 })).data;
        },
      }),
    []
  );

  const accountDisplay = (a: Account | null | undefined) => (a ? `${a.code} — ${a.name}` : '');

  const load = useCallback(async () => {
    try {
      const res = await apiService.getJournals({ docType, limit: 500 });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  }, [docType]);

  useEffect(() => {
    setMode(startNew ? 'form' : 'list');
    setEditingId(null);
    if (startNew) {
      setHeader({
        docNo: '',
        journalDate: today(),
        note: '',
        controlAccountId: controlAccountId || '',
        controlAccountCode: controlAccountCode || '',
        controlAccountName: controlAccountName || '',
        status: 'draft',
        postedJournalId: null,
      });
      setLines([blankLine(1)]);
    }
    void load();
  }, [load, docType, controlAccountId, controlAccountCode, controlAccountName, startNew]);

  useEffect(() => {
    applyPinToGrid(gridRef.current?.instance());
  }, [pinned, applyPinToGrid, rows, mode]);

  const pinToolbarOptions = useMemo(
    () => pinActionsToolbarOptions(pinned, togglePinned),
    [pinned, togglePinned]
  );

  const openNew = () => {
    setEditingId(null);
    setHeader({
      docNo: '',
      journalDate: today(),
      note: '',
      controlAccountId: controlAccountId || '',
      controlAccountCode: controlAccountCode || '',
      controlAccountName: controlAccountName || '',
      status: 'draft',
      postedJournalId: null,
    });
    setLines([blankLine(1)]);
    setMode('form');
  };

  const openEdit = async (row: any) => {
    try {
      const res = await apiService.getJournal(row.id);
      const j = res.data;
      setEditingId(j.id);
      setHeader({
        docNo: j.docNo || '',
        journalDate: j.journalDate || today(),
        note: j.note || '',
        controlAccountId: j.controlAccountId || controlAccountId || '',
        controlAccountCode: j.controlAccountCode || controlAccountCode || '',
        controlAccountName: j.controlAccountName || controlAccountName || '',
        status: j.status || 'draft',
        postedJournalId: j.postedJournalId || null,
      });
      setLines((j.lines || []).length ? j.lines : [blankLine(1)]);
      setMode('form');
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  };

  const setField = <K extends keyof typeof header>(key: K, value: (typeof header)[K]) => {
    setHeader((h) => ({ ...h, [key]: value }));
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        docType,
        entryMode: docType,
        docNo: header.docNo || null,
        journalDate: header.journalDate,
        note: header.note || null,
        controlAccountId: header.controlAccountId || null,
        lines: lines
          .filter((l) => l.accountId || l.accountCode)
          .map((l, i) => ({
            ...l,
            lineNo: i + 1,
            debit: docType === 'multi_credit' ? 0 : Number(l.debit) || 0,
            credit: docType === 'multi_debit' ? 0 : Number(l.credit) || 0,
          })),
      };
      const res = editingId
        ? await apiService.updateJournal(editingId, body)
        : await apiService.createJournal(body);
      setEditingId(res.data.id);
      setHeader((h) => ({
        ...h,
        docNo: res.data.docNo || h.docNo,
        postedJournalId: res.data.postedJournalId || null,
        status: res.data.status || h.status,
      }));
      toast.success(editingId ? `${label} updated` : `${label} created`);
      await load();
      return res.data;
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const post = async () => {
    if (header.postedJournalId) {
      toast.message('Already posted to statement');
      return;
    }
    setPosting(true);
    try {
      const saved = await save();
      if (!saved?.id) return;
      const res = await apiService.postJournal(saved.id);
      setHeader((h) => ({
        ...h,
        postedJournalId: res.data.postedJournalId,
        status: res.data.status || 'confirmed',
      }));
      toast.success('Posted to statement');
      await load();
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setPosting(false);
    }
  };

  const field = atlasSoField;

  const posted = Boolean(header.postedJournalId);
  const sumD = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const sumC = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);

  const appendLine = () => {
    const next = Math.max(0, ...lines.map((l) => l.lineNo)) + 1;
    setLines((prev) => [...prev, blankLine(next)]);
    return lines.length;
  };

  const linesArrowOpts = {
    isPosted: posted,
    leftmostDataField: 'accountId',
    onAppend: appendLine,
  };

  if (mode === 'form') {
    return (
      <div className="atlas-so-host">
      <div className="atlas-so-form">
        <div className="atlas-so-party-bar flex items-center gap-3 px-3 py-2">
          <span className="atlas-so-party-title">{isMulti ? 'Control' : 'GL'}</span>
          {isMulti ? (
            <div className="atlas-so-party-editor min-w-[240px] max-w-xl flex-1">
              <SelectBox
                dataSource={accountStore}
                value={header.controlAccountId || null}
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchTimeout={200}
                showClearButton
                placeholder="Select control account…"
                stylingMode="outlined"
                height={28}
                onValueChanged={(e) => {
                  const id = e.value || '';
                  setField('controlAccountId', id);
                  if (!id) {
                    setField('controlAccountCode', '');
                    setField('controlAccountName', '');
                    return;
                  }
                  void apiService.getAccount(String(id)).then((r) => {
                    setHeader((h) => ({
                      ...h,
                      controlAccountId: r.data.id,
                      controlAccountCode: r.data.code,
                      controlAccountName: r.data.name,
                    }));
                  });
                }}
              />
            </div>
          ) : (
            <span className="atlas-so-party-meta">General ledger</span>
          )}
          {isMulti ? (
            <span className="atlas-so-party-meta min-w-0 flex-1 truncate">
              {header.controlAccountCode}
              {header.controlAccountName ? ` — ${header.controlAccountName}` : ''}
            </span>
          ) : null}
        </div>

        <div className="atlas-so-header grid grid-cols-3 gap-x-4 gap-y-1 border-b border-slate-200 px-3 py-2">
          <div className="flex flex-col gap-1">
            <div className="atlas-so-section-label">Document</div>
            {field(
              'No',
              <TextBox
                value={header.docNo}
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('docNo', e.value || '')}
              />
            )}
            {field(
              'Date',
              <DateBox
                value={header.journalDate}
                height={24}
                displayFormat="dd/MM/yyyy"
                stylingMode="outlined"
                openOnFieldClick
                onValueChanged={(e) => setField('journalDate', e.value ? todayFrom(e.value) : '')}
              />
            )}
          </div>
          <div className="flex flex-col gap-1">
            <div className="atlas-so-section-label">Notes</div>
            {field(
              'Note',
              <TextBox
                value={header.note}
                height={24}
                stylingMode="outlined"
                onValueChanged={(e) => setField('note', e.value || '')}
              />
            )}
          </div>
          <div />
        </div>

        <div className="atlas-so-body px-1 py-1">
          <DataGrid
            dataSource={lines}
            keyExpr="lineNo"
            height="100%"
            showBorders
            columnAutoWidth={false}
            repaintChangesOnly
            keyboardNavigation={{ editOnKeyPress: true, enterKeyAction: 'moveFocus', enterKeyDirection: 'column' }}
            onEditorPreparing={(e) => {
              prepareLinesFilterEditors(e);
              attachLinesArrowOnEditorPreparing(e, linesArrowOpts);
            }}
            onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
            onRowUpdated={(e) => setLines((prev) => prev.map((l) => (l.lineNo === e.data.lineNo ? e.data : l)))}
            onRowInserted={(e) => {
              const next = Math.max(0, ...lines.map((l) => l.lineNo)) + 1;
              setLines((prev) => [...prev, { ...blankLine(next), ...e.data, lineNo: next }]);
            }}
            onRowRemoving={(e) => {
              if (!confirmLineDeleteIfNeeded(isGlLineEmpty(e.data))) {
                e.cancel = true;
              }
            }}
            onRowRemoved={(e) =>
              setLines((prev) => {
                const next = prev.filter((l) => l.lineNo !== e.data.lineNo);
                return next.length ? next : [blankLine(1)];
              })
            }
          >
            <AtlasSoLinesFilter />
            <Editing
              mode="cell"
              allowUpdating={!posted}
              allowAdding={false}
              allowDeleting={!posted}
              useIcons
              confirmDelete={false}
              newRowPosition="last"
            />
            <Column dataField="accountCode" caption="Code" width={100} allowEditing={false} />
            <Column
              dataField="accountId"
              caption="Account"
              minWidth={220}
              headerCellRender={() =>
                atlasSoAddLineHeader('Account', () => void appendLine(), {
                  disabled: posted,
                  title: 'Add line',
                })
              }
              calculateDisplayValue={(r: any) =>
                r.accountCode ? `${r.accountCode}${r.accountName ? ` — ${r.accountName}` : ''}` : ''
              }
              editCellRender={(cell) => (
                <SelectBox
                  dataSource={accountStore}
                  value={cell.data.accountId || null}
                  valueExpr="id"
                  displayExpr={accountDisplay}
                  searchEnabled
                  searchTimeout={200}
                  height={24}
                  stylingMode="outlined"
                  onValueChanged={(e) => {
                    void (async () => {
                      const id = e.value || '';
                      cell.setValue(id);
                      if (!id) {
                        cell.data.accountCode = '';
                        cell.data.accountName = '';
                        return;
                      }
                      const a = (await apiService.getAccount(String(id))).data;
                      cell.data.accountId = a.id;
                      cell.data.accountCode = a.code;
                      cell.data.accountName = a.name;
                      cell.component.cellValue(cell.rowIndex, 'accountCode', a.code);
                    })();
                  }}
                />
              )}
            />
            {docType !== 'multi_credit' ? (
              <Column dataField="debit" caption="Debit" dataType="number" width={96} format="#,##0.00" />
            ) : null}
            {docType !== 'multi_debit' ? (
              <Column dataField="credit" caption="Credit" dataType="number" width={96} format="#,##0.00" />
            ) : null}
            <Column dataField="note" caption="Note" minWidth={140} />
          </DataGrid>
        </div>

        <div className="atlas-so-footer flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={cn(
                  'atlas-so-footer-status rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                  posted ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200/80 text-slate-700'
                )}
              >
                {posted ? 'Posted' : header.status || 'draft'}
              </span>
              <span className="atlas-so-footer-doc text-[12px] font-semibold text-brand-ink">{label}</span>
              <button
                type="button"
                disabled={saving || posting || posted}
                onClick={() => void save()}
                className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save All'}
              </button>
              <button
                type="button"
                disabled={saving || posting || posted}
                onClick={() => void post()}
                className="rounded bg-brand-steel px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-ink disabled:opacity-50"
              >
                {posting ? 'Posting…' : posted ? 'Posted' : 'Post to Statement'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('list');
                  setEditingId(null);
                }}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-brand-ink hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
          <div className="atlas-so-totals grid w-[220px] grid-cols-[1fr_auto] gap-x-2 gap-y-0.5">
            <span className="font-semibold text-brand-ink">Debit</span>
            <span className="text-right tabular-nums">{sumD.toFixed(3)}</span>
            <span className="font-semibold text-brand-ink">Credit</span>
            <span className="text-right tabular-nums">{sumC.toFixed(3)}</span>
            <span className="font-bold text-brand-ink">Diff</span>
            <span
              className={cn(
                'text-right font-bold tabular-nums',
                Math.abs(sumD - sumC) > 0.001 && !isMulti ? 'text-red-600' : ''
              )}
            >
              {(sumD - sumC).toFixed(3)}
              {isMulti ? ' +ctrl' : ''}
            </span>
          </div>
        </div>
      </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      <div className={cn('min-h-0 flex-1', !layoutReady && 'opacity-0')}>
        {layoutReady ? (
          <DataGrid
            ref={gridRef}
            {...erpGridProps}
            dataSource={rows}
            keyExpr="id"
            height="100%"
            onRowDblClick={(e) => void openEdit(e.data)}
            onContentReady={(e) => applyPinToGrid(e.component)}
            onExporting={(e) => void onErpGridExporting(e, `journals-${docType}`)}
          >
            <ErpGridChrome
              storageKey={storageKey}
              defaultPageSize={50}
              pageSizes={[25, 50, 100, 200, 500]}
              searchPlaceholder={`Search ${label}…`}
              stateStoringProps={stateStoringProps}
            />
            <Selection mode="single" />
            <Toolbar>
              <GridItem name="searchPanel" />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'plus', text: 'New', onClick: openNew }}
              />
              <GridItem widget="dxButton" location="after" options={saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinToolbarOptions} />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'refresh', onClick: () => void load() }}
              />
            </Toolbar>
            <Column dataField="docNo" caption="No" width={120} />
            <Column dataField="journalDate" caption="Date" dataType="date" width={100} />
            <Column dataField="status" caption="Status" width={90} />
            <Column dataField="controlAccountCode" caption="Control" width={110} />
            <Column dataField="note" caption="Note" />
            <Column type="buttons" width={88} fixed={pinned} fixedPosition="right" caption="Actions">
              <GridButton icon="edit" hint="Edit" onClick={(e) => void openEdit(e.row?.data)} />
              <GridButton
                icon="trash"
                hint="Delete"
                onClick={async (e) => {
                  try {
                    await apiService.deleteJournal(e.row?.data?.id);
                    toast.success('Deleted');
                    await load();
                  } catch (err: any) {
                    toast.error(err.message || 'Delete failed');
                  }
                }}
              />
            </Column>
          </DataGrid>
        ) : (
          <div className="min-h-0 flex-1" />
        )}
      </div>
    </div>
  );
}
