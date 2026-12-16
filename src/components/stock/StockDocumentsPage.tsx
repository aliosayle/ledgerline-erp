import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DataGrid, { Column, Editing, Lookup, Toolbar, Item as GridItem } from 'devextreme-react/data-grid';
import { Button } from 'devextreme-react/button';
import { DateBox } from 'devextreme-react/date-box';
import { SelectBox } from 'devextreme-react/select-box';
import { TextBox } from 'devextreme-react/text-box';
import { toast } from 'sonner';
import CustomStore from 'devextreme/data/custom_store';
import apiService from '../../services/apiService';
import type { StockItem } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { earliestCreateDate, getUserTimeWindow } from '../../lib/timeWindows';
import {
  attachLinesArrowOnEditorPreparing,
  handleLinesArrowKey,
  isStockLineEmpty,
  lineDeleteCancelFlag,
  formatStockItemLabel,
  normalizeStockCode,
  stockLookupDisplayExpr,
} from '../../lib/atlasSoForm';
import { newClientId } from '../../lib/utils';

function siteLookupStore() {
  return new CustomStore({
    key: 'code',
    useDefaultSearch: false,
    byKey: async (key: string) => {
      const code = String(key || '').trim();
      if (!code) return { id: '', code: '', name: '' };
      const rows = (await apiService.searchSites(code, 20)).data || [];
      return rows.find((r) => r.code === code) || rows[0] || { id: code, code, name: code };
    },
    load: async (opts) => {
      const q = String(opts.searchValue ?? '').trim();
      return (await apiService.searchSites(q, 80)).data || [];
    },
  });
}

function siteDisplay(s: { code?: string; name?: string; id?: string } | string | null | undefined) {
  if (!s) return '';
  if (typeof s === 'string') return s;
  const name = String(s.name || '').trim();
  const code = String(s.code || s.id || '').trim();
  if (name && code && name !== code) return name;
  return name || code;
}

export type StockDocType =
  | 'stock_adjust_in'
  | 'stock_adjust_out'
  | 'stock_opening'
  | 'stock_transfer';

const LABELS: Record<StockDocType, string> = {
  stock_adjust_in: 'Adjust In',
  stock_adjust_out: 'Adjust Out',
  stock_opening: 'Opening Qty',
  stock_transfer: 'Transfer',
};

type Line = { id: string; itemCode: string; description?: string | null; qty: number };

function newLine(): Line {
  return { id: newClientId(), itemCode: '', description: '', qty: 0 };
}

type Props = { docType: StockDocType; startNew?: boolean };

