export interface InferredCategory {
  type: "meal" | "household";
  category: string;
  matched: boolean;
}

export interface ParsedQuickExpense {
  date: string;
  type: "meal" | "household";
  category: string;
  description: string;
  amount: number;
  method: string;
}

export interface QuickParseResult {
  items: ParsedQuickExpense[];
  skippedLines: string[];
}

const HOUSEHOLD_RULES: Array<{ keywords: string[]; categoryPatterns: RegExp[] }> = [
  {
    keywords: ["wifi", "wi-fi", "internet", "broadband", "fiber", "router", "net bill"],
    categoryPatterns: [/wi-?fi/i, /internet/i],
  },
  {
    keywords: ["electric", "electricity", "current", "power", "desco", "dpdc", "nesco", "meter"],
    categoryPatterns: [/electric/i, /power/i],
  },
  {
    keywords: ["gas", "titas", "cylinder", "lpg", "stove"],
    categoryPatterns: [/gas/i],
  },
  {
    keywords: ["water", "wasa", "drinking", "filter", "jar"],
    categoryPatterns: [/water/i],
  },
  {
    keywords: [
      "clean",
      "cleaner",
      "maid",
      "bua",
      "garbage",
      "trash",
      "harpic",
      "detergent",
      "soap",
      "broom",
    ],
    categoryPatterns: [/clean/i],
  },
  {
    keywords: ["rent", "utility", "house", "service charge", "maintenance", "repair", "guard"],
    categoryPatterns: [/other/i, /house/i],
  },
];

const MEAL_RULES: Array<{ keywords: string[]; categoryPatterns: RegExp[] }> = [
  {
    keywords: [
      "rice",
      "chal",
      "miniket",
      "najir",
      "basmati",
      "polao",
      "atta",
      "flour",
      "bread",
      "ruti",
      "muri",
    ],
    categoryPatterns: [/rice/i],
  },
  {
    keywords: [
      "veg",
      "vegetable",
      "potato",
      "alu",
      "onion",
      "peyaj",
      "garlic",
      "roshun",
      "ginger",
      "ada",
      "tomato",
      "chili",
      "morich",
      "spinach",
      "shak",
      "dal",
      "lentil",
      "begun",
      "brinjal",
      "lau",
      "gourd",
      "carrot",
      "cabbage",
      "cauliflower",
      "cucumber",
      "lemon",
      "salad",
    ],
    categoryPatterns: [/veg/i],
  },
  {
    keywords: [
      "fish",
      "meat",
      "chicken",
      "beef",
      "mutton",
      "murgi",
      "mach",
      "ilish",
      "hilsha",
      "rui",
      "katla",
      "pangas",
      "tilapia",
      "prawn",
      "chingri",
      "goru",
      "khashi",
      "duck",
      "korma",
      "roast",
    ],
    categoryPatterns: [/fish/i, /meat/i],
  },
  {
    keywords: ["egg", "eggs", "dim"],
    categoryPatterns: [/egg/i],
  },
  {
    keywords: ["oil", "tel", "soyabean", "soybean", "mustard", "sorisha", "ghee", "butter"],
    categoryPatterns: [/oil/i],
  },
  {
    keywords: [
      "spice",
      "spices",
      "masala",
      "mosla",
      "salt",
      "lobon",
      "sugar",
      "chini",
      "turmeric",
      "holud",
      "cumin",
      "jira",
      "coriander",
      "dhonia",
      "tea",
      "cha",
      "milk",
      "dudh",
      "coffee",
    ],
    categoryPatterns: [/spice/i],
  },
];

function findMatchingCategory(categories: string[], patterns: RegExp[]): string | null {
  for (const pat of patterns) {
    const found = categories.find((c) => pat.test(c));
    if (found) return found;
  }
  return null;
}

export function inferCategoryAndType(
  text: string,
  mealCategories: string[],
  householdCategories: string[],
): InferredCategory {
  const normalized = text.trim().toLowerCase();
  if (!normalized) {
    return { type: "meal", category: mealCategories[0] ?? "Other food", matched: false };
  }

  // Exact or substring match on configured category names first
  for (const cat of householdCategories) {
    if (normalized.includes(cat.toLowerCase())) {
      return { type: "household", category: cat, matched: true };
    }
  }
  for (const cat of mealCategories) {
    if (normalized.includes(cat.toLowerCase())) {
      return { type: "meal", category: cat, matched: true };
    }
  }

  for (const rule of HOUSEHOLD_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      const cat =
        findMatchingCategory(householdCategories, rule.categoryPatterns) ??
        householdCategories[0] ??
        "Other household";
      return { type: "household", category: cat, matched: true };
    }
  }

  for (const rule of MEAL_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      const cat =
        findMatchingCategory(mealCategories, rule.categoryPatterns) ??
        mealCategories[0] ??
        "Other food";
      return { type: "meal", category: cat, matched: true };
    }
  }

  return { type: "meal", category: mealCategories[0] ?? "Other food", matched: false };
}

