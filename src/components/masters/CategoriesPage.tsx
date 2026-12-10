import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type RefObject,
} from 'react';
import DataGrid, {
  Column,
  Editing,
  Form,
  Lookup,
  Popup,
  Toolbar,
  Item as GridItem,
} from 'devextreme-react/data-grid';
import type { DataGridRef } from 'devextreme-react/data-grid';
import DxDataGrid from 'devextreme/ui/data_grid';
import { Item as FormItem, Label, RequiredRule } from 'devextreme-react/form';
// Note: avoid DevExtreme <Selection/> here — it throws Illegal constructor in this shell.
import { toast } from 'sonner';
import apiService from '../../services/apiService';
import {
  ErpActionsColumn,
  ErpGridChrome,
  erpGridProps,
  onErpGridExporting,
  pinActionsToolbarOptions,
  useErpGridLayout,
} from '../../lib/erpDataGrid';
import { ErpPageSearchBar, useErpGridPageSearch } from '../../lib/erpGridPageSearch';
import { cn } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';

const KIND_OPTIONS = [
  { value: 'item', text: 'Item' },
  { value: 'account', text: 'Account' },
  { value: 'price', text: 'Price' },
];

type CatRow = {
  id: string;
  code?: string | null;
  name: string;
  kind: string;
  notes?: string | null;
  isActive?: boolean;
};

type SubRow = {
  id: string;
  categoryId: string;
  categoryName?: string | null;
  code?: string | null;
  name: string;
  notes?: string | null;
  isActive?: boolean;
};

type CategoriesView = 'categories' | 'subcategories';

function refreshGridDimensions(ref: RefObject<DataGridRef | null>) {
  requestAnimationFrame(() => {
    try {
      const el = ref.current?.instance()?.element?.();
      if (el) DxDataGrid.getInstance(el)?.updateDimensions();
    } catch {
      /* grid may be unmounted */
    }
  });
}

