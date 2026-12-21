import { useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { exportLedger } from "@/lib/export";
import { useWorkspace } from "@/lib/workspace";
import { toast } from "sonner";

export type ExportRow = {
  name: string;
  meals: number;
  mealCost: number;
  shared: number;
  due: number;
  deposits: number;
  balance: number;
};

function formatCurrencyPdf(amount: number) {
  return `BDT ${amount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function exportPdf(rows: ExportRow[], month: string, messName: string) {
  // Dynamically import jspdf so it doesn't bloat the initial bundle
  const { jsPDF } = await import("jspdf");
  const autoTableModule = await import("jspdf-autotable");
  const autoTable = autoTableModule.autoTable ?? autoTableModule.default;

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 16;
  const contentW = pageW - margin * 2;

  // ── Header bar ──────────────────────────────────────────────────────────
  doc.setFillColor(16, 185, 129); // emerald-500 (#10b981)
  doc.rect(0, 0, pageW, 28, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(messName || "Shared Table Ledger", margin, 11);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Monthly Statement - ${month}`, margin, 19);

  doc.setFontSize(8);
  const generatedAt = new Date().toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  doc.text(`Generated: ${generatedAt}`, pageW - margin, 19, { align: "right" });

  // ── Summary strip ────────────────────────────────────────────────────────
  const totalMeals = rows.reduce((s, r) => s + r.meals, 0);
  const totalFood = rows.reduce((s, r) => s + r.mealCost, 0);
  const totalShared = rows.reduce((s, r) => s + r.shared, 0);
  const totalPaid = rows.reduce((s, r) => s + r.deposits, 0);
  const totalBalance = rows.reduce((s, r) => s + r.balance, 0);

  const sumItems = [
    { label: "Total Meals", value: String(totalMeals) },
    { label: "Food Expenses", value: formatCurrencyPdf(totalFood) },
    { label: "Shared Bills", value: formatCurrencyPdf(totalShared) },
    { label: "Total Collected", value: formatCurrencyPdf(totalPaid) },
    {
      label: "Net Balance",
      value:
        totalBalance < 0
          ? `-${formatCurrencyPdf(Math.abs(totalBalance))}`
          : formatCurrencyPdf(totalBalance),
    },
  ];

  const colW = contentW / sumItems.length;
  const sumY = 32;
  doc.setTextColor(60, 60, 60);

  sumItems.forEach((item, i) => {
    const x = margin + i * colW;
    doc.setFillColor(240, 253, 244); // green-50
    doc.roundedRect(x + 1, sumY, colW - 2, 16, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(16, 185, 129);
    doc.text(item.value, x + colW / 2, sumY + 7, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 100, 100);
    doc.text(item.label, x + colW / 2, sumY + 13, { align: "center" });
  });

  // ── Members table ────────────────────────────────────────────────────────
  const tableBody = rows.map((r) => [
    r.name,
    String(r.meals),
    formatCurrencyPdf(r.mealCost),
    formatCurrencyPdf(r.shared),
    formatCurrencyPdf(r.due),
    formatCurrencyPdf(r.deposits),
    r.balance < 0 ? `-${formatCurrencyPdf(Math.abs(r.balance))}` : formatCurrencyPdf(r.balance),
  ]);

  // Totals row
  tableBody.push([
    "TOTAL",
    String(totalMeals),
    formatCurrencyPdf(totalFood),
    formatCurrencyPdf(totalShared),
    formatCurrencyPdf(totalFood + totalShared),
    formatCurrencyPdf(totalPaid),
    totalBalance < 0
      ? `-${formatCurrencyPdf(Math.abs(totalBalance))}`
      : formatCurrencyPdf(totalBalance),
  ]);

  autoTable(doc, {
    startY: sumY + 20,
    head: [["Member", "Meals", "Food Cost", "Shared Bills", "Charges", "Paid", "Balance"]],
    body: tableBody,
    margin: { left: margin, right: margin },
    styles: {
      fontSize: 8,
      cellPadding: 3,
      lineColor: [220, 220, 220],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [16, 185, 129],
      textColor: 255,
      fontStyle: "bold",
      halign: "center",
    },
    alternateRowStyles: { fillColor: [245, 255, 245] },
    columnStyles: {
      0: { halign: "left", fontStyle: "bold" },
      1: { halign: "center" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
      6: { halign: "right" },
    },
    // Bold last row (totals)
    didParseCell(data) {
      if (data.row.index === tableBody.length - 1) {
        data.cell.styles.fontStyle = "bold";
      }
    },
    willDrawPage(data) {
      data.settings.margin.top = 10;
    },
  });

  // ── Footer ───────────────────────────────────────────────────────────────
  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? pageH - 20;
  const footerY = Math.min(finalY + 8, pageH - 10);

  doc.setFontSize(7);
  doc.setTextColor(160, 160, 160);
  doc.text("This is a computer-generated statement. No signature required.", pageW / 2, footerY, {
    align: "center",
  });
  doc.text(`Page 1`, pageW - margin, footerY, { align: "right" });

  doc.save(`mess-statement-${month}.pdf`);
}

interface ExportDialogProps {
  rows: ExportRow[];
  month: string;
  label?: string;
}

export function ExportDialog({ rows, month, label = "Export" }: ExportDialogProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState<"pdf" | "excel" | null>(null);
  const w = useWorkspace();

  async function handlePdf() {
    setLoading("pdf");
    try {
      await exportPdf(rows, month, w.mess?.name ?? "Shared Table Ledger");
      toast.success("PDF statement downloaded");
    } catch (err) {
      console.error("PDF export failed:", err);
      toast.error("PDF export failed. Please try again.");
    } finally {
      setLoading(null);
      setOpen(false);
    }
  }

  function handleExcel() {
    setLoading("excel");
    try {
      exportLedger(rows, month);
      toast.success("Excel (CSV) statement downloaded");
    } finally {
      setLoading(null);
      setOpen(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Download className="h-4 w-4" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Download Statement</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Choose your preferred format for the monthly statement.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {/* PDF */}
          <button
            onClick={handlePdf}
            disabled={loading !== null}
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-transparent bg-primary-soft p-5 text-primary transition hover:border-primary/40 hover:bg-primary-soft/80 disabled:opacity-60"
          >
            {loading === "pdf" ? (
              <Loader2 className="h-8 w-8 animate-spin" />
            ) : (
              <FileText className="h-8 w-8" />
            )}
            <span className="text-sm font-bold">PDF</span>
            <span className="text-xs text-primary/70 text-center">
              Professional report with branding &amp; summary
            </span>
          </button>

          {/* Excel / CSV */}
          <button
            onClick={handleExcel}
            disabled={loading !== null}
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-transparent bg-mint p-5 text-mint-foreground transition hover:border-mint-foreground/30 hover:bg-mint/80 disabled:opacity-60"
          >
            {loading === "excel" ? (
              <Loader2 className="h-8 w-8 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-8 w-8" />
            )}
            <span className="text-sm font-bold">Excel</span>
            <span className="text-xs text-mint-foreground/70 text-center">
              CSV file compatible with Excel &amp; Google Sheets
            </span>
          </button>
        </div>
        <p className="mt-1 text-center text-xs text-muted-foreground">
          Statement covers{" "}
          <strong>
            {new Date(month + "-01").toLocaleString("en-GB", {
              month: "long",
              year: "numeric",
            })}
          </strong>
        </p>
      </DialogContent>
    </Dialog>
  );
}