/**
 * Evaluates simple numeric inputs and math expressions like "650", "1,650", "200+50", "3*120".
 * Avoids eval/Function completely.
 */
export function evaluateSimpleAmount(raw: string): number | null {
  const cleaned = raw
    .trim()
    .replace(/[৳,]/g, "")
    .replace(/\b(?:bdt|tk|taka)\b/gi, "")
    .replace(/[×xX]/g, "*")
    .replace(/\s+/g, "");

  if (!cleaned) return null;
  if (!/^[0-9.+*-]+$/.test(cleaned)) return null;
  if (/^[+*]|[+\-*]$|[+\-*]{2,}/.test(cleaned)) return null;

  const addTerms = cleaned.split("+");
  let total = 0;

  for (const addTerm of addTerms) {
    if (!addTerm) return null;
    // Handle subtraction terms like "500-50"
    const subParts = addTerm.split("-");
    if (subParts.some((p) => !p)) return null;

    let subValue = 0;
    for (let i = 0; i < subParts.length; i++) {
      const factorStrings = subParts[i]!.split("*");
      if (factorStrings.some((f) => !f)) return null;
      let product = 1;
      for (const f of factorStrings) {
        const n = Number(f);
        if (!Number.isFinite(n) || n < 0) return null;
        product *= n;
      }
      subValue = i === 0 ? product : subValue - product;
    }
    total += subValue;
  }

  const rounded = Math.round(total * 100) / 100;
  if (!Number.isFinite(rounded) || rounded <= 0 || rounded >= 10000000) return null;
  return rounded;
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}

export function parseQuickExpenseLines(
  input: string,
  mealCategories: string[],
  householdCategories: string[],
  defaultDate: string,
  defaultMethod: string,
): QuickParseResult {
  const rawLines = input
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items: ParsedQuickExpense[] = [];
  const skippedLines: string[] = [];

  for (const line of rawLines) {
    if (/^[-_=*]{3,}$/.test(line)) continue;

    let working = line;
    let rowDate = defaultDate;

    // Extract optional leading YYYY-MM-DD date
    const dateMatch = working.match(/^(\d{4}-\d{2}-\d{2})[\s,|\t:-]+(.+)$/);
    if (dateMatch && isValidIsoDate(dateMatch[1]!)) {
      rowDate = dateMatch[1]!;
      working = dateMatch[2]!.trim();
    }

    // Handle CSV / Tab-separated formats like "Rice, Miniket 25kg, 1650" or "Vegetables\t250"
    let amount: number | null = null;
    let descriptionText = "";

    const delimitedParts = working
      .split(/[\t,|]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (delimitedParts.length >= 2) {
      const lastPart = delimitedParts[delimitedParts.length - 1]!;
      const maybeLastAmt = evaluateSimpleAmount(lastPart);
      if (maybeLastAmt !== null) {
        amount = maybeLastAmt;
        descriptionText = delimitedParts.slice(0, -1).join(" - ");
      }
    }

    // Natural text format: "Chicken - 650", "Vegetables: 200+50", "Rice 1650", "650 Chicken"
    if (amount === null) {
      const trailingMatch = working.match(
        /^(.*?)[\s:=-]+([৳\s]*\d[\d,]*(?:\.\d+)?(?:\s*[+\-*x×]\s*\d[\d,]*(?:\.\d+)?)*\s*(?:tk|taka|bdt)?)$/i,
      );
      if (trailingMatch && trailingMatch[1]!.trim()) {
        const parsedAmt = evaluateSimpleAmount(trailingMatch[2]!);
        if (parsedAmt !== null) {
          amount = parsedAmt;
          descriptionText = trailingMatch[1]!.trim();
        }
      }
    }

    if (amount === null) {
      const leadingMatch = working.match(
        /^([৳\s]*\d[\d,]*(?:\.\d+)?(?:\s*[+\-*x×]\s*\d[\d,]*(?:\.\d+)?)*\s*(?:tk|taka|bdt)?)[\s:=-]+(.+)$/i,
      );
      if (leadingMatch && leadingMatch[2]!.trim()) {
        const parsedAmt = evaluateSimpleAmount(leadingMatch[1]!);
        if (parsedAmt !== null) {
          amount = parsedAmt;
          descriptionText = leadingMatch[2]!.trim();
        }
      }
    }

    if (amount === null || !descriptionText) {
      skippedLines.push(line);
      continue;
    }

    const cleanDesc = descriptionText.replace(/^[-:=\s]+|[-:=\s]+$/g, "").slice(0, 300);
    const inferred = inferCategoryAndType(cleanDesc, mealCategories, householdCategories);

    items.push({
      date: rowDate,
      type: inferred.type,
      category: inferred.category,
      description: cleanDesc,
      amount,
      method: defaultMethod || "Cash",
    });
  }

  return { items, skippedLines };
}
