const SYMBOLS: Record<string, string> = { VES: "Bs", BRL: "R$", ARS: "$", EUR: "€", USD: "$", COP: "$", MXN: "$", PEN: "S/", CLP: "$", UYU: "$U", PYG: "₲", BOB: "Bs" };
const LOCALES: Record<string, string> = { VES: "es-VE", BRL: "pt-BR", ARS: "es-AR", EUR: "es-ES", USD: "en-US", COP: "es-CO", MXN: "es-MX", PEN: "es-PE", CLP: "es-CL", UYU: "es-UY", PYG: "es-PY", BOB: "es-BO" };
export function formatCurrency(amount: number, currency: string | null | undefined, locale?: string): string {
  if (!Number.isFinite(amount)) return "—";
  const code = currency?.trim().toUpperCase();
  if (!code || !/^[A-Z]{3}$/.test(code)) return new Intl.NumberFormat(locale ?? "es", { maximumFractionDigits: 2 }).format(amount);
  const resolvedLocale = locale ?? LOCALES[code] ?? "es";
  try {
    const parts = new Intl.NumberFormat(resolvedLocale, { style: "currency", currency: code, currencyDisplay: "code" }).formatToParts(amount);
    const symbol = SYMBOLS[code];
    if (!symbol) return new Intl.NumberFormat(resolvedLocale, { style: "currency", currency: code }).format(amount);
    const numeric = parts.filter((p) => !["currency", "literal"].includes(p.type)).map((p) => p.value).join("");
    const before = parts.findIndex((p) => p.type === "currency") < parts.findIndex((p) => p.type === "integer");
    return before ? `${symbol}${numeric}` : `${numeric} ${symbol}`;
  } catch {
    return `${new Intl.NumberFormat(locale ?? "es", { maximumFractionDigits: 2 }).format(amount)} ${code}`;
  }
}
