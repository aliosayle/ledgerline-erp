import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, {
  Column,
  Editing,
  Lookup,
  Selection,
  Toolbar,
  Item as GridItem,
  Button as GridButton,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import TextBox from 'devextreme-react/text-box';
import TextArea from 'devextreme-react/text-area';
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
  glAccountLookupDisplayExpr,
  glLineDisplayValue,
  lineDeleteCancelFlag,
  handleLinesArrowKey,
  isGlLineEmpty,
  normalizeAccountId,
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
import { useAuth } from '../../contexts/AuthContext';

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
  documentId = null,
}: {
  docType: JournalDocType;
  controlAccountId?: string;
  controlAccountCode?: string;
  controlAccountName?: string;
  /** Open on blank New form (sidebar document ops). */
  startNew?: boolean;
  /** Open this document in form mode (Journals list → Details). */
  documentId?: string | null;
}) {
  const { hasAnyPermission } = useAuth();
  const canCreate = hasAnyPermission(['journals:create'] as any);
  const canEdit = hasAnyPermission(['journals:edit'] as any);
  const canDelete = hasAnyPermission(['journals:delete'] as any);
  const canPost = hasAnyPermission(['journals:post'] as any);
  const label = LABELS[docType];
  const isMulti = docType === 'multi_credit' || docType === 'multi_debit';
  const storageKey = `ledgerline-journals-${docType}-grid-v1`;
  const [rows, setRows] = useState<any[]>([]);
  const [mode, setMode] = useState<'list' | 'form'>(
    documentId || startNew ? 'form' : 'list'
  );
  const [editingId, setEditingId] = useState<string | null>(documentId || null);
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
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const accountCacheRef = useRef(new Map<string, Account>());

  const {
    layoutReady,
    pinned,
    togglePinned,
    applyPinToGrid,
    stateStoringProps,
    saveToolbarOptions,
    resetToolbarOptions,
  } = useErpGridLayout(storageKey, gridRef, true);

  const rememberAccounts = useCallback((rows: Account[]) => {
    for (const a of rows) {
      if (a?.id) accountCacheRef.current.set(String(a.id), a);
    }
  }, []);

  const syncLine = useCallback((lineNo: number, patch: Partial<ReturnType<typeof blankLine>>) => {
    setLines((prev) => {
      const next = prev.map((l) => (l.lineNo === lineNo ? { ...l, ...patch } : l));
      linesRef.current = next;
      return next;
    });
  }, []);

  const applyAccountToLine = useCallback(
    (rowData: Record<string, unknown>, accountValue: unknown) => {
      const id = normalizeAccountId(accountValue);
      const lineNo = Number(rowData.lineNo) || 0;
      rowData.accountId = id;
      if (!id) {
        rowData.accountCode = '';
        rowData.accountName = '';
        if (lineNo) syncLine(lineNo, { accountId: '', accountCode: '', accountName: '' });
        return;
      }

      const fromObj =
        accountValue && typeof accountValue === 'object'
          ? (accountValue as Account)
          : undefined;
      const cached = accountCacheRef.current.get(id) || fromObj;
      if (cached?.code) {
        rowData.accountCode = cached.code || '';
        rowData.accountName = cached.name || '';
        if (cached.id) accountCacheRef.current.set(String(cached.id), cached);
      }

      if (lineNo) {
        syncLine(lineNo, {
          accountId: id,
          accountCode: String(rowData.accountCode || ''),
          accountName: String(rowData.accountName || ''),
        });
      }

      if (cached?.code) return;
      void apiService.getAccount(id).then((r) => {
        const a = r.data as Account;
        if (!a?.id) return;
        accountCacheRef.current.set(String(a.id), a);
        setLines((prev) => {
          const next = prev.map((l) =>
            l.accountId === id || (lineNo && l.lineNo === lineNo)
              ? { ...l, accountId: a.id, accountCode: a.code || '', accountName: a.name || '' }
              : l
          );
          linesRef.current = next;
          return next;
        });
      });
    },
    [syncLine]
  );

  const accountStore = useMemo(
    () =>
      new CustomStore({
        key: 'id',
        useDefaultSearch: false,
        byKey: async (key: string) => {
          const id = String(key || '').trim();
          const cached = accountCacheRef.current.get(id);
          if (cached) return cached;
          const res = await apiService.getAccount(id);
          if (res.data?.id) accountCacheRef.current.set(String(res.data.id), res.data);
          return res.data;
        },
        load: async (opts) => {
          const q = String(opts.searchValue ?? '').trim();
          const rows = (
            await apiService.searchAccounts(q, {
              limit: 40,
              postableOnly: true,
              scope: 'transact',
            })
          ).data;
          rememberAccounts(rows || []);
          return rows;
        },
      }),
    [rememberAccounts]
  );

  const accountDisplay = useCallback(
    (a: Account | string | null | undefined) => glAccountLookupDisplayExpr(a, accountCacheRef.current),
    []
  );

  const load = useCallback(async () => {
    try {
      const res = await apiService.getJournals({ docType, limit: 500 });
      setRows(res.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  }, [docType]);

  useEffect(() => {
    if (documentId) {
      setEditingId(documentId);
      setMode('form');
    } else {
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
        const blank = [blankLine(1)];
        linesRef.current = blank;
        setLines(blank);
      }
    }
    void load();
  }, [load, docType, controlAccountId, controlAccountCode, controlAccountName, startNew, documentId]);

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
    const blank = [blankLine(1)];
    linesRef.current = blank;
    setLines(blank);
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
      const nextLines = (j.lines || []).length ? j.lines : [blankLine(1)];
      for (const l of nextLines) {
        if (l?.accountId) {
          accountCacheRef.current.set(String(l.accountId), {
            id: String(l.accountId),
            code: l.accountCode || '',
            name: l.accountName || '',
          } as Account);
        }
      }
      linesRef.current = nextLines;
      setLines(nextLines);
      setMode('form');
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  };

  useEffect(() => {
    if (!documentId) return;
    void openEdit({ id: documentId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  const setField = <K extends keyof typeof header>(key: K, value: (typeof header)[K]) => {
    setHeader((h) => ({ ...h, [key]: value }));
  };

  /** Save + post to statement in one action (no separate Post button). */
  const save = async () => {
    if (header.postedJournalId) {
      toast.message('Already posted to statement');
      return null;
    }
    setSaving(true);
    setPosting(true);
    try {
      const body = {
        docType,
        entryMode: docType,
        docNo: header.docNo || null,
        journalDate: header.journalDate,
        note: header.note || null,
        controlAccountId: header.controlAccountId || null,
        lines: linesRef.current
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
      let saved = res.data;
      setHeader((h) => ({
        ...h,
        docNo: saved.docNo || h.docNo,
        postedJournalId: saved.postedJournalId || null,
        status: saved.status || h.status,
      }));
      if (!saved.postedJournalId) {
        const postedRes = await apiService.postJournal(saved.id);
        saved = postedRes.data;
        setHeader((h) => ({
          ...h,
          postedJournalId: saved.postedJournalId,
          status: saved.status || 'confirmed',
        }));
      }
      toast.success(`${label} saved and posted to statement`);
      await load();
      return saved;
    } catch (e: any) {
      toast.error(e.message || 'Save failed');
      return null;
    } finally {
      setSaving(false);
      setPosting(false);
    }
  };

  const field = atlasSoField;

  const posted = Boolean(header.postedJournalId);
  const sumD = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const sumC = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);

  const appendLine = () => {
    const cur = linesRef.current;
    const nextNo = Math.max(0, ...cur.map((l) => l.lineNo)) + 1;
    const newIndex = cur.length;
    const next = [...cur, blankLine(nextNo)];
    linesRef.current = next;
    setLines(next);
    return newIndex;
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
        <div className="atlas-so-header grid grid-cols-3 gap-x-4 gap-y-1 border-b border-slate-200 px-3 py-2">
          <div className="flex flex-col gap-0.5">
            <div className="atlas-so-section-label">Document</div>
            {isMulti
              ? field(
                  'Control',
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
                    height={24}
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
                )
              : null}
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
          <div className="flex flex-col gap-0.5">
            <div className="atlas-so-section-label">{isMulti ? 'Control party' : 'Ledger'}</div>
            {isMulti ? (
              field(
                'Name',
                <TextBox
                  value={
                    header.controlAccountCode
                      ? `${header.controlAccountCode}${header.controlAccountName ? ` — ${header.controlAccountName}` : ''}`
                      : ''
                  }
                  height={24}
                  stylingMode="outlined"
                  readOnly
                />
              )
            ) : (
              field(
                'Type',
                <TextBox value="General ledger" height={24} stylingMode="outlined" readOnly />
              )
            )}
          </div>
          <div />
        </div>

        <div className="atlas-so-body">
          <DataGrid
            dataSource={lines}
            keyExpr="lineNo"
            height="100%"
            width="100%"
            showBorders
            columnAutoWidth={false}
            repaintChangesOnly
            keyboardNavigation={{ editOnKeyPress: true, enterKeyAction: 'moveFocus', enterKeyDirection: 'column' }}
            onEditorPreparing={(e) => {
              prepareLinesFilterEditors(e);
              attachLinesArrowOnEditorPreparing(e, linesArrowOpts);
            }}
            onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
            onRowUpdated={(e) => {
              setLines((prev) => {
                const next = prev.map((l) => (l.lineNo === e.data.lineNo ? e.data : l));
                linesRef.current = next;
                return next;
              });
            }}
            onRowInserted={(e) => {
              const nextNo = Math.max(0, ...linesRef.current.map((l) => l.lineNo)) + 1;
              setLines((prev) => {
                const next = [...prev, { ...blankLine(nextNo), ...e.data, lineNo: nextNo }];
                linesRef.current = next;
                return next;
              });
            }}
            onRowRemoving={(e) => {
              e.cancel = lineDeleteCancelFlag(isGlLineEmpty(e.data));
            }}
            onRowRemoved={(e) =>
              setLines((prev) => {
                const next = prev.filter((l) => l.lineNo !== e.data.lineNo);
                const out = next.length ? next : [blankLine(1)];
                linesRef.current = out;
                return out;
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
              selectTextOnEditStart={false}
            />
            <Column
              dataField="accountId"
              caption="Account"
              minWidth={240}
              calculateDisplayValue={glLineDisplayValue}
              selectedFilterOperation="contains"
              filterOperations={['contains', 'startswith', '=']}
              calculateFilterExpression={(filterValue: string, selectedFilterOperation?: string) => {
                if (filterValue == null || filterValue === '') return null;
                const op = selectedFilterOperation || 'contains';
                return [
                  ['accountCode', op, filterValue],
                  'or',
                  ['accountName', op, filterValue],
                ];
              }}
              headerCellRender={() =>
                atlasSoAddLineHeader('Account', () => void appendLine(), {
                  disabled: posted,
                  title: 'Add line',
                })
              }
              setCellValue={(rowData, value) =>
                applyAccountToLine(rowData as Record<string, unknown>, value)
              }
            >
              <Lookup
                dataSource={accountStore}
                valueExpr="id"
                displayExpr={accountDisplay}
                searchEnabled
                searchExpr={['code', 'name']}
                showClearButton
                allowClearing
              />
            </Column>
            <Column dataField="accountCode" caption="Code" visible={false} allowEditing={false} />
            <Column dataField="accountName" caption="Name" visible={false} allowEditing={false} />
            {docType !== 'multi_credit' ? (
              <Column dataField="debit" caption="Debit" dataType="number" width={96} format="#,##0.00" />
            ) : null}
            {docType !== 'multi_debit' ? (
              <Column dataField="credit" caption="Credit" dataType="number" width={96} format="#,##0.00" />
            ) : null}
            <Column dataField="note" caption="Note" minWidth={140} />
          </DataGrid>
        </div>

        <div className="atlas-so-footer atlas-so-footer-dense">
          <div className="atlas-so-footer-note">
            <label className="atlas-so-footer-note-field">
              <span className="atlas-so-footer-note-label">Note:</span>
              <TextArea
                value={header.note}
                height={44}
                minHeight={44}
                stylingMode="outlined"
                autoResizeEnabled={false}
                onValueChanged={(e) => setField('note', e.value || '')}
              />
            </label>
          </div>
          <div className="atlas-so-footer-mid">
            <span
              className={cn(
                'atlas-so-footer-status rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                posted ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200/80 text-slate-700'
              )}
            >
              {posted ? 'Posted' : header.status || 'draft'}
            </span>
            <span className="atlas-so-footer-doc text-[12px] font-semibold text-brand-ink">{label}</span>
            {header.controlAccountCode ? (
              <span className="max-w-[140px] truncate text-[11px] text-slate-600">{header.controlAccountCode}</span>
            ) : null}
          </div>
          <div className="atlas-so-footer-cluster">
            <div className="atlas-so-footer-buttons">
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
              {(() => {
                const isNew = !editingId;
                const canSave =
                  !posted && (isNew ? canCreate : canEdit) && canPost;
                if (!canSave && !posted) return null;
                return (
                  <button
                    type="button"
                    disabled={saving || posting || posted || !canSave}
                    onClick={() => void save()}
                    className="rounded bg-brand-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-steel disabled:opacity-50"
                    title="Save and post to account statement"
                  >
                    {saving || posting ? 'Saving…' : posted ? 'Posted' : 'Save'}
                  </button>
                );
              })()}
            </div>
            <div className="atlas-so-totals atlas-so-totals-table">
              <span className="k">Debit</span>
              <span className="tabular-nums v">{sumD.toFixed(3)}</span>
              <span className="k">Credit</span>
              <span className="tabular-nums v">{sumC.toFixed(3)}</span>
              <span className="k net">Diff</span>
              <span
                className={cn(
                  'tabular-nums v net',
                  Math.abs(sumD - sumC) > 0.001 && !isMulti ? 'text-red-600' : ''
                )}
              >
                {(sumD - sumC).toFixed(3)}
                {isMulti ? ' +c' : ''}
              </span>
            </div>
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
              {canCreate ? (
                <GridItem
                  widget="dxButton"
                  location="after"
                  options={{ icon: 'plus', text: 'New', onClick: openNew }}
                />
              ) : null}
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
              {canDelete ? (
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
              ) : null}
            </Column>
          </DataGrid>
        ) : (
          <div className="min-h-0 flex-1" />
        )}
      </div>
    </div>
  );
}
