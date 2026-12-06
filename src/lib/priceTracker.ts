import XLSX from "xlsx-js-style"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { sanitizeExcelCell } from "@/lib/utils"
import type { BelanjaHarianRow } from "@/lib/exportBelanjaExcel"
import type { PoCategoryCode } from "@/lib/importBarangMasuk"
import type { BahanBaku } from "@/types/database"

export const LOCAL_BELANJA_STORAGE_KEY = "berlaris_belanja_harian_fallback_v1"

export type PriceDirection = "up" | "down" | "stable" | "new"

export interface PriceHistoryPoint {
  id: string
  tgl_belanja: string
  vendor: string
  harga_satuan: number
  qty_order: number
  satuan_order: string
  total_harga: number
  qty_masuk_stok: number | null
  satuan_stok: string | null
  effectiveUnitPrice: number
  effectiveUnitLabel: string
  diffPercentFromPrev: number | null
}

export interface PriceTrendItem {
  key: string
  bahanBakuId: string | null
  nama: string
  poTo: PoCategoryCode
  division: "bar" | "kitchen" | "other"
  unitMode: "stock" | "order"
  effectiveUnitLabel: string
  latestDate: string
  latestVendor: string
  latestEffectivePrice: number
  latestOrderPrice: number
  latestOrderUnit: string
  prevDate: string | null
  prevVendor: string | null
  prevEffectivePrice: number | null
  prevOrderPrice: number | null
  prevOrderUnit: string | null
  diffEffectiveAmount: number | null
  diffPercent: number | null
  direction: PriceDirection
  isSignificantRise: boolean // naik >= 10%
  minEffectivePrice: number
  maxEffectivePrice: number
  avgEffectivePrice: number
  cheapestVendor: string
  cheapestDate: string
  cheapestOrderPrice: number
  cheapestOrderUnit: string
  purchaseCount: number
  history: PriceHistoryPoint[]
}

export interface DraftPriceComparison {
  direction: "up" | "down" | "stable"
  diffPercent: number
  prevDate: string
  prevVendor: string
  prevOrderPrice: number
  prevOrderUnit: string
  sameOrderUnit: boolean
  diffOrderAmount: number | null
  isSpike: boolean // >= 10%
  isExtreme: boolean // >= 100% (kemungkinan salah ketik nol)
}

export interface BahanUnitCostInfo {
  costPerStockUnit: number
  satuan: string
  lastDate: string
  vendor: string
  diffPercent: number | null
  direction: PriceDirection
}

function normalizeTextKey(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ")
}

function readLocalBelanjaFallback(): BelanjaHarianRow[] {
  try {
    const raw = localStorage.getItem(LOCAL_BELANJA_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as BelanjaHarianRow[]) : []
  } catch {
    return []
  }
}

export async function fetchAllBelanjaHistory(): Promise<{
  rows: BelanjaHarianRow[]
  usingLocalFallback: boolean
}> {
  try {
    const rows = await fetchAllRows<BelanjaHarianRow>((from, to) =>
      (supabase as any)
        .from("belanja_harian")
        .select("*")
        .order("tgl_belanja", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to)
    )
    return { rows, usingLocalFallback: false }
  } catch (err: any) {
    const msg = String(err?.message ?? "")
    const missingTable =
      err?.code === "42P01" || err?.code === "PGRST205" || msg.includes("belanja_harian")
    if (!missingTable) throw err
    return { rows: readLocalBelanjaFallback(), usingLocalFallback: true }
  }
}

