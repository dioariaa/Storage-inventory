import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import { format, isValid, parseISO, subDays } from "date-fns"
import { id as localeId } from "date-fns/locale"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDate(date: string | Date): string {
  if (!date) return "-"
  const d = typeof date === "string" ? parseISO(date) : date
  if (!isValid(d)) return "-"
  return format(d, "dd/MM/yyyy", { locale: localeId })
}

export function formatDateTime(date: string | Date): string {
  if (!date) return "-"
  const d = typeof date === "string" ? parseISO(date) : date
  if (!isValid(d)) return "-"
  return format(d, "dd/MM/yyyy HH:mm", { locale: localeId })
}

export function formatNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "-"
  return new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value)
}

export function formatRupiah(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-"
  return "Rp" + new Intl.NumberFormat("id-ID").format(value)
}

export function today(): string {
  return format(new Date(), "yyyy-MM-dd")
}

export function daysAgo(days: number): string {
  return format(subDays(new Date(), days), "yyyy-MM-dd")
}

export function getErrorMessage(err: unknown): string {
  if (!err) return "Terjadi kesalahan."
  if (typeof err === "string") return err
  if (err instanceof Error) return err.message
  if (typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message
  }
  return String(err)
}

/**
 * Parse angka dari Excel/CSV dengan dukungan format Indonesia (8.500 / 1.250.000 / 2,5 / Rp 12.500)
 * maupun format internasional (1,250.50 / 1,000 / 0.5).
 */
export function parseLocaleNumber(v: unknown): number {
  if (v === undefined || v === null || v === "") return 0
  if (typeof v === "number") return Number.isFinite(v) ? v : 0
  const rawStr = String(v).trim()
  if (!rawStr) return 0
  const hasRp = /^rp\.?\s*/i.test(rawStr)
  const raw = rawStr.replace(/^rp\.?\s*/i, "").replace(/\s+/g, "")
  if (!raw) return 0

  let normalized = raw
  if (raw.includes(",") && raw.includes(".")) {
    normalized =
      raw.lastIndexOf(",") > raw.lastIndexOf(".")
        ? raw.replace(/\./g, "").replace(",", ".")
        : raw.replace(/,/g, "")
  } else if (raw.includes(",")) {
    const parts = raw.split(",")
    normalized =
      parts.length === 2 && parts[1].length !== 3
        ? raw.replace(",", ".")
        : raw.replace(/,/g, "")
  } else if (raw.includes(".")) {
    const parts = raw.split(".")
    const isMultiDot = parts.length > 2
    const isDotThousands =
      parts.length === 2 &&
      parts[1].length === 3 &&
      /^\d+$/.test(parts[0].replace(/^-/, "")) &&
      /^\d{3}$/.test(parts[1]) &&
      (hasRp || Number(parts[0].replace(/^-/, "")) >= 1)
    if (isMultiDot || isDotThousands) {
      normalized = raw.replace(/\./g, "")
    }
  }

  const n = Number(normalized)
  return Number.isFinite(n) ? n : 0
}

/**
 * Cegah Excel/CSV Formula Injection (CWE-1236) pada sel bertipe string.
 */
export function sanitizeExcelCell<T>(value: T): T {
  if (typeof value !== "string") return value
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}` as unknown as T
  }
  return value
}
