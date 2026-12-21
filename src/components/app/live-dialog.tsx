import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  Loader2,
  Pencil,
  Trash2,
  Layers,
  Receipt,
  ClipboardPaste,
  Sparkles,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useSave, db, today, useMonth, monthLabel, broadcastWorkspaceSync } from "@/lib/data";
import { inferCategoryAndType, parseQuickExpenseLines } from "@/lib/expense-parser";
import { useWorkspace } from "@/lib/workspace";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

function defaultDateForMonth(month: string): string {
  const current = today();
  if (current.startsWith(month)) return current;
  return /^\d{4}-\d{2}$/.test(month) ? `${month}-01` : current;
}

const DEFAULT_MEAL_CATS = [
  "Rice",
  "Vegetables",
  "Fish & meat",
  "Eggs",
  "Cooking oil",
  "Spices",
  "Other food",
];

const DEFAULT_HOUSE_CATS = ["Wi-Fi", "Electricity", "Gas", "Water", "Cleaning", "Other household"];

const PAYMENT_METHODS = ["Cash", "bKash", "Nagad", "Rocket", "Bank transfer"];

interface BulkExpenseRow {
  key: string;
  date: string;
  type: "meal" | "household";
  category: string;
  description: string;
  amount: string;
  method: string;
  manualCategory?: boolean;
}

interface BulkSubmitItem {
  date: string;
  type: "meal" | "household";
  category: string;
  description: string;
  amount: number;
  method: string;
}

