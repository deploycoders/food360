export interface SupportedCurrency {
  code: string;
  symbol: string;
  label: string;
  locale: string;
}

export const SUPPORTED_CURRENCIES: readonly SupportedCurrency[] = [
  { code: "VES", symbol: "Bs", label: "VES — Bs (Bolívar)", locale: "es-VE" },
  { code: "USD", symbol: "$", label: "USD — $ (Dólar estadounidense)", locale: "en-US" },
  { code: "EUR", symbol: "€", label: "EUR — € (Euro)", locale: "es-ES" },
  { code: "BRL", symbol: "R$", label: "BRL — R$ (Real brasileño)", locale: "pt-BR" },
  { code: "ARS", symbol: "$", label: "ARS — $ (Peso argentino)", locale: "es-AR" },
  { code: "COP", symbol: "$", label: "COP — $ (Peso colombiano)", locale: "es-CO" },
  { code: "MXN", symbol: "$", label: "MXN — $ (Peso mexicano)", locale: "es-MX" },
  { code: "PEN", symbol: "S/", label: "PEN — S/ (Sol peruano)", locale: "es-PE" },
  { code: "CLP", symbol: "$", label: "CLP — $ (Peso chileno)", locale: "es-CL" },
  { code: "UYU", symbol: "$U", label: "UYU — $U (Peso uruguayo)", locale: "es-UY" },
  { code: "PYG", symbol: "₲", label: "PYG — ₲ (Guaraní paraguayo)", locale: "es-PY" },
  { code: "BOB", symbol: "Bs", label: "BOB — Bs (Boliviano)", locale: "es-BO" },
] as const;

export const SUPPORTED_CURRENCY_CODES: readonly string[] = SUPPORTED_CURRENCIES.map(
  (item) => item.code,
);

const SYMBOLS: Record<string, string> = Object.fromEntries(
  SUPPORTED_CURRENCIES.map((item) => [item.code, item.symbol]),
);

const LOCALES: Record<string, string> = Object.fromEntries(
  SUPPORTED_CURRENCIES.map((item) => [item.code, item.locale]),
);

const SPACE_AFTER_PREFIX_SYMBOL = new Set(["VES", "BRL", "PEN", "UYU", "BOB"]);

const ISO_4217_PATTERN = /^[A-Z]{3}$/;

export function normalizeCurrencyCode(
  currency: string | null | undefined,
): string | null {
  if (typeof currency !== "string") return null;
  const code = currency.trim().toUpperCase();
  return ISO_4217_PATTERN.test(code) ? code : null;
}

export function isValidCurrencyCode(
  currency: string | null | undefined,
): boolean {
  return normalizeCurrencyCode(currency) !== null;
}

export function getCurrencySymbol(
  currency: string | null | undefined,
): string | null {
  const code = normalizeCurrencyCode(currency);
  if (!code) return null;
  return SYMBOLS[code] ?? code;
}

export function formatCurrency(
  amount: number,
  currency: string | null | undefined,
  locale?: string,
): string {
  if (!Number.isFinite(amount)) return "—";

  const code = normalizeCurrencyCode(currency);
  if (!code) {
    return new Intl.NumberFormat(locale ?? "es", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  }

  const resolvedLocale = locale ?? LOCALES[code] ?? "es";

  try {
    const formatter = new Intl.NumberFormat(resolvedLocale, {
      style: "currency",
      currency: code,
      currencyDisplay: "code",
    });
    const parts = formatter.formatToParts(Math.abs(amount));
    const symbol = SYMBOLS[code];
    if (!symbol) {
      return new Intl.NumberFormat(resolvedLocale, {
        style: "currency",
        currency: code,
      }).format(amount);
    }

    const numeric = parts
      .filter((p) => !["currency", "literal", "minusSign", "plusSign"].includes(p.type))
      .map((p) => p.value)
      .join("");

    const currencyIndex = parts.findIndex((p) => p.type === "currency");
    const integerIndex = parts.findIndex((p) => p.type === "integer");
    const before = currencyIndex !== -1 && (integerIndex === -1 || currencyIndex < integerIndex);
    const sign = amount < 0 ? "-" : "";

    if (before) {
      const separator = SPACE_AFTER_PREFIX_SYMBOL.has(code) ? " " : "";
      return `${sign}${symbol}${separator}${numeric}`;
    }

    return `${sign}${numeric} ${symbol}`;
  } catch {
    return `${new Intl.NumberFormat(locale ?? "es", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount)} ${code}`;
  }
}
