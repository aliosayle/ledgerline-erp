import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import DataGrid, { Column, Editing, Lookup, Toolbar, Item as GridItem } from 'devextreme-react/data-grid';
import { Button } from 'devextreme-react/button';
import { CheckBox } from 'devextreme-react/check-box';
import { DateBox } from 'devextreme-react/date-box';
import { NumberBox } from 'devextreme-react/number-box';
import { TextBox } from 'devextreme-react/text-box';
import { toast } from 'sonner';
import CustomStore from 'devextreme/data/custom_store';
import { X } from 'lucide-react';
import apiService from '../../services/apiService';
import type { StockItem } from '../../types';
import {
  attachLinesArrowOnEditorPreparing,
  handleLinesArrowKey,
  isStockLineEmpty,
  lineDeleteCancelFlag,
  normalizeStockCode,
  stockLineDisplayValue,
  stockLookupDisplayExpr,
} from '../../lib/atlasSoForm';
import { cn } from '../../lib/utils';
import type { StockDocType } from './StockDocumentsPage';

const LABELS: Record<StockDocType, string> = {
  stock_adjust_in: 'Adjust In',
  stock_adjust_out: 'Adjust Out',
  stock_opening: 'Opening Qty',
  stock_transfer: 'Transfer',
};

type Line = {
  id: string;
  lineNo: number;
  itemCode: string;
  description?: string | null;
  qty: number;
  frac: number;
  pack: number;
  price: number;
  type: string;
  warehouse: string;
  total: number;
  onHand: number;
  toSite: string;
  diff: number;
};

function blankLine(n: number): Line {
  return {
    id: crypto.randomUUID(),
    lineNo: n,
    itemCode: '',
    description: '',
    qty: 0,
    frac: 0,
    pack: 1,
    price: 0,
    type: '',
    warehouse: '',
    total: 0,
    onHand: 0,
    toSite: '',
    diff: 0,
  };
}

function recalc(line: Line): Line {
  const qty = Number(line.qty) || 0;
  const frac = Number(line.frac) || 0;
  const pack = Number(line.pack) || 1;
  const price = Number(line.price) || 0;
  const totalQty = qty * pack + frac;
  const total = Math.round(totalQty * price * 10000) / 10000;
  const onHand = Number(line.onHand) || 0;
  const diff = Math.round((onHand - totalQty) * 10000) / 10000;
  return { ...line, total, diff };
}

type Header = {
  autoNo: string;
  refNo: string;
  docDate: Date;
  job: string;
  department: string;
  currency: string;
  contact: string;
  siteFrom: string;
  priceCat: string;
  pendingIn: boolean;
  accName: string;
  invAcc: string;
  transaction: string;
  carNo: string;
  type: string;
  note: string;
};

const emptyHeader = (): Header => ({
  autoNo: '',
  refNo: '',
  docDate: new Date(),
  job: '',
  department: '',
  currency: 'US',
  contact: '',
  siteFrom: '',
  priceCat: '',
  pendingIn: false,
  accName: 'GENERAL STOCK',
  invAcc: '',
  transaction: 'ALL',
  carNo: '',
  type: '',
  note: '',
});

type Props = {
  docType: StockDocType;
  open: boolean;
  onClose: () => void;
  onPosted?: () => void;
};

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('flex min-w-0 items-center gap-1.5 text-[11px] text-slate-600', className)}>
      <span className="w-[72px] shrink-0 text-right font-medium leading-none text-slate-500">{label}</span>
      <div className="min-w-0 flex-1 [&_.dx-texteditor]:w-full [&_.dx-texteditor]:max-w-none">{children}</div>
    </label>
  );
}

