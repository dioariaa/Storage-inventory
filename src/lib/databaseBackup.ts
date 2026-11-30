import XLSX from "xlsx-js-style"
import { supabase, fetchAllRows } from "@/lib/supabase"

export const BACKUP_SCHEMA_VERSION = 2
export const FREE_TIER_LIMIT_BYTES = 500 * 1024 * 1024 // 500 MB
const LOCAL_LAST_BACKUP_KEY = "berlaris_last_backup_at"

export type BackupTableKey =
  | "bahan_baku"
  | "menu"
  | "recipe"
  | "bom_batch"
  | "bom_batch_detail"
  | "transaksi"
  | "transaksi_detail"
  | "penjualan"
  | "penjualan_detail"
  | "belanja_harian"

export const BACKUP_TABLE_LABELS: Record<BackupTableKey, string> = {
  bahan_baku: "Master Bahan Baku",
  menu: "Master Menu",
  recipe: "Resep Menu",
  bom_batch: "Template BOM",
  bom_batch_detail: "Detail Bahan BOM",
  transaksi: "Header Transaksi (IN/OUT/Masak)",
  transaksi_detail: "Detail Mutasi Stok",
  penjualan: "Header Penjualan POS",
  penjualan_detail: "Detail Menu Terjual",
  belanja_harian: "Rekap Belanja & Staff Meal",
}

export interface DatabaseBackupPayload {
  app: "inventori-berlaris"
  schema_version: number
  exported_at: string
  exported_by?: string
  counts: Record<BackupTableKey, number>
  tables: Record<BackupTableKey, Record<string, unknown>[]>
}

export interface DatabaseTableStat {
  table_name: string
  row_count: number
  total_bytes: number
  dead_tuples: number
}

export interface DatabaseHealth {
  db_bytes: number
  limit_bytes: number
  usage_percent: number
  status: "SAFE" | "WARNING" | "CRITICAL"
  total_rows: number
  tables: DatabaseTableStat[]
  oldest_trx_date: string | null
  newest_trx_date: string | null
  trx_older_90d: number
  trx_older_180d: number
  trx_older_365d: number
  last_backup_at: string | null
  last_backup_by: string | null
  last_archive_at: string | null
  last_archive_cutoff: string | null
  last_archive_deleted_rows: number
  checked_at: string
}

export interface TutupBukuPreview {
  cutoff_date: string
  transaksi_count: number
  transaksi_detail_count: number
  penjualan_count: number
  penjualan_detail_count: number
  belanja_harian_count: number
  total_rows_to_delete: number
  affected_bahan_count: number
  negative_stock_items: {
    id: string
    nama: string
    satuan: string
    stok_awal_lama: number
    delta_arsip: number
    stok_awal_baru: number
  }[]
  can_execute: boolean
}

export interface TutupBukuResult {
  cutoff_date: string
  bahan_updated: number
  transaksi_deleted: number
  transaksi_detail_deleted: number
  penjualan_deleted: number
  penjualan_detail_deleted: number
  belanja_harian_deleted: number
  total_deleted: number
}

export interface RestoreResult {
  mode: "merge" | "replace"
  restored: Record<BackupTableKey, number>
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function getLocalLastBackupAt(): string | null {
  try {
    return localStorage.getItem(LOCAL_LAST_BACKUP_KEY)
  } catch {
    return null
  }
}

export function setLocalLastBackupAt(iso: string): void {
  try {
    localStorage.setItem(LOCAL_LAST_BACKUP_KEY, iso)
  } catch {
    // ignore private browsing quota error
  }
}

export function daysSinceIso(iso: string | null | undefined): number | null {
  if (!iso) return null
  const ms = Date.now() - new Date(iso).getTime()
  if (Number.isNaN(ms)) return null
  return Math.floor(ms / (1000 * 60 * 60 * 24))
}

function isMissingTableOrFnError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err !== null && "message" in err
        ? String((err as { message: unknown }).message)
        : String(err)
  const lower = msg.toLowerCase()
  return (
    lower.includes("does not exist") ||
    lower.includes("could not find the table") ||
    lower.includes("could not find the function") ||
    lower.includes("pgrst202") ||
    lower.includes("pgrst205") ||
    lower.includes("42p01")
  )
}