function nextRowKey(): string {
  return `row_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

interface BulkPaymentDraft {
  amount: string;
  reference: string;
}

export function LiveDialog({
  kind,
  defaultMemberId,
  defaultAmount,
  trigger,
}: {
  kind: "member" | "expense" | "payment";
  defaultMemberId?: string;
  defaultAmount?: number;
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"meal" | "household">("meal");
  const [expenseMode, setExpenseMode] = useState<"single" | "bulk">("single");
  const [paymentMode, setPaymentMode] = useState<"single" | "bulk">("single");
  const w = useWorkspace();
  const { setMonth } = useMonth();
  const qc = useQueryClient();
  const [date, setDate] = useState(() => defaultDateForMonth(w.month));
  const [bulkDefaultDate, setBulkDefaultDate] = useState(() => defaultDateForMonth(w.month));
  const [bulkDefaultMethod, setBulkDefaultMethod] = useState("Cash");
  const [payDefaultDate, setPayDefaultDate] = useState(() => defaultDateForMonth(w.month));
  const [payDefaultMethod, setPayDefaultMethod] = useState("Cash");
  const [selectedMemberId, setSelectedMemberId] = useState(() => defaultMemberId ?? "");
  const [singleAmount, setSingleAmount] = useState(() =>
    defaultAmount && defaultAmount > 0 ? String(Math.round(defaultAmount * 100) / 100) : "",
  );
  const [bulkPayments, setBulkPayments] = useState<Record<string, BulkPaymentDraft>>({});
  const [showQuickPaste, setShowQuickPaste] = useState(false);
  const [quickPasteText, setQuickPasteText] = useState("");
  const [showPerRowOverrides, setShowPerRowOverrides] = useState(false);
  const amountInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const descInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const getCategoriesForType = useCallback(
    (expenseType: "meal" | "household"): string[] => {
      const configured =
        expenseType === "meal" ? w.mess?.meal_categories : w.mess?.household_categories;
      if (configured && configured.length > 0) return configured;
      return expenseType === "meal" ? DEFAULT_MEAL_CATS : DEFAULT_HOUSE_CATS;
    },
    [w.mess?.meal_categories, w.mess?.household_categories],
  );

  const mealCategories = useMemo(() => getCategoriesForType("meal"), [getCategoriesForType]);
  const householdCategories = useMemo(
    () => getCategoriesForType("household"),
    [getCategoriesForType],
  );

  const makeBulkRow = useCallback(
    (
      rowDate: string,
      rowMethod: string,
      rowType: "meal" | "household" = "meal",
      category?: string,
      manualCategory = false,
    ): BulkExpenseRow => ({
      key: nextRowKey(),
      date: rowDate,
      type: rowType,
      category: category ?? getCategoriesForType(rowType)[0] ?? "Other",
      description: "",
      amount: "",
      method: rowMethod,
      manualCategory,
    }),
    [getCategoriesForType],
  );

  const [bulkRows, setBulkRows] = useState<BulkExpenseRow[]>(() => {
    const initialDate = defaultDateForMonth(w.month);
    return [
      {
        key: nextRowKey(),
        date: initialDate,
        type: "meal",
        category: DEFAULT_MEAL_CATS[0]!,
        description: "",
        amount: "",
        method: "Cash",
      },
      {
        key: nextRowKey(),
        date: initialDate,
        type: "meal",
        category: DEFAULT_MEAL_CATS[1] ?? DEFAULT_MEAL_CATS[0]!,
        description: "",
        amount: "",
        method: "Cash",
      },
    ];
  });

  useEffect(() => {
    const d = defaultDateForMonth(w.month);
    setDate(d);
    setBulkDefaultDate(d);
    setPayDefaultDate(d);
  }, [w.month]);

  const focusFieldLater = useCallback(
    (mapRef: React.MutableRefObject<Record<string, HTMLInputElement | null>>, rowKey: string) => {
      setTimeout(() => {
        mapRef.current[rowKey]?.focus();
      }, 0);
    },
    [],
  );

  const resetBulkRows = useCallback(
    (initialDate: string) => {
      setBulkDefaultDate(initialDate);
      setBulkDefaultMethod("Cash");
      setShowQuickPaste(false);
      setQuickPasteText("");
      setShowPerRowOverrides(false);
      const cats = getCategoriesForType("meal");
      setBulkRows([
        makeBulkRow(initialDate, "Cash", "meal", cats[0]),
        makeBulkRow(initialDate, "Cash", "meal", cats[1] ?? cats[0]),
      ]);
    },
    [getCategoriesForType, makeBulkRow],
  );

  const eligibleMembers = useMemo(
    () => w.members.filter((m) => m.status === "active"),
    [w.members],
  );

  const handleOpenChange = (isOpen: boolean) => {
    setOpen(isOpen);
    if (isOpen) {
      const d = defaultDateForMonth(w.month);
      setDate(d);
      setExpenseMode("single");
      setPaymentMode("single");
      setPayDefaultDate(d);
      setPayDefaultMethod("Cash");
      setSelectedMemberId(defaultMemberId || eligibleMembers[0]?.id || "");
      setSingleAmount(
        defaultAmount && defaultAmount > 0 ? String(Math.round(defaultAmount * 100) / 100) : "",
      );
      setBulkPayments({});
      resetBulkRows(d);
    }
  };

  const save = useSave(async (f: FormData) => {
    const val = (k: string) => String(f.get(k) ?? "").trim();

    if (kind === "member") {
      const name = val("name");
      if (name.length < 1 || name.length > 80)
        throw new Error("Member name must be between 1 and 80 characters.");
      return await db.from("mess_members").insert({
        name,
        phone: val("phone").slice(0, 30),
        room: val("room").slice(0, 30),
      });
    }

    if (kind === "expense") {
      const expenseDate = val("date");
      const category = val("category");
      const amount = Number(val("amount"));
      if (!expenseDate) throw new Error("Please select a valid date.");
      if (!category) throw new Error("Please select an expense category.");
      if (isNaN(amount) || amount <= 0 || amount >= 10000000) {
        throw new Error("Please enter a valid amount between ৳0.01 and ৳9,999,999.");
      }
      return await db.from("mess_expenses").insert({
        date: expenseDate,
        type,
        category: category.slice(0, 60),
        description: val("description").slice(0, 300),
        amount,
        method: val("method") || "Cash",
      });
    }

    const member_id = val("member_id");
    const payDate = val("date");
    const amount = Number(val("amount"));
    if (!member_id) throw new Error("Please select a member.");
    if (!payDate) throw new Error("Please select a valid date.");
    if (isNaN(amount) || amount <= 0 || amount >= 10000000) {
      throw new Error("Please enter a valid amount between ৳0.01 and ৳9,999,999.");
    }
    return await db.from("payments").insert({
      member_id,
      date: payDate,
      amount,
      method: val("method") || "Cash",
      reference: val("reference").slice(0, 100),
    });
  }, "Record saved");

  const bulkSummary = useMemo(() => {
    let foodTotal = 0;
    let householdTotal = 0;
    let readyCount = 0;
    for (const r of bulkRows) {
      const amt = Number(r.amount);
      if (Number.isFinite(amt) && amt > 0) {
        readyCount += 1;
        if (r.type === "meal") foodTotal += amt;
        else householdTotal += amt;
      }
    }
    return {
      readyCount,
      foodTotal,
      householdTotal,
      grandTotal: foodTotal + householdTotal,
    };
  }, [bulkRows]);

  const parsedQuickResult = useMemo(
    () =>
      parseQuickExpenseLines(
        quickPasteText,
        mealCategories,
        householdCategories,
        bulkDefaultDate,
        bulkDefaultMethod,
      ),
    [quickPasteText, mealCategories, householdCategories, bulkDefaultDate, bulkDefaultMethod],
  );

  const parsedQuickTotal = useMemo(
    () => parsedQuickResult.items.reduce((sum, item) => sum + item.amount, 0),
    [parsedQuickResult.items],
  );

  const saveBulk = useMutation({
    mutationFn: async (directItems?: BulkSubmitItem[]) => {
      let payload: BulkSubmitItem[];

      if (directItems && directItems.length > 0) {
        payload = directItems;
      } else {
        const nonEmptyRows: Array<{ index: number; row: BulkExpenseRow }> = [];
        bulkRows.forEach((row, index) => {
          const hasAmount = row.amount.trim() !== "";
          const hasDescription = row.description.trim() !== "";
          if (hasAmount || hasDescription) {
            nonEmptyRows.push({ index, row });
          }
        });

        if (nonEmptyRows.length === 0) {
          throw new Error("Please enter at least one expense amount.");
        }

        payload = nonEmptyRows.map(({ index, row }) => {
          const rowNum = index + 1;
          const rowDate = (showPerRowOverrides ? row.date : bulkDefaultDate).trim();
          const category = row.category.trim();
          const amount = Number(row.amount);

          if (!rowDate || !/^\d{4}-\d{2}-\d{2}$/.test(rowDate)) {
            throw new Error(`Expense #${rowNum}: Please select a valid date.`);
          }
          if (!category) {
            throw new Error(`Expense #${rowNum}: Please select an expense category.`);
          }
          if (!Number.isFinite(amount) || amount <= 0 || amount >= 10000000) {
            throw new Error(
              `Expense #${rowNum}: Please enter a valid amount between ৳0.01 and ৳9,999,999.`,
            );
          }

          return {
            date: rowDate,
            type: row.type,
            category: category.slice(0, 60),
            description: row.description.trim().slice(0, 300),
            amount,
            method: (showPerRowOverrides ? row.method : bulkDefaultMethod) || "Cash",
          };
        });
      }

      const res = await db.from("mess_expenses").insert(payload);
      if (res && (res as { error?: { message?: string } }).error) {
        throw new Error((res as { error: { message: string } }).error.message);
      }

      const totalAmount = payload.reduce((sum, item) => sum + item.amount, 0);
      return {
        count: payload.length,
        totalAmount,
        months: Array.from(new Set(payload.map((p) => p.date.slice(0, 7)))),
      };
    },
    onSuccess: (result) => {
      toast.success(
        `${result.count} ${result.count === 1 ? "expense" : "expenses"} saved (Total ৳${result.totalAmount.toLocaleString("en-IN")})`,
      );
      qc.invalidateQueries();
      broadcastWorkspaceSync(w.mess?.id);
      if (
        result.months.length > 0 &&
        !result.months.includes(w.month) &&
        /^\d{4}-\d{2}$/.test(result.months[0]!)
      ) {
        setMonth(result.months[0]!);
      }
      resetBulkRows(defaultDateForMonth(w.month));
      setOpen(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleQuickCategoryChip = useCallback(
    (chipType: "meal" | "household", chipCategory: string) => {
      let targetKey: string | null = null;
      setBulkRows((rows) => {
        const untouchedIdx = rows.findIndex(
          (r) => r.amount.trim() === "" && r.description.trim() === "" && !r.manualCategory,
        );
        if (untouchedIdx >= 0) {
          const existing = rows[untouchedIdx]!;
          targetKey = existing.key;
          return rows.map((r, idx) =>
            idx === untouchedIdx
              ? { ...r, type: chipType, category: chipCategory, manualCategory: true }
              : r,
          );
        }
        if (rows.length >= 50) return rows;
        const created = makeBulkRow(
          bulkDefaultDate,
          bulkDefaultMethod,
          chipType,
          chipCategory,
          true,
        );
        targetKey = created.key;
        return [...rows, created];
      });
      setTimeout(() => {
        if (targetKey) {
          amountInputRefs.current[targetKey]?.focus();
        }
      }, 0);
    },
    [bulkDefaultDate, bulkDefaultMethod, makeBulkRow],
  );

  const handleLoadFoodPreset = useCallback(() => {
    const presetCats = mealCategories.filter((c) => !/^other/i.test(c));
    const list = presetCats.length > 0 ? presetCats : mealCategories;
    const presetRows = list.map((cat) =>
      makeBulkRow(bulkDefaultDate, bulkDefaultMethod, "meal", cat, true),
    );
    setBulkRows((rows) => {
      const filled = rows.filter((r) => r.amount.trim() !== "" || r.description.trim() !== "");
      const existingCats = new Set(filled.filter((r) => r.type === "meal").map((r) => r.category));
      const additions = presetRows.filter((p) => !existingCats.has(p.category));
      const merged = [...filled, ...additions].slice(0, 50);
      const focusRow = additions[0] ?? merged[0];
      if (focusRow) {
        focusFieldLater(amountInputRefs, focusRow.key);
      }
      return merged.length > 0 ? merged : presetRows;
    });
  }, [bulkDefaultDate, bulkDefaultMethod, focusFieldLater, makeBulkRow, mealCategories]);

  const handleApplyQuickPasteToSheet = useCallback(() => {
    if (parsedQuickResult.items.length === 0) return;
    const hasCustomDateOrMethod = parsedQuickResult.items.some(
      (item) => item.date !== bulkDefaultDate || item.method !== bulkDefaultMethod,
    );
    if (hasCustomDateOrMethod) {
      setShowPerRowOverrides(true);
    }
    const newRows: BulkExpenseRow[] = parsedQuickResult.items.map((item) => ({
      key: nextRowKey(),
      date: item.date,
      type: item.type,
      category: item.category,
      description: item.description,
      amount: String(item.amount),
      method: item.method,
      manualCategory: true,
    }));
    setBulkRows((rows) => {
      const nonEmpty = rows.filter((r) => r.amount.trim() !== "" || r.description.trim() !== "");
      return [...nonEmpty, ...newRows].slice(0, 50);
    });
    setQuickPasteText("");
    setShowQuickPaste(false);
  }, [bulkDefaultDate, bulkDefaultMethod, parsedQuickResult.items]);

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number, field: "desc" | "amount") => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (field === "desc") {
        const currentKey = bulkRows[rowIndex]?.key;
        if (currentKey) {
          amountInputRefs.current[currentKey]?.focus();
        }
        return;
      }
      const nextRow = bulkRows[rowIndex + 1];
      if (nextRow) {
        if (nextRow.description.trim() === "" && !nextRow.manualCategory) {
          descInputRefs.current[nextRow.key]?.focus();
        } else {
          amountInputRefs.current[nextRow.key]?.focus();
        }
        return;
      }
      if (bulkRows.length < 50) {
        const prevType = bulkRows[rowIndex]?.type ?? "meal";
        const added = makeBulkRow(bulkDefaultDate, bulkDefaultMethod, prevType);
        setBulkRows((rows) => [...rows, added]);
        focusFieldLater(descInputRefs, added.key);
      }
    },
    [bulkDefaultDate, bulkDefaultMethod, bulkRows, focusFieldLater, makeBulkRow],
  );

  const bulkPaymentSummary = useMemo(() => {
    let count = 0;
    let total = 0;
    for (const m of eligibleMembers) {
      const amt = Number(bulkPayments[m.id]?.amount ?? "");
      if (Number.isFinite(amt) && amt > 0) {
        count += 1;
        total += amt;
      }
    }
    return { count, total: Math.round(total * 100) / 100 };
  }, [bulkPayments, eligibleMembers]);

  const saveBulkPayments = useMutation({
    mutationFn: async () => {
      const payDate = payDefaultDate.trim();
      if (!payDate || !/^\d{4}-\d{2}-\d{2}$/.test(payDate)) {
        throw new Error("Please select a valid date.");
      }

      const payload: Array<{
        member_id: string;
        date: string;
        amount: number;
        method: string;
        reference: string;
      }> = [];

      for (const m of eligibleMembers) {
        const entry = bulkPayments[m.id];
        const rawAmt = entry?.amount?.trim() ?? "";
        const rawRef = entry?.reference?.trim() ?? "";
        if (!rawAmt && !rawRef) continue;
        const amt = Number(rawAmt);
        if (!Number.isFinite(amt) || amt <= 0 || amt >= 10000000) {
          throw new Error(`${m.name}: Please enter a valid amount between ৳0.01 and ৳9,999,999.`);
        }
        payload.push({
          member_id: m.id,
          date: payDate,
          amount: Math.round(amt * 100) / 100,
          method: payDefaultMethod || "Cash",
          reference: rawRef.slice(0, 100),
        });
      }

      if (payload.length === 0) {
        throw new Error("Please enter at least one member payment amount.");
      }

      const res = await db.from("payments").insert(payload);
      if (res && (res as { error?: { message?: string } }).error) {
        throw new Error((res as { error: { message: string } }).error.message);
      }

      const totalAmount = payload.reduce((sum, p) => sum + p.amount, 0);
      return {
        count: payload.length,
        totalAmount: Math.round(totalAmount * 100) / 100,
        savedMonth: payDate.slice(0, 7),
      };
    },
    onSuccess: (result) => {
      toast.success(
        `${result.count} ${result.count === 1 ? "payment" : "payments"} saved (Total ৳${result.totalAmount.toLocaleString("en-IN")})`,
      );
      qc.invalidateQueries();
      broadcastWorkspaceSync(w.mess?.id);
      if (/^\d{4}-\d{2}$/.test(result.savedMonth) && result.savedMonth !== w.month) {
        setMonth(result.savedMonth);
      }
      setBulkPayments({});
      setOpen(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!w.isAdmin) return null;

  const title =
    kind === "member" ? "Add member" : kind === "expense" ? "Add expense" : "Add payment";
  const selectClass =
    "mt-2 h-11 w-full rounded-xl border bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary";
  const compactSelectClass =
    "h-9 w-full rounded-lg border bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary";

  const availableCategories = getCategoriesForType(type);
  const isBulkExpense = kind === "expense" && expenseMode === "bulk";
  const isBulkPayment = kind === "payment" && paymentMode === "bulk";
  const activeSelectedMemberId =
    selectedMemberId || defaultMemberId || eligibleMembers[0]?.id || "";
  const selectedLedgerRow = w.ledger.find((l) => l.id === activeSelectedMemberId);
  const selectedDueAmount =
    selectedLedgerRow && selectedLedgerRow.balance < -0.01
      ? Math.round(Math.abs(selectedLedgerRow.balance) * 100) / 100
      : 0;
  const quickChips = [
    ...mealCategories.slice(0, 5).map((cat) => ({ type: "meal" as const, cat })),
    ...householdCategories.slice(0, 3).map((cat) => ({ type: "household" as const, cat })),
  ];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger || (
          <Button>
            <Plus />
            {title}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        className={cn(
          "w-[95vw] max-h-[90dvh] overflow-y-auto p-4 sm:p-6 rounded-2xl sm:rounded-3xl transition-all",
          isBulkExpense ? "max-w-4xl" : isBulkPayment ? "max-w-2xl" : "max-w-md",
        )}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        {(kind === "expense" || (kind === "payment" && !defaultMemberId)) && (
          <div
            role="tablist"
            aria-label={kind === "expense" ? "Expense entry mode" : "Payment entry mode"}
            className="grid grid-cols-2 gap-1.5 rounded-xl bg-secondary/70 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={
                kind === "expense" ? expenseMode === "single" : paymentMode === "single"
              }
              onClick={() =>
                kind === "expense" ? setExpenseMode("single") : setPaymentMode("single")
              }
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition",
                (kind === "expense" ? expenseMode === "single" : paymentMode === "single")
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Receipt className="h-3.5 w-3.5" />
              One by one
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={kind === "expense" ? expenseMode === "bulk" : paymentMode === "bulk"}
              onClick={() => (kind === "expense" ? setExpenseMode("bulk") : setPaymentMode("bulk"))}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition",
                (kind === "expense" ? expenseMode === "bulk" : paymentMode === "bulk")
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              Multiple at once
            </button>
          </div>
        )}

        {isBulkExpense ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveBulk.mutate(undefined);
            }}
            className="space-y-3"
          >
            <div className="flex flex-wrap items-end gap-2.5 rounded-2xl border bg-secondary/30 p-3">
              <div className="min-w-[140px] flex-1">
                <Label htmlFor="bulk-default-date" className="text-[11px] font-semibold">
                  Date
                </Label>
                <Input
                  id="bulk-default-date"
                  type="date"
                  value={bulkDefaultDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    const prevDate = bulkDefaultDate;
                    setBulkDefaultDate(nextDate);
                    setBulkRows((rows) =>
                      rows.map((r) => (r.date === prevDate ? { ...r, date: nextDate } : r)),
                    );
                  }}
                  className="mt-1 h-9 bg-card text-xs"
                />
              </div>

              <div className="min-w-[130px] flex-1">
                <Label htmlFor="bulk-default-method" className="text-[11px] font-semibold">
                  Payment method
                </Label>
                <select
                  id="bulk-default-method"
                  value={bulkDefaultMethod}
                  onChange={(e) => {
                    const nextMethod = e.target.value;
                    const prevMethod = bulkDefaultMethod;
                    setBulkDefaultMethod(nextMethod);
                    setBulkRows((rows) =>
                      rows.map((r) => (r.method === prevMethod ? { ...r, method: nextMethod } : r)),
                    );
                  }}
                  className={cn(compactSelectClass, "mt-1")}
                >
                  {PAYMENT_METHODS.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant={showQuickPaste ? "default" : "outline"}
                  size="sm"
                  className="h-9 gap-1.5 text-xs font-semibold"
                  onClick={() => setShowQuickPaste((v) => !v)}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Paste list
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 text-xs font-semibold"
                  onClick={handleLoadFoodPreset}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Load food preset
                </Button>
              </div>
            </div>

            {showQuickPaste && (
              <div className="rounded-2xl border border-primary/25 bg-primary-soft/40 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="bulk-quick-paste" className="text-xs font-semibold">
                    Type or paste lines (supports math like 200+50 or 3*120)
                  </Label>
                  <span className="text-[11px] text-muted-foreground">
                    Auto-detects Food vs Household category
                  </span>
                </div>
                <textarea
                  id="bulk-quick-paste"
                  aria-label="Paste expense list"
                  rows={4}
                  value={quickPasteText}
                  onChange={(e) => setQuickPasteText(e.target.value)}
                  placeholder={"Rice 1650\nChicken 650\nVegetables 200+50\nWi-Fi 1000"}
                  className="w-full rounded-xl border bg-card p-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    {parsedQuickResult.items.length > 0 ? (
                      <span className="font-semibold text-foreground">
                        {parsedQuickResult.items.length}{" "}
                        {parsedQuickResult.items.length === 1 ? "item" : "items"} ready (৳
                        {parsedQuickTotal.toLocaleString("en-IN")})
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        Write one item and amount per line
                      </span>
                    )}
                    {parsedQuickResult.skippedLines.length > 0 && (
                      <span className="ml-2 text-amber-600 dark:text-amber-400">
                        · {parsedQuickResult.skippedLines.length} line(s) missing amount
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs font-semibold"
                      disabled={parsedQuickResult.items.length === 0}
                      onClick={handleApplyQuickPasteToSheet}
                    >
                      Add to sheet
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 gap-1 text-xs font-semibold"
                      disabled={saveBulk.isPending || parsedQuickResult.items.length === 0}
                      onClick={() => saveBulk.mutate(parsedQuickResult.items)}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Save parsed now
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {quickChips.map(({ type: chipType, cat }) => (
                  <button
                    key={`${chipType}-${cat}`}
                    type="button"
                    onClick={() => handleQuickCategoryChip(chipType, cat)}
                    className="rounded-lg border bg-card px-2 py-1 text-[11px] font-medium text-foreground transition hover:border-primary hover:bg-primary-soft/50"
                  >
                    + {cat}
                  </button>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground select-none">
                <input
                  type="checkbox"
                  checked={showPerRowOverrides}
                  onChange={(e) => setShowPerRowOverrides(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border"
                />
                Per-row date & method
              </label>
            </div>

            <div className="rounded-2xl border bg-card overflow-hidden">
              <div className="hidden sm:grid sm:grid-cols-[28px_108px_140px_1fr_118px_32px] items-center gap-2 border-b bg-secondary/40 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span>#</span>
                <span>Type</span>
                <span>Category</span>
                <span>Description</span>
                <span className="text-right">Amount (৳)</span>
                <span />
              </div>

              <div className="divide-y">
                {bulkRows.map((row, index) => {
                  const rowCategories = getCategoriesForType(row.type);
                  return (
                    <div key={row.key} className="px-3 py-2 space-y-2">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[28px_108px_140px_1fr_118px_32px] sm:items-center">
                        <div className="flex items-center justify-between sm:justify-start">
                          <span className="text-xs font-bold text-muted-foreground">
                            {index + 1}
                          </span>
                          {bulkRows.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive sm:hidden"
                              aria-label={`Remove row ${index + 1}`}
                              onClick={() =>
                                setBulkRows((rows) => rows.filter((r) => r.key !== row.key))
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>

                        <select
                          aria-label="Type"
                          value={row.type}
                          onChange={(e) => {
                            const nextType = e.target.value as "meal" | "household";
                            const cats = getCategoriesForType(nextType);
                            setBulkRows((rows) =>
                              rows.map((r) =>
                                r.key === row.key
                                  ? {
                                      ...r,
                                      type: nextType,
                                      manualCategory: true,
                                      category: cats.includes(r.category)
                                        ? r.category
                                        : (cats[0] ?? "Other"),
                                    }
                                  : r,
                              ),
                            );
                          }}
                          className={compactSelectClass}
                        >
                          <option value="meal">Food</option>
                          <option value="household">Household</option>
                        </select>

                        <select
                          aria-label="Category"
                          value={row.category}
                          onChange={(e) => {
                            const nextCat = e.target.value;
                            setBulkRows((rows) =>
                              rows.map((r) =>
                                r.key === row.key
                                  ? { ...r, category: nextCat, manualCategory: true }
                                  : r,
                              ),
                            );
                          }}
                          className={compactSelectClass}
                        >
                          {rowCategories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>

                        <Input
                          ref={(el) => {
                            descInputRefs.current[row.key] = el;
                          }}
                          aria-label="Description (optional)"
                          maxLength={300}
                          placeholder="Item or note (e.g. Chicken, Wi-Fi)"
                          value={row.description}
                          onKeyDown={(e) => handleRowKeyDown(e, index, "desc")}
                          onChange={(e) => {
                            const nextDesc = e.target.value;
                            setBulkRows((rows) =>
                              rows.map((r) => {
                                if (r.key !== row.key) return r;
                                if (!r.manualCategory) {
                                  const inferred = inferCategoryAndType(
                                    nextDesc,
                                    mealCategories,
                                    householdCategories,
                                  );
                                  if (inferred.matched) {
                                    return {
                                      ...r,
                                      description: nextDesc,
                                      type: inferred.type,
                                      category: inferred.category,
                                    };
                                  }
                                }
                                return { ...r, description: nextDesc };
                              }),
                            );
                          }}
                          className="h-9 text-xs"
                        />

                        <Input
                          ref={(el) => {
                            amountInputRefs.current[row.key] = el;
                          }}
                          aria-label="Amount (৳)"
                          type="number"
                          min="0.01"
                          max="9999999.99"
                          step="0.01"
                          placeholder="0.00"
                          value={row.amount}
                          onKeyDown={(e) => handleRowKeyDown(e, index, "amount")}
                          onChange={(e) => {
                            const nextAmt = e.target.value;
                            setBulkRows((rows) =>
                              rows.map((r) => (r.key === row.key ? { ...r, amount: nextAmt } : r)),
                            );
                          }}
                          className="h-9 text-right text-xs font-semibold tabular-nums"
                        />

                        <div className="hidden sm:flex justify-end">
                          {bulkRows.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              aria-label={`Remove expense row ${index + 1}`}
                              onClick={() =>
                                setBulkRows((rows) => rows.filter((r) => r.key !== row.key))
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </div>

                      {showPerRowOverrides && (
                        <div className="grid grid-cols-2 gap-2 sm:pl-9">
                          <Input
                            aria-label={`Date for row ${index + 1}`}
                            type="date"
                            value={row.date}
                            onChange={(e) => {
                              const nextDate = e.target.value;
                              setBulkRows((rows) =>
                                rows.map((r) => (r.key === row.key ? { ...r, date: nextDate } : r)),
                              );
                            }}
                            className="h-8 text-xs"
                          />
                          <select
                            aria-label={`Method for row ${index + 1}`}
                            value={row.method}
                            onChange={(e) => {
                              const nextMethod = e.target.value;
                              setBulkRows((rows) =>
                                rows.map((r) =>
                                  r.key === row.key ? { ...r, method: nextMethod } : r,
                                ),
                              );
                            }}
                            className="h-8 w-full rounded-lg border bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary"
                          >
                            {PAYMENT_METHODS.map((x) => (
                              <option key={x} value={x}>
                                {x}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 border-dashed text-xs font-semibold"
                disabled={bulkRows.length >= 50}
                onClick={() => {
                  const created = makeBulkRow(
                    bulkDefaultDate,
                    bulkDefaultMethod,
                    bulkRows[bulkRows.length - 1]?.type ?? "meal",
                  );
                  setBulkRows((rows) => [...rows, created]);
                  focusFieldLater(descInputRefs, created.key);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add another expense
              </Button>
              <span className="hidden sm:inline text-[11px] text-muted-foreground">
                Tip: Press Enter after amount to jump to the next row
              </span>
            </div>

            <div className="rounded-2xl border border-primary/20 bg-primary-soft/60 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  {bulkSummary.readyCount} {bulkSummary.readyCount === 1 ? "expense" : "expenses"}{" "}
                  calculated
                </span>
                <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                  <span>Food: ৳{bulkSummary.foodTotal.toLocaleString("en-IN")}</span>
                  <span>Household: ৳{bulkSummary.householdTotal.toLocaleString("en-IN")}</span>
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-primary/15 pt-2">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Batch Total
                </span>
                <span className="text-lg font-extrabold text-foreground">
                  ৳{bulkSummary.grandTotal.toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={saveBulk.isPending || bulkSummary.readyCount === 0}
            >
              {saveBulk.isPending && <Loader2 className="animate-spin" />}
              {bulkSummary.readyCount > 0
                ? `Save ${bulkSummary.readyCount} ${bulkSummary.readyCount === 1 ? "Expense" : "Expenses"} (৳${bulkSummary.grandTotal.toLocaleString("en-IN")})`
                : "Save Expenses"}
            </Button>
          </form>
        ) : isBulkPayment ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveBulkPayments.mutate();
            }}
            className="space-y-3"
          >
            <div className="flex flex-wrap items-end gap-2.5 rounded-2xl border bg-secondary/30 p-3">
              <div className="min-w-[140px] flex-1">
                <Label htmlFor="bulk-pay-date" className="text-[11px] font-semibold">
                  Date
                </Label>
                <Input
                  id="bulk-pay-date"
                  type="date"
                  value={payDefaultDate}
                  onChange={(e) => setPayDefaultDate(e.target.value)}
                  className="mt-1 h-9 bg-card text-xs"
                />
              </div>
              <div className="min-w-[130px] flex-1">
                <Label htmlFor="bulk-pay-method" className="text-[11px] font-semibold">
                  Payment method
                </Label>
                <select
                  id="bulk-pay-method"
                  value={payDefaultMethod}
                  onChange={(e) => setPayDefaultMethod(e.target.value)}
                  className={cn(compactSelectClass, "mt-1")}
                >
                  {PAYMENT_METHODS.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 text-xs font-semibold"
                onClick={() => {
                  const next: Record<string, BulkPaymentDraft> = {};
                  let filled = 0;
                  for (const m of eligibleMembers) {
                    const ledgerRow = w.ledger.find((l) => l.id === m.id);
                    const due =
                      ledgerRow && ledgerRow.balance < -0.01
                        ? Math.round(Math.abs(ledgerRow.balance) * 100) / 100
                        : 0;
                    if (due > 0) {
                      filled += 1;
                      next[m.id] = {
                        amount: String(due),
                        reference: bulkPayments[m.id]?.reference ?? "",
                      };
                    }
                  }
                  setBulkPayments(next);
                  if (filled === 0) {
                    toast.message("No members currently have a due balance.");
                  }
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Fill all dues
              </Button>
            </div>

            {eligibleMembers.length === 0 ? (
              <p className="text-sm text-destructive py-4 text-center">
                No active members found. Please add a member first.
              </p>
            ) : (
              <div className="rounded-2xl border bg-card divide-y max-h-[45dvh] overflow-y-auto">
                {eligibleMembers.map((m) => {
                  const ledgerRow = w.ledger.find((l) => l.id === m.id);
                  const balance = ledgerRow?.balance ?? 0;
                  const entry = bulkPayments[m.id] ?? { amount: "", reference: "" };
                  return (
                    <div
                      key={m.id}
                      className="grid grid-cols-1 gap-2 px-3 py-2.5 sm:grid-cols-[1.3fr_120px_1fr] sm:items-center"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-foreground">{m.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {balance < -0.01 ? (
                            <span className="text-destructive font-medium">
                              Due ৳{Math.abs(balance).toFixed(0)}
                            </span>
                          ) : balance > 0.01 ? (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              Credit ৳{balance.toFixed(0)}
                            </span>
                          ) : (
                            "Settled"
                          )}
                        </p>
                      </div>
                      <Input
                        aria-label={`Payment amount for ${m.name}`}
                        type="number"
                        min="0.01"
                        max="9999999.99"
                        step="0.01"
                        placeholder="0.00"
                        value={entry.amount}
                        onChange={(e) =>
                          setBulkPayments((prev) => ({
                            ...prev,
                            [m.id]: { ...entry, amount: e.target.value },
                          }))
                        }
                        className="h-9 text-right text-xs font-semibold tabular-nums"
                      />
                      <Input
                        aria-label={`Reference for ${m.name}`}
                        maxLength={100}
                        placeholder="TrxID / Note (optional)"
                        value={entry.reference}
                        onChange={(e) =>
                          setBulkPayments((prev) => ({
                            ...prev,
                            [m.id]: { ...entry, reference: e.target.value },
                          }))
                        }
                        className="h-9 text-xs"
                      />
                    </div>
                  );
                })}
              </div>
            )}

            <div className="rounded-2xl border border-primary/20 bg-primary-soft/60 p-3.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                {bulkPaymentSummary.count} {bulkPaymentSummary.count === 1 ? "payment" : "payments"}{" "}
                calculated
              </span>
              <span className="text-lg font-extrabold text-foreground">
                ৳{bulkPaymentSummary.total.toLocaleString("en-IN")}
              </span>
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={saveBulkPayments.isPending || bulkPaymentSummary.count === 0}
            >
              {saveBulkPayments.isPending && <Loader2 className="animate-spin" />}
              {bulkPaymentSummary.count > 0
                ? `Save ${bulkPaymentSummary.count} ${bulkPaymentSummary.count === 1 ? "Payment" : "Payments"} (৳${bulkPaymentSummary.total.toLocaleString("en-IN")})`
                : "Save Payments"}
            </Button>
          </form>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const formData = new FormData(e.currentTarget);
                const submittedDate = String(formData.get("date") ?? date).trim();
                await save.mutateAsync(formData);
                const savedMonth = submittedDate.slice(0, 7);
                if (
                  kind !== "member" &&
                  /^\d{4}-\d{2}$/.test(savedMonth) &&
                  savedMonth !== w.month
                ) {
                  setMonth(savedMonth);
                }
                setOpen(false);
              } catch {
                // Toast displays error, form remains open for corrections
              }
            }}
            className="space-y-4"
          >
            {kind === "member" ? (
              <>
                <div>
                  <Label htmlFor="name">Full Name</Label>
                  <Input
                    id="name"
                    name="name"
                    required
                    maxLength={80}
                    placeholder="e.g. Tanvir Ahmed"
                    className="mt-2"
                  />
                </div>
                <div>
                  <Label htmlFor="phone">Phone Number (optional)</Label>
                  <Input
                    id="phone"
                    name="phone"
                    maxLength={30}
                    placeholder="e.g. 01700000000"
                    className="mt-2"
                  />
                </div>
                <div>
                  <Label htmlFor="room">Room / Seat (optional)</Label>
                  <Input
                    id="room"
                    name="room"
                    maxLength={30}
                    placeholder="e.g. 302-B"
                    className="mt-2"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <Label htmlFor="date">Date</Label>
                  <Input
                    id="date"
                    name="date"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                    className="mt-2"
                  />
                  {/^\d{4}-\d{2}$/.test(date.slice(0, 7)) && date.slice(0, 7) !== w.month && (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Will be recorded in {monthLabel(date.slice(0, 7))}.
                    </p>
                  )}
                </div>

                {kind === "payment" ? (
                  <div>
                    <Label htmlFor="member_id">Member</Label>
                    {eligibleMembers.length === 0 ? (
                      <p className="mt-2 text-sm text-destructive">
                        No active members found. Please add a member first.
                      </p>
                    ) : (
                      <>
                        <select
                          id="member_id"
                          name="member_id"
                          required
                          value={activeSelectedMemberId}
                          onChange={(e) => setSelectedMemberId(e.target.value)}
                          className={selectClass}
                        >
                          {eligibleMembers.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} {m.room ? `(${m.room})` : ""}
                            </option>
                          ))}
                        </select>
                        {selectedLedgerRow && (
                          <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                            <span className="text-muted-foreground">
                              {selectedDueAmount > 0 ? (
                                <>
                                  Still to pay:{" "}
                                  <strong className="text-destructive">
                                    ৳{selectedDueAmount.toLocaleString("en-IN")}
                                  </strong>
                                </>
                              ) : selectedLedgerRow.balance > 0.01 ? (
                                <>
                                  Credit:{" "}
                                  <strong className="text-emerald-600 dark:text-emerald-400">
                                    ৳{selectedLedgerRow.balance.toFixed(2)}
                                  </strong>
                                </>
                              ) : (
                                "All dues settled"
                              )}
                            </span>
                            {selectedDueAmount > 0 && (
                              <button
                                type="button"
                                onClick={() => setSingleAmount(String(selectedDueAmount))}
                                className="rounded-md border border-primary/30 bg-primary-soft/60 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary-soft"
                              >
                                Fill due (৳{selectedDueAmount.toLocaleString("en-IN")})
                              </button>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    <div>
                      <Label htmlFor="type">Expense Type</Label>
                      <select
                        id="type"
                        value={type}
                        onChange={(e) => setType(e.target.value as "meal" | "household")}
                        className={selectClass}
                      >
                        <option value="meal">Meal / Food Bazar</option>
                        <option value="household">Household Bill / Utility</option>
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="category">Category</Label>
                      <select id="category" name="category" required className={selectClass}>
                        {availableCategories?.map((c: string) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="description">Description (optional)</Label>
                      <Input
                        id="description"
                        name="description"
                        maxLength={300}
                        placeholder="e.g. Weekly chicken and spices"
                        className="mt-2"
                      />
                    </div>
                  </>
                )}

                <div>
                  <Label htmlFor="amount">Amount (৳)</Label>
                  {kind === "payment" ? (
                    <>
                      <Input
                        id="amount"
                        name="amount"
                        type="number"
                        min="0.01"
                        max="9999999.99"
                        step="0.01"
                        required
                        value={singleAmount}
                        onChange={(e) => setSingleAmount(e.target.value)}
                        placeholder="0.00"
                        className="mt-2"
                      />
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {[500, 1000, 2000, 5000].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setSingleAmount(String(preset))}
                            className="rounded-md border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:border-primary hover:text-foreground"
                          >
                            ৳{preset.toLocaleString("en-IN")}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <Input
                      id="amount"
                      name="amount"
                      type="number"
                      min="0.01"
                      max="9999999.99"
                      step="0.01"
                      required
                      placeholder="0.00"
                      className="mt-2"
                    />
                  )}
                </div>

                <div>
                  <Label htmlFor="method">Payment Method</Label>
                  <select id="method" name="method" className={selectClass}>
                    {PAYMENT_METHODS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </div>

                {kind === "payment" && (
                  <div>
                    <Label htmlFor="reference">Reference / TrxID (optional)</Label>
                    <Input
                      id="reference"
                      name="reference"
                      maxLength={100}
                      placeholder="e.g. TrxID 9H4K2M"
                      className="mt-2"
                    />
                  </div>
                )}
              </>
            )}

            <Button
              className="w-full"
              disabled={save.isPending || (kind === "payment" && eligibleMembers.length === 0)}
            >
              {save.isPending && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function EditExpenseDialog({
  expense,
  trigger,
}: {
  expense: {
    id: string;
    date: string;
    type: string;
    category: string;
    description?: string;
    amount: number | string;
    method: string;
  };
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"meal" | "household">(
    expense.type === "household" ? "household" : "meal",
  );
  const [category, setCategory] = useState(expense.category);
  const [date, setDate] = useState(expense.date);
  const [amount, setAmount] = useState(String(expense.amount));
  const [description, setDescription] = useState(expense.description || "");
  const [method, setMethod] = useState(expense.method || "Cash");
  const w = useWorkspace();
  const { setMonth } = useMonth();
  const qc = useQueryClient();

  const handleOpenChange = (isOpen: boolean) => {
    setOpen(isOpen);
    if (isOpen) {
      setType(expense.type === "household" ? "household" : "meal");
      setCategory(expense.category);
      setDate(expense.date);
      setAmount(String(expense.amount));
      setDescription(expense.description || "");
      setMethod(expense.method || "Cash");
    }
  };

  const save = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault();
      const numAmount = Number(amount);
      if (!date) throw new Error("Please select a valid date.");
      if (!category) throw new Error("Please select an expense category.");
      if (isNaN(numAmount) || numAmount <= 0 || numAmount >= 10000000) {
        throw new Error("Please enter a valid amount between ৳0.01 and ৳9,999,999.");
      }
      const res = await db
        .from("mess_expenses")
        .update({
          date,
          type,
          category: category.slice(0, 60),
          description: description.slice(0, 300),
          amount: numAmount,
          method: method || "Cash",
        })
        .eq("id", expense.id);

      if (res && (res as { error?: { message?: string } }).error) {
        throw new Error((res as { error: { message: string } }).error.message);
      }
      setOpen(false);
    },
    onSuccess: () => {
      const savedMonth = date.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(savedMonth) && savedMonth !== w.month) {
        setMonth(savedMonth);
      }
      toast.success("Expense updated");
      qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!w.isAdmin) return null;

  const selectClass =
    "mt-2 h-11 w-full rounded-xl border bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary";

  const defaultMealCats = [
    "Rice",
    "Vegetables",
    "Fish & meat",
    "Eggs",
    "Cooking oil",
    "Spices",
    "Other food",
  ];
  const defaultHouseCats = ["Wi-Fi", "Electricity", "Gas", "Water", "Cleaning", "Other household"];
  const availableCategories = (type === "meal"
    ? w.mess?.meal_categories
    : w.mess?.household_categories
  )?.length
    ? type === "meal"
      ? w.mess?.meal_categories
      : w.mess?.household_categories
    : type === "meal"
      ? defaultMealCats
      : defaultHouseCats;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger || (
          <Button variant="ghost" size="icon" aria-label="Edit expense" title="Edit expense">
            <Pencil className="h-4 w-4 text-muted-foreground hover:text-foreground" />
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Expense</DialogTitle>
        </DialogHeader>
        <form onSubmit={save.mutate} className="space-y-4 pt-2">
          <div>
            <Label htmlFor="edit-date">Date</Label>
            <Input
              id="edit-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
              className="mt-2"
            />
          </div>

          <div>
            <Label htmlFor="edit-type">Expense Type</Label>
            <select
              id="edit-type"
              value={type}
              onChange={(e) => {
                const newType = e.target.value as "meal" | "household";
                setType(newType);
                const cats =
                  newType === "meal"
                    ? w.mess?.meal_categories?.length
                      ? w.mess.meal_categories
                      : defaultMealCats
                    : w.mess?.household_categories?.length
                      ? w.mess.household_categories
                      : defaultHouseCats;
                if (cats && cats.length > 0 && !cats.includes(category)) {
                  setCategory(cats[0] ?? "");
                }
              }}
              className={selectClass}
            >
              <option value="meal">Meal / Food Bazar</option>
              <option value="household">Household Bill / Utility</option>
            </select>
          </div>

          <div>
            <Label htmlFor="edit-category">Category</Label>
            <select
              id="edit-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              required
              className={selectClass}
            >
              {availableCategories?.map((c: string) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label htmlFor="edit-description">Description (optional)</Label>
            <Input
              id="edit-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={300}
              placeholder="e.g. Weekly chicken and spices"
              className="mt-2"
            />
          </div>

          <div>
            <Label htmlFor="edit-amount">Amount (৳)</Label>
            <Input
              id="edit-amount"
              type="number"
              min="0.01"
              max="9999999.99"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="mt-2"
            />
          </div>

          <div>
            <Label htmlFor="edit-method">Payment Method</Label>
            <select
              id="edit-method"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className={selectClass}
            >
              {["Cash", "bKash", "Nagad", "Rocket", "Bank transfer"].map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={save.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Changes
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