export function CategoriesPage() {
  const { hasAnyPermission } = useAuth();
  const canCreate = hasAnyPermission(['masters_categories:create', 'masters:write'] as any);
  const canEdit = hasAnyPermission(['masters_categories:edit', 'masters:write'] as any);
  const canDelete = hasAnyPermission(['masters_categories:delete', 'masters:write'] as any);

  const catStorageKey = 'ledgerline-categories-grid-v1';
  const subStorageKey = 'ledgerline-subcategories-grid-v1';
  const [view, setView] = useState<CategoriesView>('categories');
  const [categories, setCategories] = useState<CatRow[]>([]);
  const [subcategories, setSubcategories] = useState<SubRow[]>([]);
  const catRef = useRef<DataGridRef>(null);
  const subRef = useRef<DataGridRef>(null);

  const catLayout = useErpGridLayout(catStorageKey, catRef);
  const subLayout = useErpGridLayout(subStorageKey, subRef);
  const catPageSearch = useErpGridPageSearch(catRef);
  const subPageSearch = useErpGridPageSearch(subRef);

  const itemCategories = useMemo(
    () => categories.filter((c) => c.kind === 'item' && c.isActive !== false),
    [categories]
  );

  const load = useCallback(async () => {
    try {
      const [cats, subs] = await Promise.all([
        apiService.getCategories(),
        apiService.getSubcategories(),
      ]);
      setCategories(cats.data || []);
      setSubcategories(subs.data || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load categories');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    catLayout.applyPinToGrid(catRef.current?.instance());
  }, [catLayout.pinned, catLayout.applyPinToGrid, categories]);

  useEffect(() => {
    subLayout.applyPinToGrid(subRef.current?.instance());
  }, [subLayout.pinned, subLayout.applyPinToGrid, subcategories]);

  useEffect(() => {
    if (view === 'categories') refreshGridDimensions(catRef);
    else refreshGridDimensions(subRef);
  }, [view]);

  const pinCat = useMemo(
    () => pinActionsToolbarOptions(catLayout.pinned, catLayout.togglePinned),
    [catLayout.pinned, catLayout.togglePinned]
  );
  const pinSub = useMemo(
    () => pinActionsToolbarOptions(subLayout.pinned, subLayout.togglePinned),
    [subLayout.pinned, subLayout.togglePinned]
  );

  const showCategories = view === 'categories';
  const showSubcategories = view === 'subcategories';

  const tabStrip = (
    <div className="accounts-view-tabs flex items-center gap-1 border-b border-slate-200/80 bg-white px-2 py-1.5">
      <button
        type="button"
        onClick={() => setView('categories')}
        className={cn(
          'rounded-md px-3 py-1 text-xs font-semibold tracking-wide transition',
          showCategories
            ? 'bg-brand-ink text-white'
            : 'text-brand-ink/70 hover:bg-slate-100 hover:text-brand-ink'
        )}
      >
        Categories
      </button>
      <button
        type="button"
        onClick={() => setView('subcategories')}
        className={cn(
          'rounded-md px-3 py-1 text-xs font-semibold tracking-wide transition',
          showSubcategories
            ? 'bg-brand-steel text-white'
            : 'text-brand-steel hover:bg-slate-100 hover:text-brand-ink'
        )}
      >
        Subcategories
      </button>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col erp-grid-host">
      {tabStrip}

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showCategories && 'hidden')}
        hidden={!showCategories}
        {...(!showCategories ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showCategories}
      >
        {!catLayout.layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <>
          <ErpPageSearchBar api={catPageSearch} placeholder="Search categories…" />
          <DataGrid
            ref={catRef}
            {...erpGridProps}
            dataSource={categories}
            keyExpr="id"
            height="100%"
            onExporting={(e) => void onErpGridExporting(e, 'categories')}
            onContentReady={() => {
              catLayout.applyPinToGrid(catRef.current?.instance());
              catPageSearch.onGridContentReady();
            }}
            onRowInserting={async (e) => {
              try {
                await apiService.createCategory(e.data);
                toast.success('Category created');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Create failed');
              }
            }}
            onRowUpdating={async (e) => {
              try {
                // Keep stable id (e.key); merge so rename is an in-place UPDATE, never delete+create.
                await apiService.updateCategory(e.key, { ...e.oldData, ...e.newData, id: e.key });
                toast.success('Category updated');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Update failed');
              }
            }}
            onRowRemoving={async (e) => {
              try {
                await apiService.deleteCategory(e.key);
                toast.success('Category deleted');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Delete failed');
              }
            }}
          >
            <ErpGridChrome
              storageKey={catStorageKey}
              searchPlaceholder="Search categories…"
              searchPanelVisible={false}
              stateStoringProps={catLayout.stateStoringProps}
            />
            <Editing
              mode="popup"
              allowAdding={canCreate}
              allowUpdating={canEdit}
              allowDeleting={canDelete}
            >
              <Popup title="Category" showTitle width={480} height="auto" />
              <Form colCount={1}>
                <FormItem
                  dataField="kind"
                  editorType="dxSelectBox"
                  isRequired
                  editorOptions={{
                    dataSource: KIND_OPTIONS,
                    valueExpr: 'value',
                    displayExpr: 'text',
                    searchEnabled: false,
                    placeholder: '',
                  }}
                >
                  <Label text="Kind" />
                  <RequiredRule message="Required" />
                </FormItem>
                <FormItem dataField="code" editorOptions={{ maxLength: 64 }}>
                  <Label text="Code" />
                </FormItem>
                <FormItem dataField="name" isRequired editorOptions={{ maxLength: 255 }}>
                  <Label text="Name" />
                  <RequiredRule message="Required" />
                </FormItem>
                <FormItem dataField="notes" editorOptions={{ maxLength: 500 }}>
                  <Label text="Notes" />
                </FormItem>
                <FormItem dataField="isActive" editorType="dxCheckBox">
                  <Label text="Active" />
                </FormItem>
              </Form>
            </Editing>
            <Toolbar>
              {canCreate ? <GridItem name="addRowButton" /> : null}
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={catLayout.saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={catLayout.resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinCat} />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }}
              />
            </Toolbar>
            <Column dataField="kind" caption="Kind" width={100} fixed fixedPosition="left">
              <Lookup dataSource={KIND_OPTIONS} valueExpr="value" displayExpr="text" />
            </Column>
            <Column dataField="code" caption="Code" width={110} />
            <Column dataField="name" caption="Name" validationRules={[{ type: 'required' }]} />
            <Column dataField="notes" caption="Notes" width={180} />
            <Column dataField="isActive" caption="Active" dataType="boolean" width={80} />
            <ErpActionsColumn pinned={catLayout.pinned} />
          </DataGrid>
          </>
        )}
      </div>

      <div
        className={cn('min-h-0 flex-1 flex flex-col', !showSubcategories && 'hidden')}
        hidden={!showSubcategories}
        {...(!showSubcategories ? ({ inert: '' } as HTMLAttributes<HTMLDivElement>) : {})}
        aria-hidden={!showSubcategories}
      >
        {!subLayout.layoutReady ? (
          <div className="min-h-0 flex-1" />
        ) : (
          <>
          <ErpPageSearchBar api={subPageSearch} placeholder="Search subcategories…" />
          <DataGrid
            ref={subRef}
            {...erpGridProps}
            dataSource={subcategories}
            keyExpr="id"
            height="100%"
            onExporting={(e) => void onErpGridExporting(e, 'subcategories')}
            onContentReady={() => {
              subLayout.applyPinToGrid(subRef.current?.instance());
              subPageSearch.onGridContentReady();
            }}
            onInitNewRow={(e) => {
              e.data.categoryId = itemCategories[0]?.id || null;
              e.data.isActive = true;
            }}
            onRowInserting={async (e) => {
              try {
                await apiService.createSubcategory(e.data);
                toast.success('Subcategory created');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Create failed');
              }
            }}
            onRowUpdating={async (e) => {
              try {
                await apiService.updateSubcategory(e.key, { ...e.oldData, ...e.newData, id: e.key });
                toast.success('Subcategory updated');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Update failed');
              }
            }}
            onRowRemoving={async (e) => {
              try {
                await apiService.deleteSubcategory(e.key);
                toast.success('Subcategory deleted');
                await load();
              } catch (err: any) {
                e.cancel = true;
                toast.error(err.message || 'Delete failed');
              }
            }}
          >
            <ErpGridChrome
              storageKey={subStorageKey}
              searchPlaceholder="Search subcategories…"
              searchPanelVisible={false}
              stateStoringProps={subLayout.stateStoringProps}
            />
            <Editing
              mode="popup"
              allowAdding={canCreate}
              allowUpdating={canEdit}
              allowDeleting={canDelete}
            >
              <Popup title="Subcategory" showTitle width={480} height="auto" />
              <Form colCount={1}>
                <FormItem
                  dataField="categoryId"
                  editorType="dxSelectBox"
                  isRequired
                  editorOptions={{
                    dataSource: itemCategories,
                    valueExpr: 'id',
                    displayExpr: 'name',
                    searchEnabled: true,
                    searchExpr: ['name', 'code'],
                    placeholder: '',
                  }}
                >
                  <Label text="Category" />
                  <RequiredRule message="Required" />
                </FormItem>
                <FormItem dataField="code" editorOptions={{ maxLength: 64 }}>
                  <Label text="Code" />
                </FormItem>
                <FormItem dataField="name" isRequired editorOptions={{ maxLength: 255 }}>
                  <Label text="Name" />
                  <RequiredRule message="Required" />
                </FormItem>
                <FormItem dataField="notes" editorOptions={{ maxLength: 500 }}>
                  <Label text="Notes" />
                </FormItem>
                <FormItem dataField="isActive" editorType="dxCheckBox">
                  <Label text="Active" />
                </FormItem>
              </Form>
            </Editing>
            <Toolbar>
              {canCreate ? <GridItem name="addRowButton" /> : null}
              <GridItem name="exportButton" />
              <GridItem name="columnChooserButton" />
              <GridItem widget="dxButton" location="after" options={subLayout.saveToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={subLayout.resetToolbarOptions} />
              <GridItem widget="dxButton" location="after" options={pinSub} />
              <GridItem
                widget="dxButton"
                location="after"
                options={{ icon: 'refresh', hint: 'Refresh', onClick: () => void load() }}
              />
            </Toolbar>
            <Column
              dataField="categoryId"
              caption="Category"
              width={160}
              calculateDisplayValue={(row: SubRow) => row.categoryName || row.categoryId}
            >
              <Lookup dataSource={itemCategories} valueExpr="id" displayExpr="name" />
            </Column>
            <Column dataField="code" caption="Code" width={110} />
            <Column dataField="name" caption="Name" validationRules={[{ type: 'required' }]} />
            <Column dataField="notes" caption="Notes" width={180} />
            <Column dataField="isActive" caption="Active" dataType="boolean" width={80} />
            <ErpActionsColumn pinned={subLayout.pinned} />
          </DataGrid>
          </>
        )}
      </div>
    </div>
  );
}