function extractPoint(
  row: BelanjaHarianRow,
  bahanMap?: Map<string, BahanBaku>
): {
  groupKey: string
  displayName: string
  unitMode: "stock" | "order"
  effectivePrice: number
  effectiveUnit: string
  orderPrice: number
  orderUnit: string
} | null {
  const hargaSatuan = Number(row.harga_satuan || 0)
  const qtyOrder = Number(row.qty_order || 0)
  const totalHarga = Number(row.total_harga || 0)
  const effectiveTotal = totalHarga > 0 ? totalHarga : hargaSatuan * qtyOrder
  const orderUnit = normalizeTextKey(row.satuan_order || "PCS")
  const orderPrice = hargaSatuan > 0 ? hargaSatuan : qtyOrder > 0 ? effectiveTotal / qtyOrder : 0

  if (orderPrice <= 0 && effectiveTotal <= 0) return null

  const qtyStok = Number(row.qty_masuk_stok || 0)
  const bahan = row.bahan_baku_id ? bahanMap?.get(row.bahan_baku_id) : undefined
  const stokUnit = normalizeTextKey(row.satuan_stok || bahan?.satuan || "")

  if (row.bahan_baku_id && qtyStok > 0 && effectiveTotal > 0 && stokUnit) {
    return {
      groupKey: `bahan:${row.bahan_baku_id}`,
      displayName: bahan?.nama ?? row.nama_barang,
      unitMode: "stock",
      effectivePrice: effectiveTotal / qtyStok,
      effectiveUnit: stokUnit,
      orderPrice: orderPrice > 0 ? orderPrice : effectiveTotal,
      orderUnit,
    }
  }

  if (orderPrice <= 0) return null

  const normName = normalizeTextKey(row.nama_barang || "")
  if (!normName) return null

  return {
    groupKey: row.bahan_baku_id
      ? `bahan-ord:${row.bahan_baku_id}::${orderUnit}`
      : `item:${normName}::${orderUnit}`,
    displayName: bahan?.nama ?? row.nama_barang,
    unitMode: "order",
    effectivePrice: orderPrice,
    effectiveUnit: orderUnit,
    orderPrice,
    orderUnit,
  }
}

