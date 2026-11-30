import { useState, useRef } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Database,
  Download,
  FileSpreadsheet,
  Upload,
  ShieldCheck,
  AlertTriangle,
  Archive,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Clock,
  HardDrive,
  Info,
  RotateCcw,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import { useAuthStore } from "@/stores/authStore"
import { toast } from "@/stores/toastStore"
import { formatDate, daysAgo, cn } from "@/lib/utils"
import {
  BACKUP_TABLE_LABELS,
  type BackupTableKey,
  type ParsedBackupPreview,
  type TutupBukuPreview,
  type TutupBukuResult,
  type RestoreResult,
  downloadFullBackupJson,
  downloadFullBackupExcel,
  parseAndValidateBackupJson,
  fetchDatabaseHealth,
  formatBytes,
  getLocalLastBackupAt,
  daysSinceIso,
} from "@/lib/databaseBackup"
import { PageHeader } from "@/components/common/PageHeader"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"

function formatDateTimeId(iso: string | null | undefined): string {
  if (!iso) return "Belum pernah"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "Belum pernah"
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function BackupDatabasePage() {
  const { profile } = useAuthStore()
  const queryClient = useQueryClient()

  // Monitor health query
  const {
    data: healthRes,
    isLoading: loadingHealth,
    error: healthError,
    refetch: refetchHealth,
    isFetching: fetchingHealth,
  } = useQuery({
    queryKey: ["database-health"],
    queryFn: fetchDatabaseHealth,
    staleTime: 30_000,
  })

  const health = healthRes?.health ?? null
  const migrationMissing = healthRes?.migrationMissing ?? false
  const [showTableDetail, setShowTableDetail] = useState(false)

  // Backup state
  const [backupLoading, setBackupLoading] = useState<"json" | "excel" | null>(null)
  const [backupProgress, setBackupProgress] = useState<string | null>(null)
  const [backedUpThisSession, setBackedUpThisSession] = useState(false)

  // Tutup buku (archive) state
  const [cutoffDate, setCutoffDate] = useState(() => daysAgo(180))
  const [includeBelanja, setIncludeBelanja] = useState(true)
  const [archivePreview, setArchivePreview] = useState<TutupBukuPreview | null>(null)
  const [archivePreviewLoading, setArchivePreviewLoading] = useState(false)
  const [archiveConfirmedBackup, setArchiveConfirmedBackup] = useState(false)
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false)
  const [archiveExecuting, setArchiveExecuting] = useState(false)

  // Restore state
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [restorePreview, setRestorePreview] = useState<ParsedBackupPreview | null>(null)
  const [restoreFileName, setRestoreFileName] = useState<string>("")
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge")
  const [replaceConfirmText, setReplaceConfirmText] = useState("")
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false)
  const [restoreExecuting, setRestoreExecuting] = useState(false)

  const effectiveLastBackup = health?.last_backup_at ?? getLocalLastBackupAt()
  const daysSinceBackup = daysSinceIso(effectiveLastBackup)

  const handleDownloadJson = async () => {
    setBackupLoading("json")
    setBackupProgress("Menyiapkan snapshot database...")
    try {
      const res = await downloadFullBackupJson(profile?.full_name, (label, step, total) => {
        setBackupProgress(`Mengambil ${label} (${step}/${total})...`)
      })
      setBackedUpThisSession(true)
      setArchiveConfirmedBackup(true)
      toast.success(
        `Backup JSON berhasil diunduh (${formatBytes(res.sizeBytes)}) — simpan file ${res.filename} ke Google Drive / OneDrive.`
      )
      queryClient.invalidateQueries({ queryKey: ["database-health"] })
    } catch (err) {
      toast.error(`Gagal membuat backup JSON: ${err instanceof Error ? err.message : "Terjadi kesalahan"}`)
    } finally {
      setBackupLoading(null)
      setBackupProgress(null)
    }
  }

  const handleDownloadExcel = async () => {
    setBackupLoading("excel")
    setBackupProgress("Menyiapkan arsip Excel...")
    try {
      const res = await downloadFullBackupExcel(profile?.full_name, (label, step, total) => {
        setBackupProgress(`Mengambil ${label} (${step}/${total})...`)
      })
      toast.success(`Arsip Excel berhasil diunduh (${res.filename}).`)
      queryClient.invalidateQueries({ queryKey: ["database-health"] })
    } catch (err) {
      toast.error(`Gagal membuat arsip Excel: ${err instanceof Error ? err.message : "Terjadi kesalahan"}`)
    } finally {
      setBackupLoading(null)
      setBackupProgress(null)
    }
  }

  const handlePreviewArchive = async () => {
    if (!cutoffDate) {
      toast.error("Pilih tanggal batas tutup buku terlebih dahulu.")
      return
    }
    setArchivePreviewLoading(true)
    setArchivePreview(null)
    try {
      const { data, error } = await supabase.rpc("preview_tutup_buku", {
        p_cutoff_date: cutoffDate,
        p_include_belanja: includeBelanja,
      })
      if (error) throw error
      setArchivePreview(data as TutupBukuPreview)
    } catch (err) {
      toast.error(`Gagal menjalankan simulasi tutup buku: ${err instanceof Error ? err.message : "Terjadi kesalahan"}`)
    } finally {
      setArchivePreviewLoading(false)
    }
  }

  const handleExecuteArchive = async () => {
    setArchiveExecuting(true)
    try {
      const { data, error } = await supabase.rpc("eksekusi_tutup_buku", {
        p_cutoff_date: cutoffDate,
        p_include_belanja: includeBelanja,
      })
      if (error) throw error
      const res = data as TutupBukuResult
      setArchiveConfirmOpen(false)
      setArchivePreview(null)
      toast.success(
        `Tutup buku selesai — ${res.total_deleted.toLocaleString("id-ID")} baris lama dibersihkan (${res.bahan_updated} bahan disesuaikan Stok Awal-nya, saldo akhir tetap sama).`
      )
      queryClient.invalidateQueries()
    } catch (err) {
      toast.error(`Tutup buku dibatalkan: ${err instanceof Error ? err.message : "Terjadi kesalahan"}`)
    } finally {
      setArchiveExecuting(false)
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const parsed = await parseAndValidateBackupJson(file)
      setRestorePreview(parsed)
      setRestoreFileName(file.name)
      setReplaceConfirmText("")
      toast.info(`File backup valid (${parsed.totalRows.toLocaleString("id-ID")} baris siap dipulihkan)`)
    } catch (err) {
      setRestorePreview(null)
      setRestoreFileName("")
      toast.error(`File backup tidak valid: ${err instanceof Error ? err.message : "Format file salah"}`)
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const handleExecuteRestore = async () => {
    if (!restorePreview) return
    setRestoreExecuting(true)
    try {
      const { data, error } = await supabase.rpc("restore_database_snapshot", {
        p_payload: restorePreview.payload,
        p_mode: restoreMode,
      })
      if (error) throw error
      const res = data as RestoreResult
      const restoredTotal = Object.values(res.restored ?? {}).reduce((a, b) => a + Number(b || 0), 0)
      setRestoreConfirmOpen(false)
      setRestorePreview(null)
      setRestoreFileName("")
      setReplaceConfirmText("")
      toast.success(
        `Restore ${restoreMode === "replace" ? "Total" : "Gabung"} berhasil (${restoredTotal.toLocaleString("id-ID")} baris dipulihkan).`
      )
      queryClient.invalidateQueries()
    } catch (err) {
      toast.error(
        `Restore gagal (rollback otomatis, data tidak berubah): ${err instanceof Error ? err.message : "Terjadi kesalahan"}`
      )
    } finally {
      setRestoreExecuting(false)
    }
  }

  const usagePct = health ? Math.min(100, Math.max(0, Number(health.usage_percent))) : 0
  const statusColor =
    health?.status === "CRITICAL"
      ? {
          bar: "bg-red-600",
          badge: "bg-red-100 text-red-800 border-red-200",
          label: "Kritis — Segera Backup & Arsip!",
        }
      : health?.status === "WARNING"
        ? {
            bar: "bg-amber-500",
            badge: "bg-amber-100 text-amber-800 border-amber-200",
            label: "Mulai Penuh — Jadwalkan Tutup Buku",
          }
        : {
            bar: "bg-emerald-600",
            badge: "bg-emerald-100 text-emerald-800 border-emerald-200",
            label: "Aman & Sehat",
          }

  const canRunArchive =
    Boolean(archivePreview?.can_execute) &&
    (backedUpThisSession || archiveConfirmedBackup) &&
    !archiveExecuting

  const canRunRestore =
    Boolean(restorePreview) &&
    !migrationMissing &&
    !restoreExecuting &&
    (restoreMode === "merge" || replaceConfirmText.trim().toUpperCase() === "RESTORE")

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <PageHeader
        icon={Database}
        title="Backup & Proteksi Database"
        description="Pantau kuota 500 MB Supabase Free Tier, unduh cadangan data, tutup buku data lama, dan restore 1 klik"
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetchHealth()}
          disabled={fetchingHealth}
          className="cursor-pointer"
        >
          <RefreshCw className={cn("h-4 w-4 mr-1.5", fetchingHealth && "animate-spin")} />
          Segarkan
        </Button>
      </PageHeader>

      {migrationMissing && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 flex gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Aktivasi SQL diperlukan untuk Monitor 500 MB, Tutup Buku, &amp; Restore</p>
            <p className="text-xs leading-relaxed text-amber-900">
              Jalankan file <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono">supabase/migrations/022_database_protection.sql</code> di{" "}
              <strong>Supabase SQL Editor</strong>. Sementara itu, tombol <strong>Download Backup JSON &amp; Excel</strong> di bawah sudah bisa langsung digunakan sekarang.
            </p>
          </div>
        </div>
      )}

      {healthError && (
        <QueryErrorState
          title="Gagal memuat status kapasitas database"
          error={healthError}
          onRetry={() => refetchHealth()}
        />
      )}

      {/* 1. KESEHATAN & KAPASITAS DATABASE */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="h-5 w-5 text-primary" />
              <CardTitle className="text-base">Kapasitas Database (Kuota Free Tier 500 MB)</CardTitle>
            </div>
            {health && (
              <Badge variant="outline" className={cn("font-semibold", statusColor.badge)}>
                {statusColor.label}
              </Badge>
            )}
          </div>
          <CardDescription>
            Jika menyentuh 500 MB (100%), Supabase Free Tier akan otomatis mengunci database menjadi Read-Only (tidak bisa simpan transaksi).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loadingHealth ? (
            <div className="space-y-3">
              <Skeleton className="h-4 w-full" />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            </div>
          ) : health ? (
            <>
              {/* Progress Bar 500 MB */}
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-bold text-foreground">
                    {formatBytes(health.db_bytes)}{" "}
                    <span className="font-normal text-muted-foreground">dari {formatBytes(health.limit_bytes)}</span>
                  </span>
                  <span className="font-mono font-bold text-sm">{usagePct.toFixed(1)}%</span>
                </div>
                <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200">
                  <div
                    className={cn("h-full transition-all duration-500 rounded-full", statusColor.bar)}
                    style={{ width: `${Math.max(usagePct, 2)}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>0 MB</span>
                  <span>Peringatan: 300 MB (60%)</span>
                  <span>Kritis: 400 MB (80%)</span>
                  <span>Batas: 500 MB</span>
                </div>
              </div>

              {/* 4 Stat Ringkas */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-lg border bg-slate-50/70 p-3">
                  <p className="text-xs text-muted-foreground">Total Baris Data</p>
                  <p className="text-lg font-bold mt-0.5">{Number(health.total_rows).toLocaleString("id-ID")}</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {health.trx_older_180d > 0
                      ? `${health.trx_older_180d} nota > 6 bln`
                      : "Semua nota masih baru"}
                  </p>
                </div>

                <div className="rounded-lg border bg-slate-50/70 p-3">
                  <p className="text-xs text-muted-foreground">Rentang Transaksi</p>
                  <p className="text-sm font-bold mt-1">
                    {health.oldest_trx_date ? formatDate(health.oldest_trx_date) : "Belum ada"}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    s/d {health.newest_trx_date ? formatDate(health.newest_trx_date) : "-"}
                  </p>
                </div>

                <div className="rounded-lg border bg-slate-50/70 p-3">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" /> Backup Terakhir
                  </p>
                  <p className="text-sm font-bold mt-1">{formatDateTimeId(effectiveLastBackup)}</p>
                  <p
                    className={cn(
                      "text-[11px] mt-0.5",
                      daysSinceBackup === null || daysSinceBackup >= 7
                        ? "text-amber-700 font-medium"
                        : "text-emerald-700"
                    )}
                  >
                    {daysSinceBackup === null
                      ? "Disarankan backup sekarang"
                      : daysSinceBackup === 0
                        ? "Baru saja dibackup hari ini"
                        : `${daysSinceBackup} hari yang lalu`}
                  </p>
                </div>

                <div className="rounded-lg border bg-slate-50/70 p-3">
                  <p className="text-xs text-muted-foreground">Tutup Buku Terakhir</p>
                  <p className="text-sm font-bold mt-1">
                    {health.last_archive_cutoff ? `s/d ${formatDate(health.last_archive_cutoff)}` : "Belum pernah"}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {health.last_archive_deleted_rows > 0
                      ? `${health.last_archive_deleted_rows.toLocaleString("id-ID")} baris dibersihkan`
                      : "Belum ada arsip"}
                  </p>
                </div>
              </div>

              {/* Rincian per tabel (collapsible) */}
              <div className="border-t pt-3">
                <button
                  type="button"
                  onClick={() => setShowTableDetail((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline cursor-pointer"
                >
                  {showTableDetail ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  {showTableDetail ? "Sembunyikan rincian ukuran per tabel" : "Lihat rincian ukuran per tabel"}
                </button>
                {showTableDetail && (
                  <div className="mt-3 overflow-x-auto rounded-lg border">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-muted-foreground">
                        <tr>
                          <th className="text-left px-3 py-2 font-semibold">Nama Tabel</th>
                          <th className="text-right px-3 py-2 font-semibold">Jumlah Baris</th>
                          <th className="text-right px-3 py-2 font-semibold">Ukuran (Data + Index)</th>
                          <th className="text-right px-3 py-2 font-semibold">Dead Tuples</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {health.tables.map((t) => (
                          <tr key={t.table_name} className="hover:bg-slate-50/60">
                            <td className="px-3 py-2 font-mono">{t.table_name}</td>
                            <td className="px-3 py-2 text-right font-medium">
                              {Number(t.row_count).toLocaleString("id-ID")}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{formatBytes(t.total_bytes)}</td>
                            <td className="px-3 py-2 text-right text-muted-foreground">
                              {Number(t.dead_tuples).toLocaleString("id-ID")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="text-sm text-muted-foreground">
              Backup terakhir di perangkat ini:{" "}
              <strong className="text-foreground">{formatDateTimeId(effectiveLastBackup)}</strong>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. BACKUP & DOWNLOAD DATA (1 KLIK) */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            <CardTitle className="text-base">1. Backup Data Penuh (1 Klik)</CardTitle>
          </div>
          <CardDescription>
            Unduh salinan lengkap seluruh Master Bahan, Menu, Resep, BOM, Riwayat Transaksi, Penjualan POS, dan Rekap Belanja ke perangkat Anda.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Download className="h-4 w-4 text-emerald-700" />
                  <p className="font-semibold text-sm text-emerald-950">Backup Lengkap (.JSON) — Untuk Restore</p>
                </div>
                <p className="text-xs text-emerald-900/80 mt-1 leading-relaxed">
                  File utama untuk memulihkan data 100% utuh ke sistem ini atau jika suatu saat harus pindah ke akun Supabase baru.
                </p>
              </div>
              <Button
                onClick={handleDownloadJson}
                disabled={backupLoading !== null}
                className="w-full cursor-pointer"
              >
                <Download className="h-4 w-4 mr-2" />
                {backupLoading === "json" ? "Mengunduh Backup JSON..." : "Download Backup (.JSON)"}
              </Button>
            </div>

            <div className="rounded-lg border bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-blue-700" />
                  <p className="font-semibold text-sm text-foreground">Arsip Laporan Lengkap (.XLSX)</p>
                </div>
                <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  Berisi sheet <strong>Saldo Stok Saat Ini</strong> plus seluruh tabel mentah. Bisa langsung dibuka di Excel / Google Sheets tanpa butuh internet.
                </p>
              </div>
              <Button
                variant="outline"
                onClick={handleDownloadExcel}
                disabled={backupLoading !== null}
                className="w-full cursor-pointer"
              >
                <FileSpreadsheet className="h-4 w-4 mr-2 text-emerald-700" />
                {backupLoading === "excel" ? "Membuat File Excel..." : "Download Arsip Excel (.XLSX)"}
              </Button>
            </div>
          </div>

          {backupProgress && (
            <p className="text-xs font-medium text-primary animate-pulse">{backupProgress}</p>
          )}

          <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-3.5 py-2.5 text-xs text-blue-950 flex gap-2.5">
            <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              <strong>Tips Anti-Hilang:</strong> Biasakan klik <em>Download Backup (.JSON)</em> minimal{" "}
              <strong>1× seminggu</strong> (misal setiap Minggu malam), lalu simpan filenya di Google Drive / OneDrive / folder terpisah dari laptop operasional.
            </span>
          </div>
        </CardContent>
      </Card>

      {/* 3. TUTUP BUKU & HEMAT RUANG */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Archive className="h-5 w-5 text-amber-600" />
            <CardTitle className="text-base">2. Tutup Buku &amp; Bersihkan Data Lama (Hemat Ruang)</CardTitle>
          </div>
          <CardDescription>
            Meringkas riwayat transaksi lama ke dalam <strong>Stok Awal</strong> lalu menghapus catatan lama agar kapasitas database tetap longgar.{" "}
            <strong className="text-foreground">Saldo stok hari ini dijamin tetap 100% sama persis.</strong>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label htmlFor="cutoff-date" className="text-xs font-medium text-muted-foreground">
                Bersihkan transaksi s/d tanggal
              </label>
              <Input
                id="cutoff-date"
                type="date"
                value={cutoffDate}
                max={daysAgo(7)}
                onChange={(e) => {
                  setCutoffDate(e.target.value)
                  setArchivePreview(null)
                }}
                className="w-44"
                disabled={migrationMissing}
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { label: "> 3 Bulan", days: 90 },
                { label: "> 6 Bulan", days: 180 },
                { label: "> 1 Tahun", days: 365 },
              ].map((preset) => (
                <Button
                  key={preset.days}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={migrationMissing}
                  onClick={() => {
                    setCutoffDate(daysAgo(preset.days))
                    setArchivePreview(null)
                  }}
                  className="cursor-pointer text-xs"
                >
                  {preset.label}
                </Button>
              ))}
            </div>

            <Button
              type="button"
              variant="secondary"
              onClick={handlePreviewArchive}
              disabled={migrationMissing || archivePreviewLoading || !cutoffDate}
              className="cursor-pointer ml-auto"
            >
              {archivePreviewLoading ? "Menghitung..." : "Cek Dampak (Simulasi)"}
            </Button>
          </div>

          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeBelanja}
              onChange={(e) => {
                setIncludeBelanja(e.target.checked)
                setArchivePreview(null)
              }}
              disabled={migrationMissing}
              className="h-4 w-4 rounded border-gray-300"
            />
            Ikut bersihkan catatan Rekap Belanja &amp; Staff Meal lama sampai tanggal tersebut
          </label>

          {archivePreview && (
            <div className="rounded-lg border bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  Hasil Simulasi Tutup Buku s/d {formatDate(archivePreview.cutoff_date)}
                </p>
                <Badge variant="outline">
                  {archivePreview.total_rows_to_delete.toLocaleString("id-ID")} baris akan dibersihkan
                </Badge>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="rounded bg-white border p-2.5">
                  <span className="text-muted-foreground">Nota Transaksi:</span>{" "}
                  <strong>{archivePreview.transaksi_count.toLocaleString("id-ID")}</strong>
                </div>
                <div className="rounded bg-white border p-2.5">
                  <span className="text-muted-foreground">Detail Mutasi:</span>{" "}
                  <strong>{archivePreview.transaksi_detail_count.toLocaleString("id-ID")}</strong>
                </div>
                <div className="rounded bg-white border p-2.5">
                  <span className="text-muted-foreground">Penjualan POS:</span>{" "}
                  <strong>
                    {archivePreview.penjualan_count.toLocaleString("id-ID")} ({archivePreview.penjualan_detail_count} item)
                  </strong>
                </div>
                <div className="rounded bg-white border p-2.5">
                  <span className="text-muted-foreground">Belanja Harian:</span>{" "}
                  <strong>{archivePreview.belanja_harian_count.toLocaleString("id-ID")}</strong>
                </div>
                <div className="rounded bg-white border p-2.5 sm:col-span-2">
                  <span className="text-muted-foreground">Bahan baku disesuaikan Stok Awal-nya:</span>{" "}
                  <strong>{archivePreview.affected_bahan_count} item</strong> (Saldo akhir tetap sama)
                </div>
              </div>

              {archivePreview.total_rows_to_delete === 0 && (
                <p className="text-xs text-muted-foreground">
                  Tidak ada data lama sebelum {formatDate(archivePreview.cutoff_date)} yang perlu dibersihkan.
                </p>
              )}

              {archivePreview.negative_stock_items.length > 0 && (
                <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 space-y-1.5">
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                    Tutup buku tidak bisa dijalankan di tanggal ini:
                  </p>
                  <p>
                    Pada tanggal {formatDate(archivePreview.cutoff_date)}, saldo beberapa bahan masih negatif (kemungkinan ada barang masuk yang dicatat setelah tanggal tersebut):
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {archivePreview.negative_stock_items.slice(0, 8).map((item) => (
                      <li key={item.id}>
                        <strong>{item.nama}</strong>: hasil Stok Awal menjadi{" "}
                        <span className="font-mono font-bold">
                          {item.stok_awal_baru} {item.satuan}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-red-800">Coba pilih tanggal batas yang lebih baru atau perbaiki mutasi bahan di atas.</p>
                </div>
              )}

              {archivePreview.can_execute && (
                <div className="border-t pt-3 space-y-3">
                  <label className="flex items-start gap-2 text-xs text-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={backedUpThisSession || archiveConfirmedBackup}
                      onChange={(e) => setArchiveConfirmedBackup(e.target.checked)}
                      className="h-4 w-4 mt-0.5 rounded border-gray-300"
                    />
                    <span>
                      Saya sudah mengunduh file <strong>Backup (.JSON)</strong> &amp; <strong>Excel</strong> sebagai arsip permanen sebelum menghapus riwayat lama ini.
                      {backedUpThisSession && (
                        <Badge variant="outline" className="ml-2 bg-emerald-50 text-emerald-700 border-emerald-200">
                          <CheckCircle2 className="h-3 w-3 mr-1" /> Sudah backup di sesi ini
                        </Badge>
                      )}
                    </span>
                  </label>

                  <div className="flex flex-wrap gap-2">
                    {!backedUpThisSession && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleDownloadJson}
                        disabled={backupLoading !== null}
                        className="cursor-pointer"
                      >
                        <Download className="h-4 w-4 mr-1.5" />
                        Download Backup Dulu
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={!canRunArchive}
                      onClick={() => setArchiveConfirmOpen(true)}
                      className="cursor-pointer"
                    >
                      <Archive className="h-4 w-4 mr-1.5" />
                      Jalankan Tutup Buku Sekarang
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. RESTORE DATA DARI FILE BACKUP (.JSON) */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <RotateCcw className="h-5 w-5 text-blue-600" />
            <CardTitle className="text-base">3. Restore Data dari File Backup (.JSON)</CardTitle>
          </div>
          <CardDescription>
            Pulihkan data dari file <code className="text-xs font-mono">berlaris-backup-*.json</code> — berguna saat ada salah hapus fatal atau ketika pindah ke akun Supabase baru.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={migrationMissing || restoreExecuting}
              className="cursor-pointer"
            >
              <Upload className="h-4 w-4 mr-2" />
              Pilih File Backup (.JSON)
            </Button>
            {restoreFileName && (
              <span className="text-xs font-mono text-muted-foreground truncate max-w-xs">
                {restoreFileName}
              </span>
            )}
          </div>

          {restorePreview && (
            <div className="rounded-lg border bg-slate-50 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">Pratinjau File Backup</p>
                  <p className="text-xs text-muted-foreground">
                    Dibuat: {formatDateTimeId(restorePreview.payload.exported_at)}
                    {restorePreview.payload.exported_by ? ` oleh ${restorePreview.payload.exported_by}` : ""} ·{" "}
                    {formatBytes(restorePreview.fileSizeBytes)}
                  </p>
                </div>
                <Badge variant="outline" className="bg-blue-50 text-blue-800 border-blue-200">
                  Total {restorePreview.totalRows.toLocaleString("id-ID")} baris
                </Badge>
              </div>

              {restorePreview.warnings.length > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1">
                  {restorePreview.warnings.map((w, idx) => (
                    <p key={idx}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 text-xs">
                {(Object.keys(BACKUP_TABLE_LABELS) as BackupTableKey[]).map((key) => (
                  <div key={key} className="rounded bg-white border p-2">
                    <p className="text-[11px] text-muted-foreground truncate" title={BACKUP_TABLE_LABELS[key]}>
                      {BACKUP_TABLE_LABELS[key]}
                    </p>
                    <p className="font-bold text-sm mt-0.5">
                      {restorePreview.counts[key].toLocaleString("id-ID")}
                    </p>
                  </div>
                ))}
              </div>

              {/* Pilihan Mode Restore */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setRestoreMode("merge")}
                  className={cn(
                    "text-left rounded-lg border p-3 transition-colors cursor-pointer",
                    restoreMode === "merge"
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "bg-white hover:bg-slate-50"
                  )}
                >
                  <p className="text-sm font-semibold">Mode Aman — Gabung / Lengkapi Data</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Memulihkan data yang hilang tanpa menghapus transaksi baru di database sekarang. Cocok untuk pulihkan data yang tidak sengaja terhapus.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRestoreMode("replace")}
                  className={cn(
                    "text-left rounded-lg border p-3 transition-colors cursor-pointer",
                    restoreMode === "replace"
                      ? "border-red-500 bg-red-50/70 ring-1 ring-red-500"
                      : "bg-white hover:bg-slate-50"
                  )}
                >
                  <p className="text-sm font-semibold text-red-700">Mode Total — Ganti Semua Data</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Mengosongkan data saat ini lalu menggantinya 100% persis seperti file backup. <strong>Pilih ini saat pindah ke akun Supabase baru.</strong>
                  </p>
                </button>
              </div>

              {restoreMode === "replace" && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2">
                  <p className="text-xs font-semibold text-red-900">
                    Pengaman Mode Total: Ketik kata <code className="px-1.5 py-0.5 bg-red-100 rounded font-mono">RESTORE</code> di bawah untuk membuka tombol eksekusi.
                  </p>
                  <Input
                    value={replaceConfirmText}
                    onChange={(e) => setReplaceConfirmText(e.target.value)}
                    placeholder="Ketik RESTORE"
                    className="max-w-xs bg-white"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={restoreMode === "replace" ? "destructive" : "default"}
                  disabled={!canRunRestore}
                  onClick={() => setRestoreConfirmOpen(true)}
                  className="cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4 mr-1.5" />
                  {restoreMode === "replace" ? "Jalankan Restore Total" : "Jalankan Restore Gabung"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setRestorePreview(null)
                    setRestoreFileName("")
                    setReplaceConfirmText("")
                  }}
                  className="cursor-pointer"
                >
                  Batal
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 5. PANDUAN ANTI-PENUH & PINDAH SUPABASE */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Panduan Anti-Kejadian Terulang (Supabase Free Tier)</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground space-y-2 leading-relaxed">
          <p>
            <strong className="text-foreground">1. Jangan tunggu 100% (500 MB):</strong> Dashboard otomatis memunculkan peringatan saat kapasitas menyentuh <strong>60% (300 MB)</strong> dan peringatan merah saat <strong>80% (400 MB)</strong>. Segera Backup lalu jalankan Tutup Buku supaya tidak pernah terkunci Read-Only.
          </p>
          <p>
            <strong className="text-foreground">2. Anti Auto-Pause 7 Hari:</strong> Supabase Free Tier otomatis menjeda database jika 7 hari berturut-turut tidak ada akses (misalnya saat libur panjang). Repo ini sudah dilengkapi workflow <code className="px-1 py-0.5 bg-slate-100 rounded font-mono">.github/workflows/supabase-keepalive.yml</code> untuk ping otomatis setiap 3 hari (cukup isi GitHub Secrets <code className="px-1 py-0.5 bg-slate-100 rounded font-mono">VITE_SUPABASE_URL</code> dan <code className="px-1 py-0.5 bg-slate-100 rounded font-mono">VITE_SUPABASE_ANON_KEY</code>).
          </p>
          <p>
            <strong className="text-foreground">3. Cara Pindah ke Akun Supabase Baru dalam 5 Menit:</strong> Buat project Supabase baru → jalankan file SQL di folder <code className="px-1 py-0.5 bg-slate-100 rounded font-mono">supabase/migrations/</code> (atau cukup 001 + 003 + 004 + 008–010 + 012–016 + 018–022) → ganti <code className="px-1 py-0.5 bg-slate-100 rounded font-mono">VITE_SUPABASE_URL</code> &amp; <code className="px-1 py-0.5 bg-slate-100 rounded font-mono">VITE_SUPABASE_ANON_KEY</code> → login Admin → buka halaman ini → upload file <code className="px-1 py-0.5 bg-slate-100 rounded font-mono">berlaris-backup-*.json</code> dengan <strong>Mode Total</strong>.
          </p>
        </CardContent>
      </Card>

      {/* Dialog Konfirmasi Tutup Buku */}
      <ConfirmDialog
        open={archiveConfirmOpen}
        onOpenChange={setArchiveConfirmOpen}
        title={`Jalankan Tutup Buku s/d ${formatDate(cutoffDate)}?`}
        description={`Sebanyak ${archivePreview?.total_rows_to_delete.toLocaleString("id-ID") ?? 0} baris riwayat lama akan diringkas ke Stok Awal lalu dihapus permanen. Saldo stok hari ini tetap 100% sama. Pastikan file Backup (.JSON) sudah tersimpan aman.`}
        confirmLabel="Ya, Tutup Buku Sekarang"
        variant="destructive"
        loading={archiveExecuting}
        onConfirm={handleExecuteArchive}
      />

      {/* Dialog Konfirmasi Restore */}
      <ConfirmDialog
        open={restoreConfirmOpen}
        onOpenChange={setRestoreConfirmOpen}
        title={restoreMode === "replace" ? "Ganti Seluruh Data dengan File Backup?" : "Gabungkan Data dari File Backup?"}
        description={
          restoreMode === "replace"
            ? `Mode Total akan MENGHAPUS seluruh data saat ini lalu menggantinya dengan ${restorePreview?.totalRows.toLocaleString("id-ID") ?? 0} baris dari file ${restoreFileName}. Jika terjadi error di tengah jalan, database otomatis membatalkan perubahan (rollback).`
            : `Mode Aman akan memulihkan & menyinkronkan ${restorePreview?.totalRows.toLocaleString("id-ID") ?? 0} baris dari file ${restoreFileName} tanpa menghapus transaksi terbaru.`
        }
        confirmLabel={restoreMode === "replace" ? "Ya, Restore Total" : "Ya, Restore Gabung"}
        variant={restoreMode === "replace" ? "destructive" : "default"}
        loading={restoreExecuting}
        onConfirm={handleExecuteRestore}
      />
    </div>
  )
}
