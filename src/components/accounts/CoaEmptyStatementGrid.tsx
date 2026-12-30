import DataGrid, { Column, Toolbar, Item as GridItem } from 'devextreme-react/data-grid';
import { ErpGridChrome, erpGridProps } from '../../lib/erpDataGrid';

const STORAGE_KEY = 'ledgerline-coa-empty-statement-grid';

/** CoA statement grid with no account selected — same global search and column filters as a live statement. */
export function CoaEmptyStatementGrid() {
  return (
    <div className="coa-minerva-empty-grid coa-minerva-stmt-grid h-full erp-grid-host">
      <DataGrid
        {...erpGridProps}
        dataSource={[]}
        height="100%"
        noDataText="<No data to display>"
        showBorders
        columnAutoWidth
      >
        <ErpGridChrome
          storageKey={STORAGE_KEY}
          defaultPageSize={100}
          pageSizes={[50, 100, 200, 500, 1000]}
          searchPlaceholder="Search statement…"
        />
        <Toolbar>
          <GridItem name="searchPanel" />
        </Toolbar>
        <Column dataField="docTypeLabel" caption="Type" width={90} />
        <Column dataField="entryDate" caption="Date" width={100} />
        <Column dataField="valueDate" caption="Due" width={100} />
        <Column dataField="transNo" caption="No." width={110} />
        <Column dataField="refNo" caption="Ref." width={90} />
        <Column dataField="debit" caption="Debit" width={100} />
        <Column dataField="credit" caption="Credit" width={100} />
        <Column dataField="balance" caption="Balance" width={110} />
        <Column dataField="note" caption="Note" minWidth={160} />
        <Column dataField="jobId" caption="Job" width={80} />
        <Column dataField="postedBy" caption="User" width={90} />
        <Column dataField="qty" caption="Qty" width={70} />
        <Column dataField="contactId" caption="Contact" width={90} />
        <Column dataField="transactionType" caption="Trans." width={80} />
      </DataGrid>
    </div>
  );
}
