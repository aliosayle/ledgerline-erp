import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

export function CategoriesPage() {
  const { hasAnyPermission } = useAuth();
  const canCreate = hasAnyPermission(['masters_categories:create', 'masters:write'] as any);
  const canEdit = hasAnyPermission(['masters_categories:edit', 'masters:write'] as any);
  const canDelete = hasAnyPermission(['masters_categories:delete', 'masters:write'] as any);

  const catStorageKey = 'ledgerline-categories-grid-v1';
  const subStorageKey = 'ledgerline-subcategories-grid-v1';
  const [categories, setCategories] = useState<CatRow[]>([]);
  const [subcategories, setSubcategories] = useState<SubRow[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const catRef = useRef<DataGridRef>(null);
  const subRef = useRef<DataGridRef>(null);

  const catLayout = useErpGridLayout(catStorageKey, catRef);
  const subLayout = useErpGridLayout(subStorageKey, subRef);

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

  const filteredSubs = useMemo(() => {
    if (!selectedCategoryId) return subcategories;
    return subcategories.filter((s) => s.categoryId === selectedCategoryId);
  }, [subcategories, selectedCategoryId]);

  const pinCat = useMemo(
    () => pinActionsToolbarOptions(catLayout.pinned, catLayout.togglePinned),
    [catLayout.pinned, catLayout.togglePinned]
  );
  const pinSub = useMemo(
    () => pinActionsToolbarOptions(subLayout.pinned, subLayout.togglePinned),
    [subLayout.pinned, subLayout.togglePinned]
  );

  if (!catLayout.layoutReady || !subLayout.layoutReady) {
    return <div className="h-full erp-grid-host" />;
  }

  return (
    <div className="h-full min-h-0 flex flex-col gap-2 p-1">
      <div className="min-h-0 flex-[1.1] erp-grid-host">
        <DataGrid
          ref={catRef}
          {...erpGridProps}
          dataSource={categories}
          keyExpr="id"
          height="100%"
          onExporting={(e) => void onErpGridExporting(e, 'categories')}
          onContentReady={() => catLayout.applyPinToGrid(catRef.current?.instance())}
          focusedRowEnabled
          onFocusedRowChanged={(e) => {
            const key = e.row?.key != null ? String(e.row.key) : null;
            setSelectedCategoryId(key);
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
              if (selectedCategoryId === e.key) setSelectedCategoryId(null);
              await load();
            } catch (err: any) {
              e.cancel = true;
              toast.error(err.message || 'Delete failed');
            }
          }}
        >
          <ErpGridChrome storageKey={catStorageKey} stateStoringProps={catLayout.stateStoringProps} />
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
            <GridItem name="searchPanel" />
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
      </div>

      <div className="min-h-0 flex-1 erp-grid-host">
        <DataGrid
          ref={subRef}
          {...erpGridProps}
          dataSource={filteredSubs}
          keyExpr="id"
          height="100%"
          onExporting={(e) => void onErpGridExporting(e, 'subcategories')}
          onContentReady={() => subLayout.applyPinToGrid(subRef.current?.instance())}
          onInitNewRow={(e) => {
            e.data.categoryId = selectedCategoryId || itemCategories[0]?.id || null;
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
          <ErpGridChrome storageKey={subStorageKey} stateStoringProps={subLayout.stateStoringProps} />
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
            <GridItem name="searchPanel" />
            {canCreate ? <GridItem name="addRowButton" /> : null}
            <GridItem name="exportButton" />
            <GridItem name="columnChooserButton" />
            <GridItem
              widget="dxButton"
              location="after"
              options={{
                text: selectedCategoryId ? 'Show all' : 'Filter by selection',
                hint: selectedCategoryId
                  ? 'Clear category filter'
                  : 'Select a category above to filter',
                disabled: !selectedCategoryId,
                onClick: () => setSelectedCategoryId(null),
              }}
            />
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
      </div>
    </div>
  );
}
