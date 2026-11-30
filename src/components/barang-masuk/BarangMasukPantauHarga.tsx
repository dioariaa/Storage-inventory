import { Fragment, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { formatDate, formatRupiah, cn } from "@/lib/utils"
import {
  fetchAllBelanjaHistory,
  buildPriceTrends,
  exportPriceTrackerExcel,
  formatEffectivePrice,
  formatPercentDelta,
  type PriceTrendItem,
} from "@/lib/priceTracker"
import type { BahanBaku } from "@/types/database"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Sparkles,
  Search,
  Download,
  ChevronDown,
  ChevronUp,
  Store,
  AlertTriangle,
  Info,
} from "lucide-react"

type TrendFilter = "all" | "spike" | "up" | "down" | "stable" | "new"
type DivFilter = "all" | "bar" | "kitchen" | "other"

export function BarangMasukPantauHarga() {
  const [search, setSearch] = useState("")
  const [trendFilter, setTrendFilter] = useState<TrendFilter>("all")
  const [divFilter, setDivFilter] = useState<DivFilter>("all")
  const [expandedKey, setExpandedKey] = useState<string | null>(null)

  const { data: bahanList } = useQuery({
    queryKey: ["bahan-baku-all-for-price"],
    queryFn: () =>
      fetchAllRows<BahanBaku>((from, to) =>
        supabase.from("bahan_baku").select("*").order("id", { ascending: true }).range(from, to)
      ),
  })

  const {
    data: belanjaRes,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ["belanja-harian-all-history"],
    queryFn: fetchAllBelanjaHistory,
    staleTime: 30_000,
  })

  const bahanMap = useMemo(
    () => new Map((bahanList ?? []).map((b) => [b.id, b])),
    [bahanList]
  )

  const trends = useMemo(
    () => buildPriceTrends(belanjaRes?.rows ?? [], bahanMap),
    [belanjaRes, bahanMap]
  )

  const counts = useMemo(() => {
    let up = 0
    let spike = 0
    let down = 0
    let stable = 0
    let baru = 0
    for (const t of trends) {
      if (t.direction === "up") {
        up++
        if (t.isSignificantRise) spike++
      } else if (t.direction === "down") down++
      else if (t.direction === "stable") stable++
      else baru++
    }
    return { all: trends.length, up, spike, down, stable, new: baru }
  }, [trends])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return trends.filter((t) => {
      if (divFilter !== "all" && t.division !== divFilter) return false
      if (trendFilter === "spike" && !t.isSignificantRise) return false
      if (trendFilter === "up" && t.direction !== "up") return false
      if (trendFilter === "down" && t.direction !== "down") return false
      if (trendFilter === "stable" && t.direction !== "stable") return false
      if (trendFilter === "new" && t.direction !== "new") return false
      if (q) {
        const hitName = t.nama.toLowerCase().includes(q)
        const hitVendor =
          t.latestVendor.toLowerCase().includes(q) ||
          t.cheapestVendor.toLowerCase().includes(q) ||
          t.history.some((h) => h.vendor.toLowerCase().includes(q))
        if (!hitName && !hitVendor) return false
      }
      return true
    })
  }, [trends, divFilter, trendFilter, search])

  const renderDirectionBadge = (t: PriceTrendItem) => {
    if (t.direction === "up") {
      return (
        <Badge
          variant="outline"
          className={cn(
            "font-bold tabular-nums gap-1 whitespace-nowrap",
            t.isSignificantRise
              ? "bg-rose-100 text-rose-900 border-rose-300"
              : "bg-red-50 text-red-700 border-red-200"
          )}
        >
          <TrendingUp className="h-3 w-3" aria-hidden="true" />
          {formatPercentDelta(t.diffPercent)}
        </Badge>
      )
    }
    if (t.direction === "down") {
      return (
        <Badge
          variant="outline"
          className="font-bold tabular-nums gap-1 whitespace-nowrap bg-emerald-50 text-emerald-800 border-emerald-200"
        >
          <TrendingDown className="h-3 w-3" aria-hidden="true" />
          {formatPercentDelta(t.diffPercent)}
        </Badge>
      )
    }
    if (t.direction === "stable") {
      return (
        <Badge variant="outline" className="text-slate-600 bg-slate-50 gap-1 whitespace-nowrap">
          <Minus className="h-3 w-3" aria-hidden="true" />
          Stabil
        </Badge>
      )
    }
    return (
      <Badge variant="outline" className="text-sky-800 bg-sky-50 border-sky-200 gap-1 whitespace-nowrap">
        <Sparkles className="h-3 w-3" aria-hidden="true" />
        1× beli
      </Badge>
    )
  }

  return (
    <div className="space-y-4">
      {belanjaRes?.usingLocalFallback && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
          <Info className="h-4 w-4 text-amber-600 shrink-0" />
          <span>
            Membaca riwayat harga dari penyimpanan lokal browser (jalankan SQL <code className="font-mono">020_barang_masuk_po_rekap.sql</code> agar riwayat harga sinkron di semua perangkat).
          </span>
        </div>
      )}

      {error && (
        <QueryErrorState title="Gagal memuat data Pantau Harga" error={error} onRetry={() => refetch()} />
      )}

      {/* 4 KPI Cards (clickable) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setTrendFilter((f) => (f === "up" ? "all" : "up"))}
          className={cn(
            "text-left rounded-xl border p-3.5 transition-all cursor-pointer bg-white",
            trendFilter === "up" || trendFilter === "spike"
              ? "ring-2 ring-rose-500 border-rose-300 bg-rose-50/40"
              : "hover:border-rose-200"
          )}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700">
            <span>Naik Harga</span>
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-rose-900 mt-1 tabular-nums">{counts.up}</p>
          <p className="text-[11px] text-rose-700/80 mt-0.5">
            {counts.spike > 0 ? `${counts.spike} item naik tajam (≥10%)` : "Belum ada lonjakan ≥10%"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setTrendFilter((f) => (f === "down" ? "all" : "down"))}
          className={cn(
            "text-left rounded-xl border p-3.5 transition-all cursor-pointer bg-white",
            trendFilter === "down"
              ? "ring-2 ring-emerald-500 border-emerald-300 bg-emerald-50/40"
              : "hover:border-emerald-200"
          )}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>Turun Harga</span>
            <TrendingDown className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-emerald-900 mt-1 tabular-nums">{counts.down}</p>
          <p className="text-[11px] text-emerald-700/80 mt-0.5">Lebih hemat dari beli sebelumnya</p>
        </button>

        <button
          type="button"
          onClick={() => setTrendFilter((f) => (f === "stable" ? "all" : "stable"))}
          className={cn(
            "text-left rounded-xl border p-3.5 transition-all cursor-pointer bg-white",
            trendFilter === "stable"
              ? "ring-2 ring-slate-500 border-slate-400 bg-slate-50"
              : "hover:border-slate-300"
          )}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>Harga Stabil</span>
            <Minus className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{counts.stable}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Perubahan ≤ 0,5%</p>
        </button>

        <button
          type="button"
          onClick={() => setTrendFilter("all")}
          className={cn(
            "text-left rounded-xl border p-3.5 transition-all cursor-pointer bg-white",
            trendFilter === "all" ? "ring-2 ring-primary border-primary/40" : "hover:border-slate-300"
          )}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
            <span>Total Terpantau</span>
            <Store className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-foreground mt-1 tabular-nums">{counts.all}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {counts.new} barang baru 1× beli
          </p>
        </button>
      </div>

      {/* Filter Bar */}
      <Card>
        <CardContent className="p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-3 pointer-events-none" />
              <Input
                type="search"
                placeholder="Cari nama barang, bahan, atau vendor..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-10 bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border bg-slate-50 p-0.5 h-10 items-center">
                {(
                  [
                    { key: "all", label: "Semua" },
                    { key: "bar", label: "Bar" },
                    { key: "kitchen", label: "Kitchen" },
                    { key: "other", label: "Lainnya" },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => setDivFilter(d.key)}
                    className={cn(
                      "px-2.5 h-8 rounded-md text-xs font-semibold transition-colors cursor-pointer",
                      divFilter === d.key
                        ? "bg-white text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 gap-1.5 cursor-pointer"
                disabled={filtered.length === 0}
                onClick={() => exportPriceTrackerExcel(filtered, divFilter)}
              >
                <Download className="h-4 w-4 text-emerald-700" />
                Export Excel
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {(
              [
                { key: "all", label: `Semua (${counts.all})` },
                ...(counts.spike > 0
                  ? [{ key: "spike" as const, label: `Naik Tajam ≥10% (${counts.spike})` }]
                  : []),
                { key: "up", label: `Naik (${counts.up})` },
                { key: "down", label: `Turun (${counts.down})` },
                { key: "stable", label: `Stabil (${counts.stable})` },
                { key: "new", label: `Baru 1× Beli (${counts.new})` },
              ] as const
            ).map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setTrendFilter(chip.key)}
                className={cn(
                  "h-7 px-3 rounded-full border font-semibold transition-colors cursor-pointer",
                  trendFilter === chip.key
                    ? chip.key === "spike" || chip.key === "up"
                      ? "bg-rose-700 text-white border-rose-700"
                      : chip.key === "down"
                        ? "bg-emerald-700 text-white border-emerald-700"
                        : "bg-primary text-primary-foreground border-primary"
                    : "bg-white text-muted-foreground border-border hover:text-foreground"
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Content */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : trends.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2">
            <TrendingUp className="h-10 w-10 text-muted-foreground/40 mx-auto" />
            <p className="font-semibold text-sm">Belum ada riwayat harga belanja</p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Simpan transaksi belanja beserta harga satuannya di tab <strong>Lembar Input (Excel)</strong>. Begitu sebuah barang dibeli lebih dari 1 kali, kenaikan dan penurunan harganya langsung terdeteksi otomatis di sini.
            </p>
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Tidak ada barang yang cocok dengan filter ini.
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Table */}
          <Card className="hidden lg:block overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b text-xs text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Barang / Bahan</th>
                    <th className="text-center px-3 py-3 font-semibold">Perubahan</th>
                    <th className="text-right px-3 py-3 font-semibold">Harga Terakhir</th>
                    <th className="text-right px-3 py-3 font-semibold">Harga Sebelumnya</th>
                    <th className="text-left px-3 py-3 font-semibold">Vendor Termurah</th>
                    <th className="text-center px-3 py-3 font-semibold">Riwayat</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filtered.map((t) => {
                    const isOpen = expandedKey === t.key
                    return (
                      <Fragment key={t.key}>
                        <tr
                          onClick={() => setExpandedKey(isOpen ? null : t.key)}
                          className={cn(
                            "cursor-pointer transition-colors hover:bg-slate-50",
                            t.isSignificantRise && "bg-rose-50/35"
                          )}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-foreground">{t.nama}</span>
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                {t.poTo === "STAFF_MEAL" ? "Staff Meal" : t.poTo}
                              </Badge>
                              {t.isSignificantRise && (
                                <AlertTriangle
                                  className="h-3.5 w-3.5 text-rose-600 shrink-0"
                                  aria-label="Kenaikan harga tajam"
                                />
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                              {t.unitMode === "stock"
                                ? `Basis stok: ${formatEffectivePrice(t.latestEffectivePrice, t.effectiveUnitLabel)}`
                                : `Basis beli: per ${t.effectiveUnitLabel}`}
                            </p>
                          </td>

                          <td className="px-3 py-3 text-center">{renderDirectionBadge(t)}</td>

                          <td className="px-3 py-3 text-right">
                            <p className="font-bold tabular-nums">
                              {formatRupiah(t.latestOrderPrice)}{" "}
                              <span className="text-[11px] font-normal text-muted-foreground">
                                /{t.latestOrderUnit}
                              </span>
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {formatDate(t.latestDate)} · {t.latestVendor}
                            </p>
                          </td>

                          <td className="px-3 py-3 text-right">
                            {t.prevOrderPrice !== null && t.prevDate ? (
                              <>
                                <p className="tabular-nums text-muted-foreground font-medium">
                                  {formatRupiah(t.prevOrderPrice)}{" "}
                                  <span className="text-[11px]">/{t.prevOrderUnit}</span>
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  {formatDate(t.prevDate)} · {t.prevVendor}
                                </p>
                              </>
                            ) : (
                              <span className="text-xs text-muted-foreground">Belum ada pembanding</span>
                            )}
                          </td>

                          <td className="px-3 py-3">
                            <p className="text-xs font-semibold text-emerald-800">{t.cheapestVendor}</p>
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {formatRupiah(t.cheapestOrderPrice)}/{t.cheapestOrderUnit} ({formatDate(t.cheapestDate)})
                            </p>
                          </td>

                          <td className="px-3 py-3 text-center">
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                              {t.purchaseCount}×
                              {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            </span>
                          </td>
                        </tr>

                        {isOpen && (
                          <tr className="bg-slate-50/80">
                            <td colSpan={6} className="px-6 py-3">
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="font-semibold text-foreground">
                                    Riwayat Pembelian — {t.nama}
                                  </span>
                                  <span className="text-muted-foreground">
                                    Rentang: <b>{formatEffectivePrice(t.minEffectivePrice, t.effectiveUnitLabel)}</b> s/d{" "}
                                    <b>{formatEffectivePrice(t.maxEffectivePrice, t.effectiveUnitLabel)}</b> · Rata-rata{" "}
                                    <b>{formatEffectivePrice(t.avgEffectivePrice, t.effectiveUnitLabel)}</b>
                                  </span>
                                </div>
                                <div className="rounded-lg border bg-white overflow-hidden">
                                  <table className="w-full text-xs">
                                    <thead className="bg-slate-50 text-muted-foreground border-b">
                                      <tr>
                                        <th className="text-left px-3 py-2">Tanggal</th>
                                        <th className="text-left px-3 py-2">Vendor</th>
                                        <th className="text-right px-3 py-2">Qty Beli</th>
                                        <th className="text-right px-3 py-2">Harga Order</th>
                                        <th className="text-right px-3 py-2">Harga / {t.effectiveUnitLabel}</th>
                                        <th className="text-right px-3 py-2">Selisih vs Sebelumnya</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y">
                                      {t.history.map((h) => (
                                        <tr key={h.id}>
                                          <td className="px-3 py-2 whitespace-nowrap">{formatDate(h.tgl_belanja)}</td>
                                          <td className="px-3 py-2">{h.vendor}</td>
                                          <td className="px-3 py-2 text-right tabular-nums">
                                            {h.qty_order} {h.satuan_order}
                                          </td>
                                          <td className="px-3 py-2 text-right tabular-nums font-medium">
                                            {formatRupiah(h.harga_satuan)}/{h.satuan_order}
                                          </td>
                                          <td className="px-3 py-2 text-right tabular-nums">
                                            {formatEffectivePrice(h.effectiveUnitPrice, h.effectiveUnitLabel)}
                                          </td>
                                          <td className="px-3 py-2 text-right tabular-nums font-semibold">
                                            {h.diffPercentFromPrev === null ? (
                                              <span className="text-muted-foreground font-normal">Awal</span>
                                            ) : h.diffPercentFromPrev > 0.5 ? (
                                              <span className="text-rose-700">
                                                ▲ {formatPercentDelta(h.diffPercentFromPrev)}
                                              </span>
                                            ) : h.diffPercentFromPrev < -0.5 ? (
                                              <span className="text-emerald-700">
                                                ▼ {formatPercentDelta(h.diffPercentFromPrev)}
                                              </span>
                                            ) : (
                                              <span className="text-slate-500">Stabil</span>
                                            )}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile Cards */}
          <div className="lg:hidden space-y-3">
            {filtered.map((t) => {
              const isOpen = expandedKey === t.key
              return (
                <Card key={t.key} className={cn(t.isSignificantRise && "border-rose-300 bg-rose-50/20")}>
                  <CardContent className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-sm leading-snug">{t.nama}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {t.poTo} · {t.purchaseCount}× beli
                        </p>
                      </div>
                      {renderDirectionBadge(t)}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="text-[10px] text-muted-foreground">Harga Terakhir</p>
                        <p className="font-bold tabular-nums mt-0.5">
                          {formatRupiah(t.latestOrderPrice)}/{t.latestOrderUnit}
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          {formatDate(t.latestDate)} · {t.latestVendor}
                        </p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="text-[10px] text-muted-foreground">Sebelumnya</p>
                        <p className="font-semibold tabular-nums mt-0.5 text-muted-foreground">
                          {t.prevOrderPrice !== null
                            ? `${formatRupiah(t.prevOrderPrice)}/${t.prevOrderUnit}`
                            : "Belum ada"}
                        </p>
                        {t.prevDate && (
                          <p className="text-[10px] text-muted-foreground truncate">
                            {formatDate(t.prevDate)} · {t.prevVendor}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-1 border-t">
                      <span className="text-emerald-800 truncate">
                        Termurah: <b>{t.cheapestVendor}</b> ({formatRupiah(t.cheapestOrderPrice)})
                      </span>
                      <button
                        type="button"
                        onClick={() => setExpandedKey(isOpen ? null : t.key)}
                        className="text-primary font-semibold inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                      >
                        Riwayat
                        {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    {isOpen && (
                      <div className="border-t pt-2 space-y-1.5">
                        {t.history.map((h) => (
                          <div key={h.id} className="flex items-center justify-between text-[11px] bg-slate-50 rounded px-2.5 py-1.5">
                            <div>
                              <span className="font-medium">{formatDate(h.tgl_belanja)}</span> ·{" "}
                              <span className="text-muted-foreground">{h.vendor}</span>
                            </div>
                            <div className="text-right tabular-nums">
                              <span className="font-semibold">{formatRupiah(h.harga_satuan)}</span>
                              {h.diffPercentFromPrev !== null && Math.abs(h.diffPercentFromPrev) > 0.5 && (
                                <span
                                  className={cn(
                                    "ml-1.5 font-bold",
                                    h.diffPercentFromPrev > 0 ? "text-rose-700" : "text-emerald-700"
                                  )}
                                >
                                  {formatPercentDelta(h.diffPercentFromPrev)}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