export function StockOpModal({ docType, open, onClose, onPosted }: Props) {
  const [header, setHeader] = useState<Header>(emptyHeader);
  const [siteTo, setSiteTo] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine(1)]);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const [saving, setSaving] = useState(false);
  const stockCacheRef = useRef(new Map<string, StockItem>());
  const dragRef = useRef<{ ox: number; oy: number; x: number; y: number } | null>(null);
  const [pos, setPos] = useState({ x: 80, y: 48 });

  const label = LABELS[docType];
  const isTransfer = docType === 'stock_transfer';

  const reset = useCallback(() => {
    setHeader(emptyHeader());
    setSiteTo('');
    const next = [blankLine(1)];
    linesRef.current = next;
    setLines(next);
  }, []);

  const appendLine = useCallback(() => {
    const cur = linesRef.current;
    const nextNo = Math.max(0, ...cur.map((l) => l.lineNo)) + 1;
    const newIndex = cur.length;
    const next = [...cur, blankLine(nextNo)];
    linesRef.current = next;
    setLines(next);
    return newIndex;
  }, []);

  const linesArrowOpts = useMemo(
    () => ({
      leftmostDataField: 'itemCode',
      onAppend: appendLine,
    }),
    [appendLine]
  );

  useEffect(() => {
    if (open) {
      reset();
      setPos({ x: 48, y: 36 });
    }
  }, [open, docType, reset]);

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

  const net = useMemo(
    () => lines.reduce((s, l) => s + (Number(recalc(l).total) || 0), 0),
    [lines]
  );

  const setH = <K extends keyof Header>(key: K, value: Header[K]) =>
    setHeader((h) => ({ ...h, [key]: value }));

  const onTitleDown = (e: ReactMouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragRef.current = { ox: e.clientX, oy: e.clientY, x: pos.x, y: pos.y };
    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setPos({
        x: Math.max(8, d.x + (ev.clientX - d.ox)),
        y: Math.max(8, d.y + (ev.clientY - d.oy)),
      });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const applyItem = (rowData: Line, value: unknown) => {
    const code = normalizeStockCode(value);
    rowData.itemCode = code;
    const cached = stockCacheRef.current.get(code);
    if (cached) {
      rowData.description = cached.description;
      rowData.price = Number(cached.price) || 0;
      rowData.onHand = Number(cached.qty) || 0;
      rowData.pack = Number(cached.pack) || 1;
      rowData.warehouse = cached.warehouse || rowData.warehouse || '';
    }
    const next = recalc(rowData);
    Object.assign(rowData, next);
  };

  const post = async () => {
    const payloadLines = lines
      .map(recalc)
      .filter((l) => String(l.itemCode || '').trim() && (Number(l.qty) * (Number(l.pack) || 1) + Number(l.frac) || 0) > 0)
      .map((l) => ({
        itemCode: normalizeStockCode(l.itemCode),
        description: l.description || null,
        qty: Number(l.qty) * (Number(l.pack) || 1) + (Number(l.frac) || 0),
        warehouse: l.warehouse || null,
        note: l.type || null,
      }));
    if (!payloadLines.length) {
      toast.error('Add at least one line with qty');
      return;
    }
    if (isTransfer && (!header.siteFrom.trim() || !siteTo.trim())) {
      toast.error('Transfer needs From Site and To');
      return;
    }
    const stubBits = [
      header.job && `Job=${header.job}`,
      header.department && `Depart=${header.department}`,
      header.currency && `Curr=${header.currency}`,
      header.contact && `Contact=${header.contact}`,
      header.priceCat && `PriceCat=${header.priceCat}`,
      header.carNo && `Car=${header.carNo}`,
      header.type && `Type=${header.type}`,
      header.pendingIn && 'PendingIn',
      header.note,
    ]
      .filter(Boolean)
      .join(' · ');

    setSaving(true);
    try {
      const created = await apiService.createStockDocument({
        docType,
        docNo: header.autoNo && header.autoNo !== '(on save)' ? header.autoNo : null,
        docDate: header.docDate?.toISOString?.() || new Date().toISOString(),
        siteFrom: header.siteFrom || null,
        siteTo: isTransfer ? siteTo || null : null,
        note: stubBits || null,
        lines: payloadLines,
      });
      const posted = await apiService.postStockDocument(created.data.id);
      setH('autoNo', posted.data?.docNo || created.data?.docNo || '');
      toast.success(`${label} posted${posted.data?.postedJournalId ? ` · GL #${posted.data.postedJournalId}` : ''}`);
      onPosted?.();
      onClose();
      reset();
    } catch (e: any) {
      toast.error(e.message || 'Post failed');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  // Dense Minerva-like header — tall enough that “(on save)” never clips.
  const editorH = 24;
  const editorWidth = '100%';

  return (
    <div className="pointer-events-none absolute inset-0 z-40 overflow-hidden">
      <div
        className="atlas-stock-op-modal pointer-events-auto absolute flex w-[min(1400px,calc(100%-8px))] flex-col overflow-hidden rounded-md border border-slate-300 bg-white shadow-2xl"
        style={{
          left: pos.x,
          top: pos.y,
          height: 'min(820px, calc(100% - 16px))',
          maxHeight: 'calc(100% - 8px)',
        }}
        role="dialog"
        aria-label={label}
      >
        <div
          className="flex cursor-move items-center justify-between border-b border-slate-200 bg-gradient-to-r from-brand-ink to-slate-700 px-3 py-1.5 text-white select-none"
          onMouseDown={onTitleDown}
        >
          <div className="text-sm font-semibold tracking-wide">Stock Transaction</div>
          <button
            type="button"
            className="rounded p-0.5 text-white/80 hover:bg-white/10 hover:text-white"
            onClick={onClose}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid w-full min-w-0 grid-cols-3 gap-x-5 gap-y-1 border-b border-slate-200 bg-slate-50/80 px-3 py-1.5">
          <div className="flex min-w-0 flex-col gap-1">
            <Field label="Auto No">
              <TextBox
                value={header.autoNo || '(on save)'}
                width={editorWidth}
                height={editorH}
                readOnly
                stylingMode="outlined"
              />
            </Field>
            <Field label="Ref.">
              <TextBox
                value={header.refNo}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('refNo', String(e.value || ''))}
              />
            </Field>
            <Field label="Date">
              <DateBox
                value={header.docDate}
                width={editorWidth}
                height={editorH}
                displayFormat="dd/MM/yyyy"
                stylingMode="outlined"
                openOnFieldClick
                onValueChanged={(e) => setH('docDate', (e.value as Date) || new Date())}
              />
            </Field>
            <Field label="Job">
              <TextBox
                value={header.job}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('job', String(e.value || ''))}
              />
            </Field>
            <Field label="Depart.">
              <TextBox
                value={header.department}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('department', String(e.value || ''))}
              />
            </Field>
            <Field label="Currency">
              <TextBox
                value={header.currency}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('currency', String(e.value || ''))}
              />
            </Field>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <Field label="Contact">
              <TextBox
                value={header.contact}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('contact', String(e.value || ''))}
              />
            </Field>
            <Field label="From Site">
              <TextBox
                value={header.siteFrom}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('siteFrom', String(e.value || ''))}
              />
            </Field>
            {isTransfer ? (
              <Field label="To Site">
                <TextBox
                  value={siteTo}
                  width={editorWidth}
                  height={editorH}
                  stylingMode="outlined"
                  onValueChanged={(e) => setSiteTo(String(e.value || ''))}
                />
              </Field>
            ) : (
              <Field label="Price Cat.">
                <TextBox
                  value={header.priceCat}
                  width={editorWidth}
                  height={editorH}
                  stylingMode="outlined"
                  onValueChanged={(e) => setH('priceCat', String(e.value || ''))}
                />
              </Field>
            )}
            {isTransfer ? (
              <Field label="Price Cat.">
                <TextBox
                  value={header.priceCat}
                  width={editorWidth}
                  height={editorH}
                  stylingMode="outlined"
                  onValueChanged={(e) => setH('priceCat', String(e.value || ''))}
                />
              </Field>
            ) : null}
            <Field label="Pending In">
              <CheckBox
                value={header.pendingIn}
                onValueChanged={(e) => setH('pendingIn', Boolean(e.value))}
              />
            </Field>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <Field label="Acc #">
              <TextBox
                value={header.accName}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('accName', String(e.value || ''))}
              />
            </Field>
            <Field label="Inv. Acc">
              <TextBox
                value={header.invAcc}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('invAcc', String(e.value || ''))}
              />
            </Field>
            <Field label="Transaction">
              <TextBox
                value={header.transaction}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('transaction', String(e.value || ''))}
              />
            </Field>
            <Field label="Car No">
              <TextBox
                value={header.carNo}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('carNo', String(e.value || ''))}
              />
            </Field>
            <Field label="Type">
              <TextBox
                value={header.type}
                width={editorWidth}
                height={editorH}
                stylingMode="outlined"
                onValueChanged={(e) => setH('type', String(e.value || ''))}
              />
            </Field>
          </div>
        </div>

        <div className="relative flex items-center justify-center border-b border-slate-200 bg-slate-100/90 py-1.5">
          <div className="text-sm font-bold tracking-wide text-brand-steel">{label}</div>
        </div>

        <div className="atlas-stock-op-lines min-h-0 flex-1 overflow-hidden px-3 py-1.5">
          <DataGrid
            dataSource={lines}
            keyExpr="id"
            height="100%"
            showBorders
            columnAutoWidth
            keyboardNavigation={{
              editOnKeyPress: true,
              enterKeyAction: 'moveFocus',
              enterKeyDirection: 'column',
            }}
            onEditorPreparing={(e) => attachLinesArrowOnEditorPreparing(e, linesArrowOpts)}
            onKeyDown={(e) => handleLinesArrowKey(e, linesArrowOpts)}
            onInitNewRow={(e) => {
              const n = Math.max(0, ...linesRef.current.map((l) => l.lineNo)) + 1;
              Object.assign(e.data, blankLine(n));
            }}
            onRowInserted={(e) => {
              setLines((prev) => {
                const next = [...prev, recalc(e.data as Line)];
                linesRef.current = next;
                return next;
              });
            }}
            onRowUpdated={(e) =>
              setLines((prev) => {
                const next = prev.map((l) =>
                  l.id === (e.data as Line).id ? recalc(e.data as Line) : l
                );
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
                const out = next.length ? next : [blankLine(1)];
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
              caption="Item"
              minWidth={220}
              calculateDisplayValue={stockLineDisplayValue}
              setCellValue={(rowData: Line, value) => applyItem(rowData, value)}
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
            <Column dataField="qty" caption="Qty" dataType="number" width={70} />
            <Column dataField="frac" caption="Frac" dataType="number" width={60} />
            <Column dataField="pack" caption="Pack" dataType="number" width={60} />
            <Column dataField="price" caption="Price" dataType="number" format="#,##0.####" width={80} />
            <Column dataField="type" caption="Type" width={70} />
            <Column dataField="warehouse" caption="W.House" width={80} />
            <Column dataField="total" caption="Total" dataType="number" format="#,##0.###" width={90} allowEditing={false} />
            <Column dataField="onHand" caption="On hand" dataType="number" format="#,##0.###" width={90} allowEditing={false} />
            {isTransfer ? (
              <Column dataField="toSite" caption="To" width={70} />
            ) : null}
            <Column dataField="diff" caption="Diff" dataType="number" format="#,##0.###" width={80} allowEditing={false} />
            <Column dataField="lineNo" caption="Line" width={50} allowEditing={false} />
          </DataGrid>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2">
          <div className="min-w-[180px] flex-1">
            <TextBox
              value={header.note}
              height={26}
              stylingMode="outlined"
              placeholder="Notes"
              onValueChanged={(e) => setH('note', String(e.value || ''))}
            />
          </div>
          <Button text="+" hint="Add row" stylingMode="outlined" onClick={() => void appendLine()} />
          <Button text="Save" type="default" disabled={saving} onClick={() => void post()} />
          <Button text="Cancel" stylingMode="outlined" onClick={onClose} />
          <div className="ml-auto flex items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold uppercase tracking-wide text-slate-500">Net</span>
            <NumberBox value={net} height={26} readOnly stylingMode="outlined" format="#,##0.###" width={110} />
          </div>
        </div>
      </div>
    </div>
  );
}