async function fetchTableAll(
  table: BackupTableKey,
  optional = false
): Promise<Record<string, unknown>[]> {
  try {
    return await fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase.from(table).select("*").order("id", { ascending: true }).range(from, to)
    )
  } catch (err) {
    if (optional && isMissingTableOrFnError(err)) {
      return []
    }
    throw err
  }
}

export async function collectFullDatabaseSnapshot(
  exportedBy?: string,
  onProgress?: (label: string, step: number, total: number) => void
): Promise<DatabaseBackupPayload> {
  const plan: { key: BackupTableKey; optional?: boolean }[] = [
    { key: "bahan_baku" },
    { key: "menu" },
    { key: "recipe" },
    { key: "bom_batch" },
    { key: "bom_batch_detail" },
    { key: "transaksi" },
    { key: "transaksi_detail" },
    { key: "penjualan" },
    { key: "penjualan_detail" },
    { key: "belanja_harian", optional: true },
  ]

  const tables = {} as Record<BackupTableKey, Record<string, unknown>[]>
  const counts = {} as Record<BackupTableKey, number>

  for (let i = 0; i < plan.length; i++) {
    const item = plan[i]
    onProgress?.(BACKUP_TABLE_LABELS[item.key], i + 1, plan.length)
    const rows = await fetchTableAll(item.key, item.optional)
    tables[item.key] = rows
    counts[item.key] = rows.length
  }

  return {
    app: "inventori-berlaris",
    schema_version: BACKUP_SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    exported_by: exportedBy,
    counts,
    tables,
  }
}

function makeFileTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}`
}

async function markBackupRecorded(exportedAt: string): Promise<void> {
  setLocalLastBackupAt(exportedAt)
  try {
    await supabase.rpc("record_backup_event")
  } catch {
    // Migration 022 mungkin belum dijalankan — fallback localStorage sudah tersimpan
  }
}

export async function downloadFullBackupJson(
  exportedBy?: string,
  onProgress?: (label: string, step: number, total: number) => void
): Promise<{ filename: string; payload: DatabaseBackupPayload; sizeBytes: number }> {
  const payload = await collectFullDatabaseSnapshot(exportedBy, onProgress)
  const jsonText = JSON.stringify(payload, null, 2)
  const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" })
  const filename = `berlaris-backup-${makeFileTimestamp()}.json`

  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)

  await markBackupRecorded(payload.exported_at)
  return { filename, payload, sizeBytes: blob.size }
}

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

function styleSheetHeader(ws: XLSX.WorkSheet, headers: string[]) {
  headers.forEach((_, idx) => {
    const addr = XLSX.utils.encode_cell({ r: 0, c: idx })
    if (ws[addr]) {
      ws[addr].s = HEADER_STYLE
    }
  })
  ws["!cols"] = headers.map((h) => ({ wch: Math.max(14, Math.min(34, h.length + 6)) }))
}

function appendJsonSheet(
  wb: XLSX.WorkBook,
  sheetName: string,
  rows: Record<string, unknown>[],
  fallbackHeaders: string[]
) {
  if (rows.length === 0) {
    const ws = XLSX.utils.aoa_to_sheet([fallbackHeaders])
    styleSheetHeader(ws, fallbackHeaders)
    XLSX.utils.book_append_sheet(wb, ws, sheetName)
    return
  }
  const headers = Object.keys(rows[0])
  const ws = XLSX.utils.json_to_sheet(rows, { header: headers })
  styleSheetHeader(ws, headers)
  XLSX.utils.book_append_sheet(wb, ws, sheetName)
}

export async function downloadFullBackupExcel(
  exportedBy?: string,
  onProgress?: (label: string, step: number, total: number) => void
): Promise<{ filename: string; payload: DatabaseBackupPayload }> {
  const payload = await collectFullDatabaseSnapshot(exportedBy, onProgress)

  // Ambil juga snapshot saldo stok terkini agar mudah dibaca langsung di Excel
  const { data: saldoRows } = await supabase
    .from("v_saldo_bahan_baku")
    .select("nama, division, satuan, stok_awal, total_in, total_out, saldo_akhir, minimum_stok, is_active")
    .order("division")
    .order("nama")

  const wb = XLSX.utils.book_new()

  // Sheet 1: Ringkasan
  const summaryRows = [
    ["ARSIP BACKUP INVENTORI BERLARIS", ""],
    ["Waktu Export", new Date(payload.exported_at).toLocaleString("id-ID")],
    ["Diekspor Oleh", exportedBy ?? "-"],
    ["Versi Skema", String(payload.schema_version)],
    ["Catatan", "Gunakan file .JSON jika ingin Restore otomatis ke sistem. File Excel ini untuk arsip baca & audit."],
    ["", ""],
    ["Tabel", "Jumlah Baris"],
    ...(Object.keys(BACKUP_TABLE_LABELS) as BackupTableKey[]).map((k) => [
      BACKUP_TABLE_LABELS[k],
      payload.counts[k] ?? 0,
    ]),
  ]
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows)
  wsSummary["!cols"] = [{ wch: 36 }, { wch: 52 }]
  if (wsSummary["A1"]) {
    wsSummary["A1"].s = { font: { bold: true, sz: 13, color: { rgb: "1E3A5F" } } }
  }
  if (wsSummary["A7"]) wsSummary["A7"].s = HEADER_STYLE
  if (wsSummary["B7"]) wsSummary["B7"].s = HEADER_STYLE
  XLSX.utils.book_append_sheet(wb, wsSummary, "Ringkasan")

  // Sheet 2: Saldo Stok Saat Ini (siap baca)
  appendJsonSheet(
    wb,
    "Saldo Stok Saat Ini",
    ((saldoRows ?? []) as Record<string, unknown>[]).map((s) => ({
      Nama_Bahan: s.nama,
      Divisi: String(s.division ?? "").toUpperCase(),
      Satuan: s.satuan,
      Stok_Awal: s.stok_awal,
      Total_IN: s.total_in,
      Total_OUT: s.total_out,
      Saldo_Akhir: s.saldo_akhir,
      Minimum_Stok: s.minimum_stok ?? "",
      Status: s.is_active ? "AKTIF" : "NONAKTIF",
    })),
    ["Nama_Bahan", "Divisi", "Satuan", "Stok_Awal", "Total_IN", "Total_OUT", "Saldo_Akhir", "Minimum_Stok", "Status"]
  )

  // Sheet 3..12: Tabel mentah
  appendJsonSheet(wb, "Bahan Baku", payload.tables.bahan_baku, ["id", "nama", "satuan", "stok_awal", "division", "jenis", "is_active"])
  appendJsonSheet(wb, "Menu", payload.tables.menu, ["id", "nama", "kategori", "division", "is_active"])
  appendJsonSheet(wb, "Recipe", payload.tables.recipe, ["id", "menu_id", "bahan_baku_id", "qty"])
  appendJsonSheet(wb, "BOM Batch", payload.tables.bom_batch, ["id", "bahan_hasil_id", "qty_hasil", "satuan_hasil"])
  appendJsonSheet(wb, "BOM Detail", payload.tables.bom_batch_detail, ["id", "batch_id", "bahan_asal_id", "qty_asal", "is_utama"])
  appendJsonSheet(wb, "Transaksi", payload.tables.transaksi, ["id", "tgl_transaksi", "jenis", "sumber", "catatan"])
  appendJsonSheet(wb, "Transaksi Detail", payload.tables.transaksi_detail, ["id", "transaksi_id", "bahan_baku_id", "qty", "saldo_sebelum", "saldo_sesudah"])
  appendJsonSheet(wb, "Penjualan", payload.tables.penjualan, ["id", "tgl_penjualan", "metode", "pos_filename"])
  appendJsonSheet(wb, "Penjualan Detail", payload.tables.penjualan_detail, ["id", "penjualan_id", "menu_id", "qty_terjual"])
  appendJsonSheet(wb, "Belanja Harian", payload.tables.belanja_harian, ["id", "tgl_belanja", "nama_barang", "po_to", "qty_order", "total_harga", "status_bayar"])

  const filename = `berlaris-arsip-${makeFileTimestamp()}.xlsx`
  XLSX.writeFile(wb, filename)

  await markBackupRecorded(payload.exported_at)
  return { filename, payload }
}

export interface ParsedBackupPreview {
  payload: DatabaseBackupPayload
  fileSizeBytes: number
  totalRows: number
  counts: Record<BackupTableKey, number>
  warnings: string[]
}

export async function parseAndValidateBackupJson(file: File): Promise<ParsedBackupPreview> {
  const text = await file.text()
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error("File bukan JSON yang valid. Pastikan memilih file berlaris-backup-*.json.")
  }

  if (!raw || typeof raw !== "object" || !("tables" in raw)) {
    throw new Error("Struktur file backup tidak dikenali (tidak ada bagian 'tables').")
  }

  const obj = raw as Partial<DatabaseBackupPayload>
  if (!obj.tables || typeof obj.tables !== "object") {
    throw new Error("Bagian 'tables' di dalam file backup kosong atau rusak.")
  }

  const keys = Object.keys(BACKUP_TABLE_LABELS) as BackupTableKey[]
  const normalizedTables = {} as Record<BackupTableKey, Record<string, unknown>[]>
  const counts = {} as Record<BackupTableKey, number>
  const warnings: string[] = []
  let totalRows = 0

  for (const key of keys) {
    const arr = (obj.tables as Record<string, unknown>)[key]
    if (arr === undefined) {
      normalizedTables[key] = []
      counts[key] = 0
      if (key !== "belanja_harian") {
        warnings.push(`Tabel '${key}' tidak ada di file backup (akan dianggap 0 baris).`)
      }
    } else if (!Array.isArray(arr)) {
      throw new Error(`Format tabel '${key}' di dalam file backup tidak valid (bukan array).`)
    } else {
      normalizedTables[key] = arr as Record<string, unknown>[]
      counts[key] = arr.length
      totalRows += arr.length
    }
  }

  if (counts.bahan_baku === 0 && counts.menu === 0 && counts.transaksi === 0) {
    throw new Error("File backup tampak kosong (0 bahan baku, 0 menu, 0 transaksi). Restore dibatalkan demi keamanan.")
  }

  const payload: DatabaseBackupPayload = {
    app: "inventori-berlaris",
    schema_version: typeof obj.schema_version === "number" ? obj.schema_version : 1,
    exported_at: typeof obj.exported_at === "string" ? obj.exported_at : new Date(file.lastModified).toISOString(),
    exported_by: typeof obj.exported_by === "string" ? obj.exported_by : undefined,
    counts,
    tables: normalizedTables,
  }

  return {
    payload,
    fileSizeBytes: file.size,
    totalRows,
    counts,
    warnings,
  }
}

export async function fetchDatabaseHealth(): Promise<{
  health: DatabaseHealth | null
  migrationMissing: boolean
}> {
  const { data, error } = await supabase.rpc("get_database_health")
  if (error) {
    if (isMissingTableOrFnError(error)) {
      return { health: null, migrationMissing: true }
    }
    throw error
  }
  return { health: data as DatabaseHealth, migrationMissing: false }
}