export function buildPriceTrends(
  rows: BelanjaHarianRow[],
  bahanMap?: Map<string, BahanBaku>
): PriceTrendItem[] {
  const grouped = new Map<
    string,
    {
      bahanBakuId: string | null
      nama: string
      poTo: PoCategoryCode
      division: "bar" | "kitchen" | "other"
      unitMode: "stock" | "order"
      effectiveUnit: string
      entries: {
        row: BelanjaHarianRow
        effectivePrice: number
        effectiveUnit: string
        orderPrice: number
        orderUnit: string
      }[]
    }
  >()

  for (const row of rows) {
    const pt = extractPoint(row, bahanMap)
    if (!pt) continue

    const bahan = row.bahan_baku_id ? bahanMap?.get(row.bahan_baku_id) : undefined
    const division: "bar" | "kitchen" | "other" =
      bahan?.division === "bar" || row.po_to === "BAR"
        ? "bar"
        : bahan?.division === "kitchen" || row.po_to === "KITCHEN"
          ? "kitchen"
          : "other"

    let grp = grouped.get(pt.groupKey)
    if (!grp) {
      grp = {
        bahanBakuId: row.bahan_baku_id ?? null,
        nama: pt.displayName,
        poTo: row.po_to,
        division,
        unitMode: pt.unitMode,
        effectiveUnit: pt.effectiveUnit,
        entries: [],
      }
      grouped.set(pt.groupKey, grp)
    }
    grp.entries.push({
      row,
      effectivePrice: pt.effectivePrice,
      effectiveUnit: pt.effectiveUnit,
      orderPrice: pt.orderPrice,
      orderUnit: pt.orderUnit,
    })
  }

  const result: PriceTrendItem[] = []

  for (const [key, grp] of grouped.entries()) {
    // Urutkan kronologis dari terlama -> terbaru
    grp.entries.sort((a, b) => {
      const dateCmp = (a.row.tgl_belanja || "").localeCompare(b.row.tgl_belanja || "")
      if (dateCmp !== 0) return dateCmp
      const aCreated = ((a.row as BelanjaHarianRow & { created_at?: string }).created_at || a.row.id || "")
      const bCreated = ((b.row as BelanjaHarianRow & { created_at?: string }).created_at || b.row.id || "")
      return aCreated.localeCompare(bCreated)
    })

    const history: PriceHistoryPoint[] = grp.entries.map((entry, idx) => {
      const prev = idx > 0 ? grp.entries[idx - 1] : null
      const diffPct =
        prev && prev.effectivePrice > 0
          ? ((entry.effectivePrice - prev.effectivePrice) / prev.effectivePrice) * 100
          : null
      return {
        id: entry.row.id ?? `${key}-${idx}`,
        tgl_belanja: entry.row.tgl_belanja,
        vendor: (entry.row.vendor || "-").trim(),
        harga_satuan: entry.orderPrice,
        qty_order: Number(entry.row.qty_order || 0),
        satuan_order: entry.orderUnit,
        total_harga: Number(entry.row.total_harga || 0),
        qty_masuk_stok: entry.row.qty_masuk_stok != null ? Number(entry.row.qty_masuk_stok) : null,
        satuan_stok: entry.row.satuan_stok ?? null,
        effectiveUnitPrice: entry.effectivePrice,
        effectiveUnitLabel: entry.effectiveUnit,
        diffPercentFromPrev: diffPct,
      }
    })

    const latest = history[history.length - 1]
    const prev = history.length >= 2 ? history[history.length - 2] : null

    const diffEffectiveAmount = prev ? latest.effectiveUnitPrice - prev.effectiveUnitPrice : null
    const diffPercent =
      prev && prev.effectiveUnitPrice > 0
        ? ((latest.effectiveUnitPrice - prev.effectiveUnitPrice) / prev.effectiveUnitPrice) * 100
        : null

    let direction: PriceDirection = "new"
    if (diffPercent !== null) {
      if (diffPercent > 0.5) direction = "up"
      else if (diffPercent < -0.5) direction = "down"
      else direction = "stable"
    }

    let cheapest = history[0]
    let maxPrice = history[0].effectiveUnitPrice
    let sumPrice = 0
    for (const h of history) {
      sumPrice += h.effectiveUnitPrice
      if (h.effectiveUnitPrice < cheapest.effectiveUnitPrice) cheapest = h
      if (h.effectiveUnitPrice > maxPrice) maxPrice = h.effectiveUnitPrice
    }

    result.push({
      key,
      bahanBakuId: grp.bahanBakuId,
      nama: grp.nama,
      poTo: grp.poTo,
      division: grp.division,
      unitMode: grp.unitMode,
      effectiveUnitLabel: grp.effectiveUnit,
      latestDate: latest.tgl_belanja,
      latestVendor: latest.vendor,
      latestEffectivePrice: latest.effectiveUnitPrice,
      latestOrderPrice: latest.harga_satuan,
      latestOrderUnit: latest.satuan_order,
      prevDate: prev?.tgl_belanja ?? null,
      prevVendor: prev?.vendor ?? null,
      prevEffectivePrice: prev?.effectiveUnitPrice ?? null,
      prevOrderPrice: prev?.harga_satuan ?? null,
      prevOrderUnit: prev?.satuan_order ?? null,
      diffEffectiveAmount,
      diffPercent,
      direction,
      isSignificantRise: diffPercent !== null && diffPercent >= 10,
      minEffectivePrice: cheapest.effectiveUnitPrice,
      maxEffectivePrice: maxPrice,
      avgEffectivePrice: sumPrice / history.length,
      cheapestVendor: cheapest.vendor,
      cheapestDate: cheapest.tgl_belanja,
      cheapestOrderPrice: cheapest.harga_satuan,
      cheapestOrderUnit: cheapest.satuan_order,
      purchaseCount: history.length,
      history: [...history].reverse(), // terbaru di atas untuk ditampilkan
    })
  }

  // Urutkan default: Naik tajam dulu, lalu Naik, Turun, Stabil, Baru
  const rank: Record<PriceDirection, number> = { up: 0, down: 1, stable: 2, new: 3 }
  result.sort((a, b) => {
    if (rank[a.direction] !== rank[b.direction]) return rank[a.direction] - rank[b.direction]
    if (a.direction === "up" && b.direction === "up") {
      return (b.diffPercent ?? 0) - (a.diffPercent ?? 0)
    }
    if (a.direction === "down" && b.direction === "down") {
      return (a.diffPercent ?? 0) - (b.diffPercent ?? 0)
    }
    return a.nama.localeCompare(b.nama)
  })

  return result
}

