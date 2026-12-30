import DataGrid, { Column } from 'devextreme-react/data-grid';
import { erpGridProps } from '../../lib/erpDataGrid';

/** Minerva CoA statement grid with no account selected. */
export function CoaEmptyStatementGrid() {
  return (
    <div className="coa-minerva-empty-grid h-full">
      <DataGrid
        {...erpGridProps}
        dataSource={[]}
        height="100%"
        noDataText="<No data to display>"
        showBorders
        columnAutoWidth
      >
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
        <Column dataField="depart" caption="Depart" width={80} />
        <Column dataField="contactId" caption="Contact" width={90} />
        <Column dataField="transactionType" caption="Trans." width={80} />
      </DataGrid>
    </div>
  );
}
