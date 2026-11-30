import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useState, useMemo } from "react"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { formatDate, formatDateTime, formatNumber, today, daysAgo, getErrorMessage } from "@/lib/utils"
import { useAuthStore } from "@/stores/authStore"
import { toast } from "@/stores/toastStore"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { History, Trash2, ChevronDown, ChevronUp, Layers, List } from "lucide-react"
import type { MutasiDashboard } from "@/types/database"
import { TRANSACTION_SOURCE_LABEL, OUT_REASON_LABEL } from "@/types/database"
import { PageHeader } from "@/components/common/PageHeader"

interface NotaGroup {
  transaksi_id: string
  tgl_transaksi: string
  waktu_pencatatan: string
  jenis: "IN" | "OUT"
  sumber: MutasiDashboard["sumber"]
  alasan_out: MutasiDashboard["alasan_out"]
  catatan: string | null
  created_by_name: string | null
  items: MutasiDashboard[]
}

export function RiwayatPage() {
  const { profile } = useAuthStore()
  const isAdmin = profile?.role === "admin"
  const queryClient = useQueryClient()

  const [viewMode, setViewMode] = useState<"nota" | "baris">("nota")
  const [dateFrom, setDateFrom] = useState(() => daysAgo(30))
  const [dateTo, setDateTo] = useState(today)
  const [filterDivision, setFilterDivision] = useState<"all" | "bar" | "kitchen">("all")
  const [filterBahan, setFilterBahan] = useState("")
  const [filterJenis, setFilterJenis] = useState("all")
  const [filterSumber, setFilterSumber] = useState("all")
  const [expandedNotas, setExpandedNotas] = useState<Set<string>>(() => new Set())
  const [deleteTarget, setDeleteTarget] = useState<NotaGroup | null>(null)

  const { data: mutasi, isLoading, error, refetch } = useQuery({
    queryKey: ["riwayat", dateFrom, dateTo, filterBahan, filterJenis, filterSumber],
    queryFn: () =>
      fetchAllRows<MutasiDashboard>((from, to) => {
        let q = supabase.from("v_mutasi_dashboard").select("*")
        if (dateFrom) q = q.gte("tgl_transaksi", dateFrom)
        if (dateTo) q = q.lte("tgl_transaksi", dateTo)
        if (filterBahan) q = q.eq("bahan_baku_id", filterBahan)
        if (filterJenis !== "all") q = q.eq("jenis", filterJenis)
        if (filterSumber !== "all") q = q.eq("sumber", filterSumber)

        return q
          .order("tgl_transaksi", { ascending: false })
          .order("waktu_pencatatan", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      }),
  })

  const { data: bahanList } = useQuery({
    queryKey: ["bahan-baku-options-div"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("bahan_baku")
        .select("id, nama, division")
        .order("nama")
      if (error) throw error
      return data as { id: string; nama: string; division: "bar" | "kitchen" }[]
    },
  })

  const bahanDivMap = useMemo(() => {
    const m = new Map<string, "bar" | "kitchen">()
    for (const b of bahanList ?? []) m.set(b.id, b.division)
    return m
  }, [bahanList])

  const bahanSelectOptions = useMemo(() => {
    const list = bahanList ?? []
    const pool = filterDivision === "all" ? list : list.filter((b) => b.division === filterDivision)
    return pool.map((b) => ({
      id: b.id,
      label: b.nama,
      hint: b.division === "bar" ? "Bar" : "Kitchen",
    }))
  }, [bahanList, filterDivision])

  const filteredMutasi = useMemo(() => {
    const list = mutasi ?? []
    if (filterDivision === "all") return list
    return list.filter((row) => bahanDivMap.get(row.bahan_baku_id) === filterDivision)
  }, [mutasi, filterDivision, bahanDivMap])

  // Kelompokkan per transaksi_id (Nota) agar user jelas melihat 1 transaksi = N bahan
  const notaGroups = useMemo<NotaGroup[]>(() => {
    const map = new Map<string, NotaGroup>()
    for (const row of filteredMutasi) {
      const existing = map.get(row.transaksi_id)
      if (existing) {
        existing.items.push(row)
      } else {
        map.set(row.transaksi_id, {
          transaksi_id: row.transaksi_id,
          tgl_transaksi: row.tgl_transaksi,
          waktu_pencatatan: row.waktu_pencatatan,
          jenis: row.jenis,
          sumber: row.sumber,
          alasan_out: row.alasan_out,
          catatan: row.catatan,
          created_by_name: row.created_by_name,
          items: [row],
        })
      }
    }
    return [...map.values()]
  }, [filteredMutasi])

  const notaByTrxId = useMemo(() => new Map(notaGroups.map((n) => [n.transaksi_id, n])), [notaGroups])

  const toggleNota = (trxId: string) => {
    setExpandedNotas((prev) => {
      const next = new Set(prev)
      if (next.has(trxId)) next.delete(trxId)
      else next.add(trxId)
      return next
    })
  }

  const deleteMutation = useMutation({
    mutationFn: async (transaksiId: string) => {
      const rpcRes = await (supabase as any).rpc("hapus_transaksi", {
        p_transaksi_id: transaksiId,
      })

      if (rpcRes.error) {
        const msg = String(rpcRes.error.message ?? "")
        const missingFn =
          rpcRes.error.code === "PGRST202" ||
          rpcRes.error.code === "42883" ||
          msg.includes("hapus_transaksi")
        if (!missingFn) throw rpcRes.error

        const { data: trx, error: trxErr } = await supabase
          .from("transaksi")
          .select("id, penjualan_id, produksi_id")
          .eq("id", transaksiId)
          .single()
        if (trxErr) throw trxErr

        if ((trx as any)?.penjualan_id) {
          const { error: pErr } = await supabase
            .from("penjualan")
            .delete()
            .eq("id", (trx as any).penjualan_id)
          if (pErr) throw pErr
        }

        if ((trx as any)?.produksi_id) {
          const { error: dErr } = await supabase
            .from("transaksi")
            .delete()
            .eq("produksi_id", (trx as any).produksi_id)
          if (dErr) throw dErr
        } else {
          const { error: dErr } = await supabase
            .from("transaksi")
            .delete()
            .eq("id", transaksiId)
          if (dErr) throw dErr
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["riwayat"] })
      queryClient.invalidateQueries({ queryKey: ["mutasi"] })
      queryClient.invalidateQueries({ queryKey: ["mutasi-menu"] })
      queryClient.invalidateQueries({ queryKey: ["saldo-bahan-baku"] })
      queryClient.invalidateQueries({ queryKey: ["rekap-mutasi"] })
      queryClient.invalidateQueries({ queryKey: ["variance-details"] })
      setDeleteTarget(null)
      toast.success("Nota transaksi berhasil dihapus permanen & saldo disesuaikan.")
    },
    onError: (err: unknown) => {
      setDeleteTarget(null)
      toast.error(`Gagal menghapus transaksi: ${getErrorMessage(err)}`)
    },
  })

  const colCount = isAdmin ? 11 : 10

  return (
    <div className="space-y-5">
      <PageHeader
        icon={History}
        title="Riwayat Transaksi"
        description="Penelusuran lengkap mutasi per nota maupun per baris bahan baku"
      >
        <div className="inline-flex rounded-lg border bg-muted p-1 gap-1" role="group" aria-label="Mode tampilan riwayat">
          <Button
            type="button"
            size="sm"
            variant={viewMode === "nota" ? "default" : "ghost"}
            className="h-8 text-xs gap-1.5 cursor-pointer"
            onClick={() => setViewMode("nota")}
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            Per Nota ({notaGroups.length})
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewMode === "baris" ? "default" : "ghost"}
            className="h-8 text-xs gap-1.5 cursor-pointer"
            onClick={() => setViewMode("baris")}
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
            Per Baris ({filteredMutasi.length})
          </Button>
        </div>
      </PageHeader>

      {error && (
        <QueryErrorState title="Gagal memuat riwayat transaksi" error={error} onRetry={() => refetch()} />
      )}

      {/* Filter Bar */}
      <Card>
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground mr-1">Divisi:</span>
            {(["all", "bar", "kitchen"] as const).map((div) => (
              <Button
                key={div}
                type="button"
                size="sm"
                variant={filterDivision === div ? "default" : "outline"}
                className="h-8 text-xs cursor-pointer"
                onClick={() => {
                  setFilterDivision(div)
                  setFilterBahan("")
                }}
              >
                {div === "all" ? "Semua Divisi" : div === "bar" ? "Bar" : "Kitchen"}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Dari Tanggal</Label>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-10" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Sampai Tanggal</Label>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-10" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Bahan Baku</Label>
              <SearchableSelect
                value={filterBahan}
                onChange={setFilterBahan}
                options={bahanSelectOptions}
                placeholder="Semua bahan..."
                emptyText="Bahan tidak ditemukan"
                allowClear
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Jenis</Label>
              <Select value={filterJenis} onValueChange={setFilterJenis}>
                <SelectTrigger className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua Jenis</SelectItem>
                  <SelectItem value="IN">Masuk (IN)</SelectItem>
                  <SelectItem value="OUT">Keluar (OUT)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Sumber</Label>
              <Select value={filterSumber} onValueChange={setFilterSumber}>
                <SelectTrigger className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua Sumber</SelectItem>
                  <SelectItem value="MANUAL_IN">Barang Masuk Manual</SelectItem>
                  <SelectItem value="MANUAL_OUT">Barang Keluar Manual</SelectItem>
                  <SelectItem value="PRODUKSI">Input Masak / Produksi</SelectItem>
                  <SelectItem value="POS_IMPORT">Import POS</SelectItem>
                  <SelectItem value="MANUAL_SALE">Penjualan Kasir</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {viewMode === "nota" ? (
        /* Mode Per Nota (Default — jelas 1 nota = N item sebelum dihapus!) */
        <div className="space-y-3">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="p-4 space-y-2">
                  <Skeleton className="h-5 w-1/3" />
                  <Skeleton className="h-4 w-2/3" />
                </CardContent>
              </Card>
            ))
          ) : notaGroups.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground text-sm">
                Tidak ada nota transaksi ditemukan untuk filter ini.
              </CardContent>
            </Card>
          ) : (
            notaGroups.map((nota) => {
              const isOpen = expandedNotas.has(nota.transaksi_id)
              return (
                <Card key={nota.transaksi_id} className="overflow-hidden">
                  <div className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleNota(nota.transaksi_id)}
                      className="flex-1 text-left min-w-0 space-y-1 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={nota.jenis === "IN" ? "success" : "destructive"} className="h-5 text-[10px]">
                          {nota.jenis === "IN" ? "MASUK" : "KELUAR"}
                        </Badge>
                        <span className="font-semibold text-sm text-foreground">
                          {TRANSACTION_SOURCE_LABEL[nota.sumber] ?? nota.sumber}
                        </span>
                        <Badge variant="outline" className="text-[11px] h-5">
                          {nota.items.length} bahan
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {formatDate(nota.tgl_transaksi)} · {formatDateTime(nota.waktu_pencatatan)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {nota.catatan
                          ? nota.catatan
                          : nota.alasan_out
                            ? `Alasan: ${OUT_REASON_LABEL[nota.alasan_out] ?? nota.alasan_out}`
                            : nota.items.slice(0, 4).map((it) => it.bahan_baku_nama).join(", ")}
                        {nota.created_by_name ? ` · oleh ${nota.created_by_name}` : ""}
                      </p>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-9 text-xs gap-1 cursor-pointer"
                        onClick={() => toggleNota(nota.transaksi_id)}
                      >
                        {isOpen ? (
                          <>Tutup <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /></>
                        ) : (
                          <>Lihat {nota.items.length} Bahan <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /></>
                        )}
                      </Button>
                      {isAdmin && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-9 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 gap-1 cursor-pointer"
                          onClick={() => setDeleteTarget(nota)}
                          aria-label={`Hapus nota ${nota.transaksi_id}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Hapus Nota
                        </Button>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="border-t bg-muted/15 overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b bg-muted/40 text-muted-foreground">
                            <th className="text-left px-4 py-2 font-semibold">Bahan Baku</th>
                            <th className="text-right px-4 py-2 font-semibold">Jumlah</th>
                            <th className="text-right px-4 py-2 font-semibold">Saldo Sebelum</th>
                            <th className="text-right px-4 py-2 font-semibold">Saldo Sesudah</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {nota.items.map((it) => (
                            <tr key={it.id} className="hover:bg-muted/20">
                              <td className="px-4 py-2 font-medium">{it.bahan_baku_nama}</td>
                              <td className="px-4 py-2 text-right font-semibold tabular-nums">
                                <span className={it.jenis === "IN" ? "text-green-700" : "text-red-600"}>
                                  {it.jenis === "IN" ? "+" : "-"}{formatNumber(it.qty)} {it.satuan}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-right text-muted-foreground tabular-nums">
                                {formatNumber(it.saldo_sebelum)} {it.satuan}
                              </td>
                              <td className="px-4 py-2 text-right font-semibold tabular-nums">
                                {formatNumber(it.saldo_sesudah)} {it.satuan}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              )
            })
          )}
        </div>
      ) : (
        /* Mode Per Baris (Audit detail) */
        <Card>
          <CardHeader className="py-4 border-b bg-muted/30">
            <CardTitle className="text-sm font-bold uppercase tracking-wider">
              Hasil ({isLoading ? "..." : filteredMutasi.length} baris mutasi)
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="hidden lg:block max-h-[600px] overflow-y-auto">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/95 backdrop-blur-sm z-10 border-b">
                    <tr>
                      <th className="text-left px-2.5 py-3 font-medium text-muted-foreground whitespace-nowrap">Tgl</th>
                      <th className="text-left px-2.5 py-3 font-medium text-muted-foreground whitespace-nowrap">Waktu Catat</th>
                      <th className="text-left px-2.5 py-3 font-medium text-muted-foreground">Bahan Baku</th>
                      <th className="text-center px-2 py-3 font-medium text-muted-foreground">Jenis</th>
                      <th className="text-right px-2.5 py-3 font-medium text-muted-foreground">Qty</th>
                      <th className="text-right px-2.5 py-3 font-medium text-muted-foreground whitespace-nowrap">Saldo Sblm</th>
                      <th className="text-right px-2.5 py-3 font-medium text-muted-foreground whitespace-nowrap">Saldo Ssdh</th>
                      <th className="text-left px-2.5 py-3 font-medium text-muted-foreground">Sumber</th>
                      <th className="text-left px-2.5 py-3 font-medium text-muted-foreground">Catatan</th>
                      <th className="text-left px-2.5 py-3 font-medium text-muted-foreground">User</th>
                      {isAdmin && (
                        <th className="text-center px-2 py-3 font-medium text-muted-foreground sticky right-0 bg-muted/95">Aksi</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {isLoading ? (
                      Array.from({ length: 5 }).map((_, i) => (
                        <tr key={i}>
                          {Array.from({ length: colCount }).map((_, j) => (
                            <td key={j} className="px-2.5 py-3">
                              <Skeleton className="h-4 w-full" />
                            </td>
                          ))}
                        </tr>
                      ))
                    ) : filteredMutasi.length === 0 ? (
                      <tr>
                        <td colSpan={colCount} className="px-4 py-12 text-center text-muted-foreground">
                          Tidak ada transaksi ditemukan untuk filter ini.
                        </td>
                      </tr>
                    ) : (
                      filteredMutasi.map((row) => {
                        const parentNota = notaByTrxId.get(row.transaksi_id)
                        return (
                          <tr key={row.id} className="hover:bg-muted/30 transition-colors">
                            <td className="px-2.5 py-2.5 whitespace-nowrap text-xs">{formatDate(row.tgl_transaksi)}</td>
                            <td className="px-2.5 py-2.5 whitespace-nowrap text-muted-foreground text-xs">
                              {formatDateTime(row.waktu_pencatatan)}
                            </td>
                            <td className="px-2.5 py-2.5 font-medium text-xs max-w-[180px] truncate" title={row.bahan_baku_nama}>
                              {row.bahan_baku_nama}
                            </td>
                            <td className="px-2 py-2.5 text-center">
                              <Badge variant={row.jenis === "IN" ? "success" : "destructive"} className="h-5">
                                {row.jenis === "IN" ? "Masuk" : "Keluar"}
                              </Badge>
                            </td>
                            <td className="px-2.5 py-2.5 text-right font-medium tabular-nums whitespace-nowrap text-xs">
                              <span className={row.jenis === "IN" ? "text-green-700" : "text-red-600"}>
                                {row.jenis === "IN" ? "+" : "-"}{formatNumber(row.qty)} {row.satuan}
                              </span>
                            </td>
                            <td className="px-2.5 py-2.5 text-right text-muted-foreground tabular-nums whitespace-nowrap text-xs">
                              {formatNumber(row.saldo_sebelum)} {row.satuan}
                            </td>
                            <td className="px-2.5 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap text-xs">
                              {formatNumber(row.saldo_sesudah)} {row.satuan}
                            </td>
                            <td className="px-2.5 py-2.5 whitespace-nowrap">
                              <span className="text-xs text-muted-foreground font-medium">
                                {TRANSACTION_SOURCE_LABEL[row.sumber] ?? row.sumber}
                              </span>
                            </td>
                            <td className="px-2.5 py-2.5 text-muted-foreground text-xs max-w-[120px] truncate" title={row.catatan ?? ""}>
                              {row.catatan ?? (row.alasan_out ? OUT_REASON_LABEL[row.alasan_out] ?? row.alasan_out : "-")}
                            </td>
                            <td className="px-2.5 py-2.5 text-muted-foreground text-xs whitespace-nowrap">
                              {row.created_by_name ?? "-"}
                            </td>
                            {isAdmin && (
                              <td className="px-2 py-2 text-center sticky right-0 bg-card/95">
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                                  title={`Hapus nota ini (${parentNota?.items.length ?? 1} bahan)`}
                                  aria-label={`Hapus transaksi ${row.bahan_baku_nama}`}
                                  onClick={() => parentNota && setDeleteTarget(parentNota)}
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden="true" />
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

            <div className="lg:hidden max-h-[600px] overflow-y-auto divide-y divide-border">
              {isLoading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="p-4 space-y-2">
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                ))
              ) : filteredMutasi.length === 0 ? (
                <div className="px-4 py-12 text-center text-muted-foreground text-sm">
                  Tidak ada transaksi ditemukan untuk filter ini.
                </div>
              ) : (
                filteredMutasi.map((row) => {
                  const parentNota = notaByTrxId.get(row.transaksi_id)
                  return (
                    <div key={row.id} className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-sm">{row.bahan_baku_nama}</span>
                        <Badge variant={row.jenis === "IN" ? "success" : "destructive"} className="h-5">
                          {row.jenis === "IN" ? "Masuk" : "Keluar"}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">Jumlah</span>
                        <span className={`font-semibold tabular-nums ${row.jenis === "IN" ? "text-green-700" : "text-red-600"}`}>
                          {row.jenis === "IN" ? "+" : "-"}{formatNumber(row.qty)} {row.satuan}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>{formatDate(row.tgl_transaksi)} · {TRANSACTION_SOURCE_LABEL[row.sumber] ?? row.sumber}</span>
                        {isAdmin && parentNota && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-8 text-destructive gap-1 cursor-pointer"
                            onClick={() => setDeleteTarget(parentNota)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Hapus Nota ({parentNota.items.length})
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Dialog Konfirmasi Hapus Nota Permanen (Admin) — menampilkan daftar item yang ikut terhapus */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Hapus Nota Transaksi Permanen?"
        description={
          deleteTarget
            ? `Tindakan ini akan menghapus 1 nota berisi ${deleteTarget.items.length} bahan secara permanen dan langsung mengembalikan saldo stok.`
            : ""
        }
        confirmLabel="Ya, Hapus Permanen"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.transaksi_id)}
      >
        {deleteTarget && (
          <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1.5">
            <p><b>Tanggal:</b> {formatDate(deleteTarget.tgl_transaksi)}</p>
            <p><b>Sumber:</b> {TRANSACTION_SOURCE_LABEL[deleteTarget.sumber] ?? deleteTarget.sumber}</p>
            {deleteTarget.catatan && <p><b>Catatan:</b> {deleteTarget.catatan}</p>}
            <p className="pt-1 font-semibold">Bahan yang ikut dihapus ({deleteTarget.items.length}):</p>
            <ul className="max-h-32 overflow-y-auto list-disc list-inside text-muted-foreground space-y-0.5">
              {deleteTarget.items.map((it) => (
                <li key={it.id}>
                  {it.bahan_baku_nama} ({it.jenis === "IN" ? "+" : "-"}{formatNumber(it.qty)} {it.satuan})
                </li>
              ))}
            </ul>
            {(deleteTarget.sumber === "POS_IMPORT" || deleteTarget.sumber === "MANUAL_SALE") && (
              <p className="text-amber-800 font-medium pt-1">
                Data penjualan POS terkait juga akan dihapus sehingga file POS bisa di-import ulang bila salah.
              </p>
            )}
            {deleteTarget.sumber === "PRODUKSI" && (
              <p className="text-amber-800 font-medium pt-1">
                Kedua sisi Input Masak (bahan terpakai &amp; hasil masak) akan dihapus bersamaan agar stok seimbang.
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