export function StockDocumentsPage({ docType }: Props) {
  const { user } = useAuth();
  const minDocDate = earliestCreateDate(getUserTimeWindow(user, 'stock').createBackdateDays);
  const [docDate, setDocDate] = useState<Date>(new Date());
  const [siteFrom, setSiteFrom] = useState('');
  const [siteTo, setSiteTo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const [saving, setSaving] = useState(false);
  const stockCacheRef = useRef(new Map<string, StockItem>());

  const appendLine = useCallback(() => {
    const cur = linesRef.current;
    const newIndex = cur.length;
    const next = [...cur, newLine()];
    linesRef.current = next;
    setLines(next);
    return newIndex;
  }, []);

  const linesArrowOpts = useMemo(
    () => ({
      leftmostDataField: 'itemCode',
      lookupDataFields: ['itemCode'],
      onAppend: appendLine,
    }),
    [appendLine]
  );

  const stockDisplay = useCallback(
    (s: StockItem | string | null | undefined) => stockLookupDisplayExpr(s, stockCacheRef.current),
    []
  );

  const stockStore = useMemo(
    () =>
      new CustomStore({
        key: 'itemCode',
        byKey: async (key) => {
          const code = normalizeStockCode(key);
          if (!code) return { itemCode: '' };
          const cached = stockCacheRef.current.get(code);
          if (cached) return cached;
          const res = await apiService.getStockItemByCode(code);
          const item = res.data as StockItem;
          if (item?.itemCode) stockCacheRef.current.set(item.itemCode, item);
          return item;
        },
        load: async (opts) => {
          const q = String((opts as any)?.searchValue || '').trim();
          const res = await apiService.searchStockItems(q, { limit: 200 });
          const rows = (res.data || []) as StockItem[];
          for (const s of rows) if (s?.itemCode) stockCacheRef.current.set(s.itemCode, s);
          return rows;
        },
      }),
    []
  );

  const siteStore = useMemo(() => siteLookupStore(), []);

  const resetNew = useCallback(() => {
    setDocDate(new Date());
    setSiteFrom('');
    setSiteTo('');
    setNote('');
    const next = [newLine()];
    linesRef.current = next;
    setLines(next);
  }, []);

  useEffect(() => {
    resetNew();
  }, [docType, resetNew]);

  const buildPayload = () => ({
    docType,
    docDate: docDate?.toISOString?.() || new Date().toISOString(),
    siteFrom: siteFrom || null,
    siteTo: siteTo || null,
    note: note || null,
    lines: lines
      .filter((l) => String(l.itemCode || '').trim() && Number(l.qty) > 0)
      .map((l) => ({
        itemCode: normalizeStockCode(l.itemCode),
        description: l.description || null,
        qty: Number(l.qty) || 0,
      })),
  });

  const post = async () => {
    const payload = buildPayload();
    if (!payload.lines.length) {
      toast.error('Add at least one line with qty');
      return;
    }
    if (docType === 'stock_transfer' && (!payload.siteFrom || !payload.siteTo)) {
      toast.error('Transfer needs site From and To');
      return;
    }
    setSaving(true);
    try {
      const created = await apiService.createStockDocument(payload);
      await apiService.postStockDocument(created.data.id);
      toast.success(`${LABELS[docType]} posted`);
      resetNew();
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="text-sm font-medium text-slate-700">{LABELS[docType]}</div>
        <div className="w-40">
          <div className="mb-1 text-xs text-slate-500">Date</div>
          <DateBox
            value={docDate}
            min={minDocDate || undefined}
            onValueChanged={(e) => setDocDate((e.value as Date) || new Date())}
          />
        </div>
        {(docType === 'stock_transfer' ||
          docType === 'stock_adjust_in' ||
          docType === 'stock_adjust_out' ||
          docType === 'stock_opening') && (
          <>
            <div className="w-44">
              <div className="mb-1 text-xs text-slate-500">From Site</div>
              <SelectBox
                dataSource={siteStore}
                value={siteFrom || null}
                valueExpr="code"
                displayExpr={siteDisplay}
                searchEnabled
                showClearButton
                stylingMode="outlined"
                height={28}
                onValueChanged={(e) => setSiteFrom(String(e.value || ''))}
              />
            </div>
            {docType === 'stock_transfer' ? (
              <div className="w-44">
                <div className="mb-1 text-xs text-slate-500">To Site</div>
                <SelectBox
                  dataSource={siteStore}
                  value={siteTo || null}
                  valueExpr="code"
                  displayExpr={siteDisplay}
                  searchEnabled
                  showClearButton
                  stylingMode="outlined"
                  height={28}
                  onValueChanged={(e) => setSiteTo(String(e.value || ''))}
                />
              </div>
            ) : null}
          </>
        )}
        <div className="min-w-[200px] flex-1">
          <div className="mb-1 text-xs text-slate-500">Note</div>
          <TextBox value={note} onValueChanged={(e) => setNote(String(e.value || ''))} />
        </div>
        <Button text="Post" type="success" disabled={saving} onClick={() => void post()} />
        <Button text="Clear" stylingMode="outlined" onClick={resetNew} />
      </div>

      <div className="atlas-stock-doc-lines min-h-0 flex-1">
        <DataGrid
          dataSource={lines}
          keyExpr="id"
          height="100%"
          showBorders
          keyboardNavigation={{
            editOnKeyPress: true,
            enterKeyAction: 'moveFocus',
            enterKeyDirection: 'row',
          }}
          onEditorPreparing={(e) => attachLinesArrowOnEditorPreparing(e, linesArrowOpts)}
          onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
          onInitNewRow={(e) => {
            e.data.id = newClientId();
            e.data.itemCode = '';
            e.data.qty = 0;
          }}
          onRowInserted={(e) => {
            setLines((prev) => {
              const next = [...prev, e.data as Line];
              linesRef.current = next;
              return next;
            });
          }}
          onRowUpdated={(e) =>
            setLines((prev) => {
              const next = prev.map((l) => (l.id === (e.data as Line).id ? (e.data as Line) : l));
              linesRef.current = next;
              return next;
            })
          }
          onRowRemoving={(e) => {
            e.cancel = lineDeleteCancelFlag(isStockLineEmpty(e.data as Line));
          }}
          onRowRemoved={(e) => {
            setLines((prev) => {
              const next = prev.filter((l) => l.id !== (e.data as Line).id);
              const out = next.length ? next : [newLine()];
              linesRef.current = out;
              return out;
            });
          }}
        >
          <Editing
            mode="cell"
            allowUpdating
            allowAdding
            allowDeleting
            useIcons
            confirmDelete={false}
            newRowPosition="last"
          />
          <Toolbar>
            <GridItem name="addRowButton" />
          </Toolbar>
          <Column
            dataField="itemCode"
            caption="ITEM"
            minWidth={220}
            calculateDisplayValue={(rowData: Line) => {
              const code = String(rowData?.itemCode || '').trim();
              if (!code) return '';
              const cached = stockCacheRef.current.get(code);
              return formatStockItemLabel(
                code,
                rowData?.description || cached?.description || null
              );
            }}
            setCellValue={(rowData: Line, value) => {
              const code = normalizeStockCode(value);
              rowData.itemCode = code;
              const cached = stockCacheRef.current.get(code);
              if (cached) rowData.description = cached.description;
            }}
          >
            <Lookup
              dataSource={stockStore}
              valueExpr="itemCode"
              displayExpr={stockDisplay}
              searchEnabled
              searchExpr={['itemCode', 'description', 'description2']}
            />
          </Column>
          <Column dataField="description" caption="Description" visible={false} allowEditing={false} />
          <Column dataField="qty" caption="Qty" dataType="number" width={120} />
        </DataGrid>
      </div>
    </div>
  );
}