export function buildTrendLookup(trends: PriceTrendItem[]): Map<string, PriceTrendItem> {
  const map = new Map<string, PriceTrendItem>()
  for (const t of trends) {
    map.set(t.key, t)
    if (t.bahanBakuId && t.unitMode === "stock") {
      map.set(`bahan:${t.bahanBakuId}`, t)
    }
  }
  return map
}

export function compareDraftRowPrice(
  draft: {
    bahanBakuId: string
    namaBarang: string
    hargaSatuan: string
    qtyOrder: string
    satuanOrder: string
    qtyMasuk: string
  },
  trendLookup: Map<string, PriceTrendItem>
): DraftPriceComparison | null {
  const hargaSatuan = Number(draft.hargaSatuan || 0)
  if (hargaSatuan <= 0) return null

  const qtyOrder = Number(draft.qtyOrder || 0)
  const qtyMasuk = Number(draft.qtyMasuk || 0)
  const orderUnit = normalizeTextKey(draft.satuanOrder || "PCS")
  const normName = normalizeTextKey(draft.namaBarang || "")

  let ref: PriceTrendItem | undefined
  let currentEffective = 0

  if (draft.bahanBakuId) {
    const stockRef = trendLookup.get(`bahan:${draft.bahanBakuId}`)
    if (stockRef && qtyOrder > 0 && qtyMasuk > 0) {
      ref = stockRef
      currentEffective = (hargaSatuan * qtyOrder) / qtyMasuk
    } else {
      const ordRef = trendLookup.get(`bahan-ord:${draft.bahanBakuId}::${orderUnit}`)
      if (ordRef) {
        ref = ordRef
        currentEffective = hargaSatuan
      }
    }
  }

  if (!ref && normName) {
    const itemRef = trendLookup.get(`item:${normName}::${orderUnit}`)
    if (itemRef) {
      ref = itemRef
      currentEffective = hargaSatuan
    }
  }

  if (!ref || currentEffective <= 0 || ref.latestEffectivePrice <= 0) return null

  const diffPercent = ((currentEffective - ref.latestEffectivePrice) / ref.latestEffectivePrice) * 100
  const direction: "up" | "down" | "stable" =
    diffPercent > 0.5 ? "up" : diffPercent < -0.5 ? "down" : "stable"
  const sameOrderUnit = orderUnit === ref.latestOrderUnit
  const diffOrderAmount = sameOrderUnit ? hargaSatuan - ref.latestOrderPrice : null

  return {
    direction,
    diffPercent,
    prevDate: ref.latestDate,
    prevVendor: ref.latestVendor,
    prevOrderPrice: ref.latestOrderPrice,
    prevOrderUnit: ref.latestOrderUnit,
    sameOrderUnit,
    diffOrderAmount,
    isSpike: diffPercent >= 10,
    isExtreme: diffPercent >= 100,
  }
}

export function buildLatestBahanUnitCostMap(trends: PriceTrendItem[]): Map<string, BahanUnitCostInfo> {
  const map = new Map<string, BahanUnitCostInfo>()
  for (const t of trends) {
    if (!t.bahanBakuId || t.unitMode !== "stock" || t.latestEffectivePrice <= 0) continue
    map.set(t.bahanBakuId, {
      costPerStockUnit: t.latestEffectivePrice,
      satuan: t.effectiveUnitLabel,
      lastDate: t.latestDate,
      vendor: t.latestVendor,
      diffPercent: t.diffPercent,
      direction: t.direction,
    })
  }
  return map
}

export function formatEffectivePrice(price: number, unit: string): string {
  const rounded =
    price >= 100 ? Math.round(price).toLocaleString("id-ID") : price.toFixed(2).replace(/\.?0+$/, "")
  return `Rp ${rounded}/${unit}`
}

export function formatPercentDelta(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "-"
  const sign = pct > 0 ? "+" : ""
  return `${sign}${pct.toFixed(1)}%`
}

