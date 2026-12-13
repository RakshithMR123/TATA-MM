import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  LOGISTICS_MILESTONES,
  type AuditLog,
  type DashboardSummary,
  type PurchaseOrder,
  type PurchaseRequisition,
  type SapStatusSummary,
} from '../types/erp';
import { formatDate, formatDateTime } from './api';

// Use ASCII-safe currency formatting for jsPDF Helvetica standard font
function pdfMoney(amount: number, currency: 'INR' | 'USD'): string {
  const formatted = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return currency === 'USD' ? `USD ${formatted}` : `INR ${formatted}`;
}

function drawCorporateHeader(
  doc: jsPDF,
  docType: string,
  docNumber: string,
  subtitle: string
): void {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Deep SAP Fiori Navy letterhead bar
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 34, 'F');

  // Subtle Horizon Blue accent bar
  doc.setFillColor(0, 112, 242);
  doc.rect(0, 34, pageWidth, 2.5, 'F');

  // Brand title
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('TATA MM', 14, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text('ENTERPRISE MATERIAL MANAGEMENT & PROCURE-TO-PAY ERP', 14, 21.5);
  doc.text('GSTIN (Buyer): 29AABCM9041K1Z8  |  Bengaluru, Karnataka, India', 14, 27.5);

  // Right document stamp
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(docType, pageWidth - 14, 14, { align: 'right' });

  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(125, 211, 252);
  doc.text(docNumber, pageWidth - 14, 21, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(subtitle, pageWidth - 14, 27.5, { align: 'right' });
}

function drawFooter(doc: jsPDF): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, pageHeight - 16, pageWidth - 14, pageHeight - 16);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `TATA MM ERP · System-generated compliance document · Generated ${formatDateTime(new Date().toISOString())}`,
      14,
      pageHeight - 10
    );
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 14, pageHeight - 10, {
      align: 'right',
    });
  }
}

