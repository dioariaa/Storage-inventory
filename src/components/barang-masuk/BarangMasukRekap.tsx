import { useState, useMemo } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { useAuthStore } from "@/stores/authStore"
import { today, daysAgo, formatDate, formatNumber, formatRupiah, cn } from "@/lib/utils"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { toast } from "@/stores/toastStore"
import {
  isInventoryPoCategory,
  PO_CATEGORY_LABEL,
  type PoCategoryCode,
} from "@/lib/importBarangMasuk"
import { exportBelanjaToExcel, type BelanjaHarianRow } from "@/lib/exportBelanjaExcel"
import { LOCAL_BELANJA_FALLBACK_KEY } from "./BarangMasukExcelGrid"
import { BelanjaTrendChart } from "./BelanjaTrendChart"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Download,
  Search,
  AlertTriangle,
  PackageCheck,
  Utensils,
  Store,
  Trash2,
} from "lucide-react"

function readLocalFallback(): BelanjaHarianRow[] {
  try {
    const raw = localStorage.getItem(LOCAL_BELANJA_FALLBACK_KEY)
    return raw ? (JSON.parse(raw) as BelanjaHarianRow[]) : []
  } catch {
    return []
  }
}

export function BarangMasukRekap() {
  const { profile } = useAuthStore()
  const isAdmin = profile?.role === "admin"
  const queryClient = useQueryClient()

  const [dateFrom, setDateFrom] = useState(() => daysAgo(30))
  const [dateTo, setDateTo] = useState(today)
  const [filterPoTo, setFilterPoTo] = useState<"ALL" | PoCategoryCode>("ALL")
  const [filterStatus, setFilterStatus] = useState<"ALL" | "BELUM BAYAR" | "TEMPO" | "OK">("ALL")
  const [search, setSearch] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<BelanjaHarianRow | null>(null)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["belanja-harian", dateFrom, dateTo],
    queryFn: async () => {
      try {
        const rows = await fetchAllRows<BelanjaHarianRow>((from, to) => {
          let q = (supabase as any)
            .from("belanja_harian")
            .select("*")
            .order("tgl_belanja", { ascending: false })
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
          if (dateFrom) q = q.gte("tgl_belanja", dateFrom)
          if (dateTo) q = q.lte("tgl_belanja", dateTo)
          return q.range(from, to)
        })
        return { rows, usingLocalFallback: false }
      } catch (err: any) {
        const msg = String(err?.message ?? "")
        const missingTable =
          err?.code === "42P01" ||
          err?.code === "PGRST205" ||
          msg.includes("belanja_harian")
        if (!missingTable) throw err

        const local = readLocalFallback().filter((r) => {
          if (dateFrom && r.tgl_belanja < dateFrom) return false
          if (dateTo && r.tgl_belanja > dateTo) return false
          return true
        })
        return { rows: local, usingLocalFallback: true }
      }
    },
  })

  const updateStatusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const nextPayDate = status === "OK" ? today() : null
      if (data?.usingLocalFallback) {
        const local = readLocalFallback().map((r) =>
          r.id === id ? { ...r, status_bayar: status, tgl_payment: nextPayDate } : r
        )
        localStorage.setItem(LOCAL_BELANJA_FALLBACK_KEY, JSON.stringify(local))
        return
      }
      const rpcRes = await (supabase as any).rpc("update_status_bayar_belanja", {
        p_id: id,
        p_status: status,
        p_tgl_payment: nextPayDate,
      })
      if (rpcRes.error) {
        const msg = String(rpcRes.error.message ?? "")
        const missingFn =
          rpcRes.error.code === "PGRST202" ||
          rpcRes.error.code === "42883" ||
          msg.includes("update_status_bayar_belanja")
        if (!missingFn) throw rpcRes.error
        const { error: uErr } = await (supabase as any)
          .from("belanja_harian")
          .update({
            status_bayar: status,
            tgl_payment: nextPayDate,
            updated_at: new Date().toISOString(),
          })
          .eq("id", id)
        if (uErr) throw uErr
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["belanja-harian"] })
      queryClient.invalidateQueries({ queryKey: ["belanja-harian-all-history"] })
      toast.success("Status pembayaran diperbarui.")
    },
  })

  const deleteRowMutation = useMutation({
    mutationFn: async (id: string) => {
      if (data?.usingLocalFallback) {
        const local = readLocalFallback().filter((r) => r.id !== id)
        localStorage.setItem(LOCAL_BELANJA_FALLBACK_KEY, JSON.stringify(local))
        return
      }
      const { error: dErr } = await (supabase as any)
        .from("belanja_harian")
        .delete()
        .eq("id", id)
      if (dErr) throw dErr
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["belanja-harian"] })
      queryClient.invalidateQueries({ queryKey: ["belanja-harian-all-history"] })
      setDeleteTarget(null)
      toast.success("Baris laporan belanja dihapus.")
    },
  })

  const allRows = useMemo(() => data?.rows ?? [], [data])

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allRows.filter((r) => {
      if (filterPoTo !== "ALL" && r.po_to !== filterPoTo) return false
      if (filterStatus !== "ALL" && (r.status_bayar || "BELUM BAYAR") !== filterStatus) return false
      if (
        q &&
        !r.nama_barang.toLowerCase().includes(q) &&
        !(r.vendor ?? "").toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [allRows, filterPoTo, filterStatus, search])

  // Rekap per kategori (dari rentang tanggal aktif)
  const summary = useMemo(() => {
    const byCat: Record<PoCategoryCode, { count: number; total: number }> = {
      KITCHEN: { count: 0, total: 0 },
      BAR: { count: 0, total: 0 },
      STAFF_MEAL: { count: 0, total: 0 },
      OPERASIONAL: { count: 0, total: 0 },
    }
    const byVendor = new Map<string, { count: number; total: number; belumBayar: number }>()
    let belumBayarTotal = 0
    let tempoTotal = 0
    let lunasTotal = 0

    for (const r of filteredRows) {
      const tot = Number(r.total_harga || 0)
      if (byCat[r.po_to]) {
        byCat[r.po_to].count++
        byCat[r.po_to].total += tot
      }
      const vKey = (r.vendor || "TANPA VENDOR").trim().toUpperCase()
      const cur = byVendor.get(vKey) ?? { count: 0, total: 0, belumBayar: 0 }
      cur.count++
      cur.total += tot
      const st = (r.status_bayar || "BELUM BAYAR").toUpperCase()
      if (st === "OK") lunasTotal += tot
      else if (st === "TEMPO") {
        tempoTotal += tot
        cur.belumBayar += tot
      } else {
        belumBayarTotal += tot
        cur.belumBayar += tot
      }
      byVendor.set(vKey, cur)
    }

    const grandTotal =
      byCat.KITCHEN.total + byCat.BAR.total + byCat.STAFF_MEAL.total + byCat.OPERASIONAL.total

    const vendorList = [...byVendor.entries()].sort((a, b) => b[1].total - a[1].total)

    return { byCat, grandTotal, vendorList, belumBayarTotal, tempoTotal, lunasTotal }
  }, [filteredRows])

  return (
    <div className="space-y-4">
      {data?.usingLocalFallback && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 text-xs flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Menampilkan data rekap sementara dari browser ini karena tabel <code>belanja_harian</code> belum aktif di Supabase. Jalankan migrasi <code>020_barang_masuk_po_rekap.sql</code> di Supabase SQL Editor agar seluruh rekap (termasuk Staff Meal &amp; Operasional) tersimpan di server.
          </span>
        </div>
      )}

      {error && (
        <QueryErrorState title="Gagal memuat rekap belanja" error={error} onRetry={() => refetch()} />
      )}

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 flex flex-wrap items-end gap-3">
        <div className="w-36 space-y-1">
          <Label className="text-xs font-semibold text-slate-700">Dari Tanggal</Label>
          <Input type="date" className="h-9 text-xs" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </div>
        <div className="w-36 space-y-1">
          <Label className="text-xs font-semibold text-slate-700">Sampai Tanggal</Label>
          <Input type="date" className="h-9 text-xs" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </div>
        <div className="w-40 space-y-1">
          <Label className="text-xs font-semibold text-slate-700">PO TO</Label>
          <select
            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs font-medium cursor-pointer"
            value={filterPoTo}
            onChange={(e) => setFilterPoTo(e.target.value as any)}
          >
            <option value="ALL">Semua Kategori</option>
            <option value="BAR">BAR (Masuk Stok)</option>
            <option value="KITCHEN">KITCHEN (Masuk Stok)</option>
            <option value="STAFF_MEAL">STAFF MEAL (Laporan)</option>
            <option value="OPERASIONAL">OPERASIONAL (Laporan)</option>
          </select>
        </div>
        <div className="w-36 space-y-1">
          <Label className="text-xs font-semibold text-slate-700">Checklist Bayar</Label>
          <select
            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs font-medium cursor-pointer"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as any)}
          >
            <option value="ALL">Semua Status</option>
            <option value="BELUM BAYAR">BELUM BAYAR</option>
            <option value="TEMPO">TEMPO</option>
            <option value="OK">OK (LUNAS)</option>
          </select>
        </div>
        <div className="flex-1 min-w-[180px] space-y-1">
          <Label className="text-xs font-semibold text-slate-700">Cari Barang / Vendor</Label>
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" aria-hidden="true" />
            <Input
              className="h-9 pl-8 text-xs"
              placeholder="Cari nama barang atau vendor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 border-teal-600/40 text-teal-800 hover:bg-teal-50 cursor-pointer"
          disabled={filteredRows.length === 0}
          onClick={() => exportBelanjaToExcel(filteredRows, `${dateFrom}_sd_${dateTo}`)}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" /> Export Excel
        </Button>
      </div>

      {/* 5 KPI Rekap Cards (matching Excel GENERAL BELANJA summary) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Kitchen</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{formatRupiah(summary.byCat.KITCHEN.total)}</p>
          <p className="text-[11px] text-slate-500">{summary.byCat.KITCHEN.count} item · Masuk stok</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Bar</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{formatRupiah(summary.byCat.BAR.total)}</p>
          <p className="text-[11px] text-slate-500">{summary.byCat.BAR.count} item · Masuk stok</p>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">Staff Meal</p>
            <Badge variant="warning" className="text-[10px] h-4 px-1.5">Laporan</Badge>
          </div>
          <p className="text-lg font-bold text-amber-950 tabular-nums mt-1">{formatRupiah(summary.byCat.STAFF_MEAL.total)}</p>
          <p className="text-[11px] text-amber-800">{summary.byCat.STAFF_MEAL.count} item · Tidak dihitung stok</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-700">Operasional</p>
            <Badge variant="secondary" className="text-[10px] h-4 px-1.5">Laporan</Badge>
          </div>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{formatRupiah(summary.byCat.OPERASIONAL.total)}</p>
          <p className="text-[11px] text-slate-600">{summary.byCat.OPERASIONAL.count} item · Tidak dihitung stok</p>
        </div>
        <div className="col-span-2 lg:col-span-1 rounded-lg border border-teal-700/30 bg-teal-50/70 p-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-teal-900">Total Belanja</p>
          <p className="text-lg font-black text-teal-950 tabular-nums mt-1">{formatRupiah(summary.grandTotal)}</p>
          <p className="text-[10px] text-teal-800 tabular-nums">
            Lunas: {formatRupiah(summary.lunasTotal)} · Sisa: {formatRupiah(summary.belumBayarTotal + summary.tempoTotal)}
          </p>
        </div>
      </div>

      {/* Grafik Tren Belanja & Kewajaran */}
      <BelanjaTrendChart rows={filteredRows} />

      {/* Rekap per Vendor */}
      {summary.vendorList.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2 flex items-center gap-1.5">
            <Store className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
            Rekap per Vendor ({summary.vendorList.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {summary.vendorList.map(([vendor, info]) => (
              <div
                key={vendor}
                className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs flex items-center gap-2"
              >
                <span className="font-semibold text-slate-800">{vendor}</span>
                <span className="text-slate-500">({info.count})</span>
                <span className="font-bold text-slate-900 tabular-nums">{formatRupiah(info.total)}</span>
                {info.belumBayar > 0 && (
                  <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-rose-50 text-rose-700 border-rose-200">
                    Sisa {formatRupiah(info.belumBayar)}
                  </Badge>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Excel-Style Rekap Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Detail Laporan Belanja ({filteredRows.length} baris)
          </span>
          <span className="text-[11px] text-slate-500">
            Klik kolom Checklist untuk ubah status bayar langsung
          </span>
        </div>

        <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-800 text-white">
              <tr>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">TGL ORDER</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold">NAMA BARANG</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold">VENDOR</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">HARGA SATUAN</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-center font-semibold">PO TO</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold">QTY</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold">SATUAN</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold">TOTAL</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold">CHECKLIST</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">TGL BAYAR</th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold">STATUS STOK</th>
                {isAdmin && <th className="px-2 py-2.5 text-center font-semibold">AKSI</th>}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-slate-200">
                    {Array.from({ length: isAdmin ? 12 : 11 }).map((__, j) => (
                      <td key={j} className="px-2.5 py-2.5">
                        <Skeleton className="h-4 w-full" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 12 : 11} className="py-12 text-center text-slate-500">
                    Belum ada catatan belanja pada periode ini. Simpan dari tab <b>Lembar Input (Excel)</b> untuk melihat rekap di sini.
                  </td>
                </tr>
              ) : (
                filteredRows.map((r) => {
                  const isInv = isInventoryPoCategory(r.po_to)
                  return (
                    <tr
                      key={r.id}
                      className={cn(
                        "border-b border-slate-200 transition-colors",
                        r.po_to === "STAFF_MEAL"
                          ? "bg-amber-50/45 hover:bg-amber-50/80"
                          : r.po_to === "OPERASIONAL"
                            ? "bg-slate-50/70 hover:bg-slate-100/70"
                            : "bg-white hover:bg-teal-50/30"
                      )}
                    >
                      <td className="border-r border-slate-200 px-2.5 py-2 whitespace-nowrap text-slate-600 tabular-nums">
                        {formatDate(r.tgl_belanja)}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 font-medium text-slate-900">
                        {r.nama_barang}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 text-slate-600">
                        {r.vendor || "-"}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 text-right tabular-nums text-slate-700">
                        {r.harga_satuan > 0 ? formatRupiah(r.harga_satuan) : "-"}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 text-center whitespace-nowrap">
                        <span
                          className={cn(
                            "inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border",
                            r.po_to === "BAR" && "bg-sky-50 text-sky-900 border-sky-200",
                            r.po_to === "KITCHEN" && "bg-emerald-50 text-emerald-900 border-emerald-200",
                            r.po_to === "STAFF_MEAL" && "bg-amber-100 text-amber-950 border-amber-300",
                            r.po_to === "OPERASIONAL" && "bg-slate-100 text-slate-800 border-slate-300"
                          )}
                        >
                          {PO_CATEGORY_LABEL[r.po_to] ?? r.po_to}
                        </span>
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 text-right tabular-nums font-semibold">
                        {formatNumber(r.qty_order)}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 text-slate-600">
                        {r.satuan_order || "-"}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {r.total_harga > 0 ? formatRupiah(r.total_harga) : "-"}
                      </td>
                      <td className="border-r border-slate-200 px-1.5 py-1">
                        <select
                          aria-label={`Ubah status bayar ${r.nama_barang}`}
                          value={r.status_bayar || "BELUM BAYAR"}
                          disabled={updateStatusMutation.isPending}
                          onChange={(e) =>
                            updateStatusMutation.mutate({ id: r.id, status: e.target.value })
                          }
                          className={cn(
                            "h-7 px-1.5 rounded text-[10px] font-semibold border cursor-pointer",
                            r.status_bayar === "OK" && "bg-emerald-50 text-emerald-800 border-emerald-200",
                            r.status_bayar === "TEMPO" && "bg-blue-50 text-blue-800 border-blue-200",
                            (!r.status_bayar || r.status_bayar === "BELUM BAYAR") &&
                              "bg-rose-50 text-rose-800 border-rose-200"
                          )}
                        >
                          <option value="BELUM BAYAR">BELUM BAYAR</option>
                          <option value="TEMPO">TEMPO</option>
                          <option value="OK">OK (LUNAS)</option>
                        </select>
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 whitespace-nowrap text-slate-600 tabular-nums">
                        {r.tgl_payment ? formatDate(r.tgl_payment) : "-"}
                      </td>
                      <td className="border-r border-slate-200 px-2.5 py-2 whitespace-nowrap">
                        {isInv ? (
                          <span className="inline-flex items-center gap-1 text-teal-800 font-semibold">
                            <PackageCheck className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
                            +{formatNumber(r.qty_masuk_stok ?? r.qty_order)} {r.satuan_stok ?? r.satuan_order ?? ""}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-900 font-medium">
                            <Utensils className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                            Laporan Saja (Non-Stok)
                          </span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-1.5 py-1 text-center">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-slate-400 hover:text-red-600 cursor-pointer"
                            aria-label={`Hapus catatan belanja ${r.nama_barang}`}
                            title="Hapus baris laporan ini (tidak menghapus mutasi stok di Riwayat)"
                            onClick={() => setDeleteTarget(r)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </td>
                      )}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Hapus Baris Laporan Belanja?"
        description={
          deleteTarget
            ? `Hapus "${deleteTarget.nama_barang}" dari Rekap Belanja? (Untuk membatalkan mutasi stok BAR/KITCHEN, hapus juga notanya di halaman Riwayat.)`
            : ""
        }
        confirmLabel="Ya, Hapus"
        loading={deleteRowMutation.isPending}
        onConfirm={() => deleteTarget && deleteRowMutation.mutate(deleteTarget.id)}
      />
    </div>
  )
}