export function exportPriceTrackerExcel(trends: PriceTrendItem[], label = "semua") {
  const HEADER_STYLE = {
    font: { bold: true, color: { rgb: "FFFFFF" }, sz: 10 },
    fill: { fgColor: { rgb: "1E3A5F" } },
    alignment: { horizontal: "center", vertical: "center" },
    border: {
      top: { style: "thin", color: { rgb: "CBD5E1" } },
      bottom: { style: "thin", color: { rgb: "CBD5E1" } },
      left: { style: "thin", color: { rgb: "CBD5E1" } },
      right: { style: "thin", color: { rgb: "CBD5E1" } },
    },
  }
  const UP_STYLE = {
    fill: { fgColor: { rgb: "FFC7CE" } },
    font: { bold: true, color: { rgb: "9C0006" } },
    alignment: { horizontal: "center" },
  }
  const DOWN_STYLE = {
    fill: { fgColor: { rgb: "C6EFCE" } },
    font: { bold: true, color: { rgb: "006100" } },
    alignment: { horizontal: "center" },
  }
  const STABLE_STYLE = {
    fill: { fgColor: { rgb: "E2E8F0" } },
    font: { color: { rgb: "334155" } },
    alignment: { horizontal: "center" },
  }

  const headers = [
    "NO",
    "NAMA BARANG / BAHAN",
    "DIVISI",
    "STATUS HARGA",
    "PERUBAHAN (%)",
    "HARGA TERAKHIR (ORDER)",
    "SATUAN ORDER",
    "TGL TERAKHIR",
    "VENDOR TERAKHIR",
    "HARGA SEBELUMNYA (ORDER)",
    "HARGA PER SATUAN STOK",
    "VENDOR TERMURAH",
    "HARGA TERMURAH (ORDER)",
    "JUMLAH BELI",
  ]

  const rows: (string | number)[][] = [headers]
  trends.forEach((t, idx) => {
    const statusLabel =
      t.direction === "up"
        ? t.isSignificantRise
          ? "NAIK TAJAM"
          : "NAIK"
        : t.direction === "down"
          ? "TURUN"
          : t.direction === "stable"
            ? "STABIL"
            : "DATA BARU"

    rows.push([
      idx + 1,
      sanitizeExcelCell(t.nama),
      t.poTo,
      statusLabel,
      t.diffPercent !== null ? Number(t.diffPercent.toFixed(1)) : "-",
      Math.round(t.latestOrderPrice),
      sanitizeExcelCell(t.latestOrderUnit),
      t.latestDate,
      sanitizeExcelCell(t.latestVendor),
      t.prevOrderPrice !== null ? Math.round(t.prevOrderPrice) : "-",
      formatEffectivePrice(t.latestEffectivePrice, t.effectiveUnitLabel),
      sanitizeExcelCell(t.cheapestVendor),
      Math.round(t.cheapestOrderPrice),
      t.purchaseCount,
    ])
  })

  const ws = XLSX.utils.aoa_to_sheet(rows)
  headers.forEach((_, c) => {
    const cell = ws[XLSX.utils.encode_cell({ r: 0, c })]
    if (cell) cell.s = HEADER_STYLE
  })

  trends.forEach((t, idx) => {
    const r = idx + 1
    const st = t.direction === "up" ? UP_STYLE : t.direction === "down" ? DOWN_STYLE : STABLE_STYLE
    const statusCell = ws[XLSX.utils.encode_cell({ r, c: 3 })]
    const pctCell = ws[XLSX.utils.encode_cell({ r, c: 4 })]
    if (statusCell) statusCell.s = st
    if (pctCell) pctCell.s = st
  })

  ws["!cols"] = [
    { wch: 5 },
    { wch: 30 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 20 },
    { wch: 12 },
    { wch: 13 },
    { wch: 20 },
    { wch: 20 },
    { wch: 22 },
    { wch: 20 },
    { wch: 20 },
    { wch: 12 },
  ]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, "Pantau Harga")
  const todayStr = new Date().toISOString().slice(0, 10)
  XLSX.writeFile(wb, `pantau_harga_${label}_${todayStr}.xlsx`)
}