export function exportPurchaseOrderPdf(po: PurchaseOrder): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  drawCorporateHeader(
    doc,
    'OFFICIAL PURCHASE ORDER',
    po.po_number,
    `Status: ${po.status.toUpperCase()}  |  Issued: ${formatDate(po.created_at)}`
  );

  // Two-column Vendor & Order metadata block
  let y = 45;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, 88, 34, 2, 2, 'FD');
  doc.roundedRect(108, y, 88, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('VENDOR / SUPPLIER', 18, y + 6);
  doc.text('ORDER & DELIVERY DETAILS', 112, y + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(po.vendor_name, 18, y + 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`GSTIN / Tax ID: ${po.vendor_gstin}`, 18, y + 17.5);
  doc.text(`Email: ${po.vendor_email}`, 18, y + 22.5);
  doc.text(`Location: ${po.vendor_location}`, 18, y + 27.5);
  doc.text(`Payment Terms: ${po.vendor_payment_terms}`, 18, y + 32);

  doc.text(`PR Reference: ${po.pr_number}`, 112, y + 12);
  doc.text(`Expected Delivery: ${formatDate(po.expected_delivery_date)}`, 112, y + 17.5);
  doc.text(`Ship-To Warehouse: ${po.delivery_location}`, 112, y + 22.5);
  doc.text(`Currency / FX Basis: ${po.currency} (1 USD = INR ${po.fx_rate_used.toFixed(2)})`, 112, y + 27.5);
  doc.text(`Issued By: ${po.created_by_role}`, 112, y + 32);

  // Line Item Table
  autoTable(doc, {
    startY: y + 42,
    head: [['MM Code', 'Material Description', 'HSN/SAC', 'Qty & UOM', 'Unit Rate', 'GST %', 'Line Subtotal']],
    body: [
      [
        po.mm_code,
        po.material_name,
        po.hsn_code,
        `${po.quantity} ${po.material_uom}`,
        pdfMoney(po.unit_price, po.currency),
        `${po.gst_rate}%`,
        pdfMoney(po.subtotal, po.currency),
      ],
    ],
    theme: 'grid',
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { font: 'courier', fontStyle: 'bold', cellWidth: 26 },
      2: { font: 'courier', cellWidth: 20 },
      3: { halign: 'right', cellWidth: 22 },
      4: { halign: 'right', cellWidth: 28 },
      5: { halign: 'right', cellWidth: 16 },
      6: { halign: 'right', fontStyle: 'bold', cellWidth: 30 },
    },
    margin: { left: 14, right: 14 },
  });

  const afterTableY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  // Tax Summary Table aligned right
  const summaryRows: Array<[string, string]> = [
    ['Taxable Subtotal', pdfMoney(po.subtotal, po.currency)],
    [`GST (${po.gst_rate}% — CGST ${po.gst_rate / 2}% + SGST ${po.gst_rate / 2}%)`, pdfMoney(po.gst_amount, po.currency)],
    [`Grand Total (${po.currency})`, pdfMoney(po.grand_total, po.currency)],
  ];
  if (po.currency === 'USD') {
    summaryRows.push([`INR Equivalent (@ INR ${po.fx_rate_used.toFixed(2)})`, pdfMoney(po.inr_equivalent_total, 'INR')]);
  }

  autoTable(doc, {
    startY: afterTableY,
    body: summaryRows,
    theme: 'plain',
    styles: { fontSize: 9, cellPadding: 2.5 },
    columnStyles: {
      0: { textColor: [71, 85, 105], cellWidth: 68 },
      1: { halign: 'right', fontStyle: 'bold', textColor: [15, 23, 42], cellWidth: 38 },
    },
    margin: { left: pageWidth - 120, right: 14 },
    didParseCell(data) {
      if (data.row.index === 2) {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.fontSize = 10;
      }
    },
  });

  // Logistics & e-Way Bill Compliance Block on left
  const milestone =
    LOGISTICS_MILESTONES.find((m) => m.stage === po.logistics_stage)?.label ?? 'PO Issued';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LOGISTICS & GST e-WAY BILL STATUS', 14, afterTableY + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Current Stage: ${po.logistics_stage}/5 — ${milestone}`, 14, afterTableY + 10);
  doc.text(`Transporter: ${po.transporter_name || 'Pending dispatch assignment'}`, 14, afterTableY + 15);
  doc.text(`AWB / Docket: ${po.awb_number || 'Pending'}`, 14, afterTableY + 20);
  doc.text(`12-Digit e-Way Bill: ${po.eway_bill_number || 'Pending / Exempt'}`, 14, afterTableY + 25);

  if (po.status === 'Closed' && po.grn_number) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(22, 101, 52);
    doc.text(
      `AUDITED CLOSURE: ${po.grn_number} · 3-Way Match Verified (${po.received_quantity}/${po.quantity} ${po.material_uom})`,
      14,
      afterTableY + 33
    );
  }

  // Terms & Authorization
  const termsY = Math.max(afterTableY + 46, 195);
  doc.setDrawColor(226, 232, 240);
  doc.line(14, termsY, pageWidth - 14, termsY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text('COMPLIANCE & BILLING INSTRUCTIONS', 14, termsY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('1. Quote Purchase Order number and MM Code on all packing slips, e-Way Bills, and GST Tax Invoices.', 14, termsY + 11.5);
  doc.text('2. Payment is subject to physical Goods Receipt Note (GRN) verification and 3-Way Match reconciliation.', 14, termsY + 16);
  doc.text('3. Domestic consignments above INR 50,000 must carry a valid 12-digit GST e-Way Bill.', 14, termsY + 20.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Authorized Signatory', pageWidth - 14, termsY + 34, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Procurement Governance · TATA MM', pageWidth - 14, termsY + 39, { align: 'right' });

  drawFooter(doc);
  doc.save(`${po.po_number}.pdf`);
}

export function exportRequisitionPdf(pr: PurchaseRequisition): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  drawCorporateHeader(
    doc,
    'PURCHASE REQUISITION DOSSIER',
    pr.pr_number,
    `Status: ${pr.status.toUpperCase()}  |  Created: ${formatDate(pr.created_at)}`
  );

  autoTable(doc, {
    startY: 44,
    head: [['Attribute', 'Value', 'Compliance / Financial Detail', 'Amount / Reference']],
    body: [
      ['Department', pr.department, 'Currency & FX Rate', `${pr.currency} (1 USD = INR ${pr.fx_rate_used.toFixed(2)})`],
      ['Plant / Storage Loc.', `${pr.plant_code || '—'} / ${pr.storage_location || '—'}`, 'Required Delivery Date', pr.delivery_date ? formatDate(pr.delivery_date) : '—'],
      ['Material (MM Code)', `${pr.mm_code} — ${pr.material_name}`, 'Taxable Subtotal', pdfMoney(pr.subtotal, pr.currency)],
      ['HSN / SAC Code', pr.hsn_code, `GST (${pr.gst_rate}%)`, pdfMoney(pr.gst_amount, pr.currency)],
      ['Quantity & Rate', `${pr.quantity} ${pr.material_uom} @ ${pdfMoney(pr.unit_price, pr.currency)}`, `Grand Total (${pr.currency})`, pdfMoney(pr.grand_total, pr.currency)],
      ['Source Ticket / PO', `${pr.ticket_number || 'Standalone PR'} / ${pr.converted_po_number || 'Not converted'}`, 'INR Equivalent Total', pdfMoney(pr.inr_equivalent_total, 'INR')],
      ['Approval Tier', pr.inr_equivalent_total > 50000 ? 'Tier 2 Mandatory (> INR 50,000)' : 'Tier 1 Standard (<= INR 50,000)', 'Lock Status', pr.is_locked ? 'Locked (Finalized)' : 'Active in Review'],
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 34 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 44 },
    },
    margin: { left: 14, right: 14 },
  });

  const y1 = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Business Justification', 14, y1);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const justLines = doc.splitTextToSize(pr.justification, 182);
  doc.text(justLines, 14, y1 + 6);

  const y2 = y1 + 10 + justLines.length * 4.5;
  autoTable(doc, {
    startY: y2,
    head: [['Approval Tier', 'Reviewer Role', 'Timestamp', 'Review Decision & Comments']],
    body: [
      [
        'Tier 1 (All PRs)',
        'Department Manager',
        pr.manager_reviewed_at ? formatDateTime(pr.manager_reviewed_at) : 'Pending',
        pr.manager_comment || 'Awaiting Tier 1 manager review.',
      ],
      [
        'Tier 2 (> INR 50,000)',
        'Director',
        pr.inr_equivalent_total > 50000
          ? pr.director_reviewed_at
            ? formatDateTime(pr.director_reviewed_at)
            : 'Pending'
          : 'Not Required',
        pr.inr_equivalent_total > 50000
          ? pr.director_comment || 'Awaiting Director final sign-off.'
          : 'Value within Tier 1 threshold (<= INR 50,000).',
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
    margin: { left: 14, right: 14 },
  });

  drawFooter(doc);
  doc.save(`${pr.pr_number}.pdf`);
}

export function exportGrnCertificatePdf(po: PurchaseOrder): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const grnNo = po.grn_number || `GRN-${po.po_number}`;

  drawCorporateHeader(
    doc,
    'GOODS RECEIPT NOTE & CLOSURE',
    grnNo,
    `PO Ref: ${po.po_number}  |  Closed: ${formatDate(po.closed_at)}`
  );

  const variance =
    po.received_quantity !== null ? po.received_quantity - po.quantity : 0;

  autoTable(doc, {
    startY: 45,
    head: [['Verification Field', 'Recorded Value']],
    body: [
      ['GRN Certificate Number', grnNo],
      ['Purchase Order / PR Reference', `${po.po_number} (Source: ${po.pr_number})`],
      ['Vendor Name & GSTIN', `${po.vendor_name} (${po.vendor_gstin})`],
      ['Vendor GST Invoice Number', po.vendor_invoice_number || '—'],
      ['Material & HSN Code', `${po.mm_code} — ${po.material_name} (HSN ${po.hsn_code})`],
      ['Ordered vs. Physical Qty Received', `${po.quantity} ${po.material_uom} ordered / ${po.received_quantity ?? 0} ${po.material_uom} received (Variance: ${variance})`],
      ['Settled Total Value (Incl. GST)', `${pdfMoney(po.grand_total, po.currency)} (${pdfMoney(po.inr_equivalent_total, 'INR')})`],
      ['Transporter / AWB / e-Way Bill', `${po.transporter_name || '—'} · AWB ${po.awb_number || '—'} · e-Way ${po.eway_bill_number || '—'}`],
      ['3-Way Match Verification', po.three_way_match ? 'CONFIRMED — PO + GRN + Vendor GST Invoice Matched' : 'Pending'],
      ['Final Settlement & QC Notes', po.settlement_notes || '—'],
      ['Closed & Locked By', `${po.closed_by_role || '—'} on ${formatDateTime(po.closed_at)}`],
    ],
    theme: 'grid',
    headStyles: { fillColor: [22, 101, 52], fontSize: 9 },
    bodyStyles: { fontSize: 8.5, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 66 },
    },
    margin: { left: 14, right: 14 },
  });

  drawFooter(doc);
  doc.save(`${grnNo}.pdf`);
}

