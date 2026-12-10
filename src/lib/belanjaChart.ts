import type { PoCategoryCode } from "@/lib/importBarangMasuk"
import type { BelanjaHarianRow } from "@/lib/exportBelanjaExcel"

export type ChartGranularity = "daily" | "weekly"
export type ChartMetric = "total" | "qty"

export interface BelanjaChartBucket {
  key: string
  label: string
  fullLabel: string
  total: number
  totalQty: number
  count: number
  byCatTotal: Record<PoCategoryCode, number>
  byCatQty: Record<PoCategoryCode, number>
}

export interface BelanjaChartSummary {
  buckets: BelanjaChartBucket[]
  avgTotal: number
  avgQty: number
  maxTotal: number
  maxQty: number
}

const MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]

function parseIsoDateUtc(iso: string): Date | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2]) - 1
  const d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo, d))
  if (Number.isNaN(dt.getTime())) return null
  return dt
}

function toIsoUtc(dt: Date): string {
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0")
  const d = String(dt.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function formatShortDay(dt: Date): string {
  return `${dt.getUTCDate()} ${MONTHS_ID[dt.getUTCMonth()]}`
}

function getMondayStart(dt: Date): Date {
  const day = dt.getUTCDay() // 0 Sun .. 6 Sat
  const diff = day === 0 ? -6 : 1 - day
  return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() + diff))
}

export function buildBelanjaChartSeries(
  rows: Pick<BelanjaHarianRow, "tgl_belanja" | "po_to" | "qty_order" | "total_harga">[],
  granularity: ChartGranularity
): BelanjaChartSummary {
  const map = new Map<string, BelanjaChartBucket>()

  for (const r of rows) {
    const dt = parseIsoDateUtc(r.tgl_belanja || "")
    if (!dt) continue

    let key: string
    let label: string
    let fullLabel: string

    if (granularity === "weekly") {
      const mon = getMondayStart(dt)
      const sun = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + 6))
      key = toIsoUtc(mon)
      label = `${mon.getUTCDate()}/${mon.getUTCMonth() + 1}`
      fullLabel = `Minggu ${formatShortDay(mon)} – ${formatShortDay(sun)} ${sun.getUTCFullYear()}`
    } else {
      key = toIsoUtc(dt)
      label = `${dt.getUTCDate()}/${dt.getUTCMonth() + 1}`
      fullLabel = `${formatShortDay(dt)} ${dt.getUTCFullYear()}`
    }

    let bucket = map.get(key)
    if (!bucket) {
      bucket = {
        key,
        label,
        fullLabel,
        total: 0,
        totalQty: 0,
        count: 0,
        byCatTotal: { KITCHEN: 0, BAR: 0, STAFF_MEAL: 0, OPERASIONAL: 0 },
        byCatQty: { KITCHEN: 0, BAR: 0, STAFF_MEAL: 0, OPERASIONAL: 0 },
      }
      map.set(key, bucket)
    }

    const total = Number(r.total_harga || 0)
    const qty = Number(r.qty_order || 0)
    const cat: PoCategoryCode =
      r.po_to === "KITCHEN" || r.po_to === "BAR" || r.po_to === "STAFF_MEAL" || r.po_to === "OPERASIONAL"
        ? r.po_to
        : "OPERASIONAL"

    bucket.total += total
    bucket.totalQty += qty
    bucket.count += 1
    bucket.byCatTotal[cat] += total
    bucket.byCatQty[cat] += qty
  }

  const buckets = [...map.values()].sort((a, b) => a.key.localeCompare(b.key))
  const n = buckets.length
  const sumTotal = buckets.reduce((s, b) => s + b.total, 0)
  const sumQty = buckets.reduce((s, b) => s + b.totalQty, 0)
  const maxTotal = buckets.reduce((m, b) => Math.max(m, b.total), 0)
  const maxQty = buckets.reduce((m, b) => Math.max(m, b.totalQty), 0)

  return {
    buckets,
    avgTotal: n > 0 ? sumTotal / n : 0,
    avgQty: n > 0 ? sumQty / n : 0,
    maxTotal,
    maxQty,
  }
}

export function formatCompactAxis(value: number, metric: ChartMetric): string {
  if (metric === "total") {
    if (value >= 1_000_000_000) return `Rp${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}M`
    if (value >= 1_000_000) return `Rp${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}jt`
    if (value >= 1_000) return `Rp${Math.round(value / 1_000)}rb`
    return `Rp${Math.round(value)}`
  }
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}jt`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}rb`
  return String(Math.round(value * 10) / 10)
}