export function exportAuditReportPdf(
  logs: AuditLog[],
  kpis: DashboardSummary['kpis'],
  fxRate: number
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });

  drawCorporateHeader(
    doc,
    'EXECUTIVE COMPLIANCE & AUDIT REPORT',
    `FX: 1 USD = INR ${fxRate.toFixed(2)}`,
    `Records: ${logs.length}  |  Generated: ${formatDate(new Date().toISOString())}`
  );

  // Executive KPI Summary Row
  autoTable(doc, {
    startY: 43,
    head: [[
      'Open Tickets',
      'PRs Pending Manager',
      'High-Value PRs (> INR 50k)',
      'Active Open POs',
      'Committed Open PO Value',
      'Audited Closed POs',
      'Automated Emails',
    ]],
    body: [[
      String(kpis.openTickets),
      String(kpis.pendingManagerPrs),
      `${kpis.pendingDirectorPrs} (${pdfMoney(kpis.pendingDirectorValueInr, 'INR')})`,
      String(kpis.activeOpenPos),
      pdfMoney(kpis.openPoValueInr, 'INR'),
      String(kpis.closedPos),
      String(kpis.emailsDispatched),
    ]],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8, halign: 'center' },
    bodyStyles: { fontSize: 8.5, fontStyle: 'bold', halign: 'center', textColor: [15, 23, 42] },
    margin: { left: 14, right: 14 },
  });

  const yAfterKpi = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  autoTable(doc, {
    startY: yAfterKpi,
    head: [['Timestamp', 'Role', 'Module', 'Document ID', 'Action', 'Audit Details']],
    body: logs.map((l) => [
      formatDateTime(l.timestamp),
      l.role,
      l.module,
      l.document_id,
      l.action,
      l.details,
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    columnStyles: {
      0: { font: 'courier', cellWidth: 32 },
      1: { cellWidth: 38 },
      2: { cellWidth: 32 },
      3: { font: 'courier', fontStyle: 'bold', cellWidth: 28 },
      4: { font: 'courier', cellWidth: 34 },
    },
    margin: { left: 14, right: 14 },
  });

  drawFooter(doc);
  doc.save(`TATA-MM-Audit-Report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

function escapeCsvCell(raw: string): string {
  const str = String(raw ?? '');
  // Neutralize spreadsheet formula injection characters
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportSapAuditLogCsv(logs: AuditLog[]): void {
  const headers = ['Timestamp', 'Role', 'Module', 'Document ID', 'Action', 'Details'];
  const rows = logs.map((l) => [
    l.timestamp,
    l.role,
    l.module,
    l.document_id,
    l.action,
    l.details,
  ]);
  const csvContent = [headers, ...rows]
    .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
    .join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `TATA-MM-SAP-Audit-Log-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportSapAuditLogPdf(
  logs: AuditLog[],
  sapStatus: SapStatusSummary | null
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });

  drawCorporateHeader(
    doc,
    'SAP ODATA INTEGRATION AUDIT LOG',
    sapStatus?.host || 'SAP GATEWAY',
    `Events: ${logs.length}  |  Generated: ${formatDate(new Date().toISOString())}`
  );

  autoTable(doc, {
    startY: 43,
    head: [['SAP Host', 'Client', 'Auth Mode', 'Gateway Status', 'Logged SAP Events']],
    body: [[
      sapStatus?.host || 'Not Configured',
      sapStatus?.client || 'Default',
      sapStatus?.authType ? sapStatus.authType.toUpperCase() : '—',
      sapStatus?.configured ? 'Configured' : 'Awaiting Secrets',
      String(logs.length),
    ]],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], fontSize: 8, halign: 'center' },
    bodyStyles: { fontSize: 8.5, fontStyle: 'bold', halign: 'center', textColor: [15, 23, 42] },
    margin: { left: 14, right: 14 },
  });

  const yAfterSummary =
    (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  autoTable(doc, {
    startY: yAfterSummary,
    head: [['Timestamp', 'Role', 'Document ID', 'SAP Action', 'Details']],
    body:
      logs.length > 0
        ? logs.map((l) => [
            formatDateTime(l.timestamp),
            l.role,
            l.document_id,
            l.action,
            l.details,
          ])
        : [['—', '—', '—', 'NO_EVENTS', 'No SAP integration events have been recorded yet.']],
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    columnStyles: {
      0: { font: 'courier', cellWidth: 34 },
      1: { cellWidth: 36 },
      2: { font: 'courier', fontStyle: 'bold', cellWidth: 38 },
      3: { font: 'courier', cellWidth: 42 },
    },
    margin: { left: 14, right: 14 },
  });

  drawFooter(doc);
  doc.save(`TATA-MM-SAP-Audit-Log-${new Date().toISOString().slice(0, 10)}.pdf`);
}
