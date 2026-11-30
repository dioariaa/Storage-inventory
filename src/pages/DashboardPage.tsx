import { useQuery } from "@tanstack/react-query"
import { useState, useMemo } from "react"
import { Link } from "react-router-dom"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { useAuthStore } from "@/stores/authStore"
import {
  fetchDatabaseHealth,
  formatBytes,
  getLocalLastBackupAt,
  daysSinceIso,
} from "@/lib/databaseBackup"
import {
  fetchAllBelanjaHistory,
  buildPriceTrends,
  formatPercentDelta,
} from "@/lib/priceTracker"
import { formatDate, formatNumber, today, daysAgo, cn } from "@/lib/utils"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import type { MutasiDashboard, SaldoBahanBaku, MutasiMenu } from "@/types/database"
import {
  PackagePlus,
  PackageMinus,
  Archive,
  AlertTriangle,
  LayoutDashboard,
  Search,
  CookingPot,
  ArrowRight,
  Database,
  X,
  TrendingUp,
} from "lucide-react"
import { PageHeader } from "@/components/common/PageHeader"

export function DashboardPage() {
  const { profile } = useAuthStore()
  const isAdmin = profile?.role === "admin"
  const [dismissedBackupTip, setDismissedBackupTip] = useState(false)
  const [dateFrom, setDateFrom] = useState(() => daysAgo(30))
  const [dateTo, setDateTo] = useState(today)
  const [divisionFilter, setDivisionFilter] = useState<"all" | "bar" | "kitchen">("all")
  const [viewMode, setViewMode] = useState<"bahan" | "menu">("bahan")
  const [searchQuery, setSearchQuery] = useState("")
  const [saldoSearch, setSaldoSearch] = useState("")
  const [saldoQuickFilter, setSaldoQuickFilter] = useState<"all" | "empty" | "low" | "minus">("all")
  const [saldoJenisFilter, setSaldoJenisFilter] = useState<"all" | "BAHAN_BAKU" | "BAHAN_PRODUKSI">("all")

  const {
    data: mutasiMenu,
    isLoading: loadingMenu,
    error: errMenu,
    refetch: refetchMenu,
  } = useQuery({
    queryKey: ["mutasi-menu", dateFrom, dateTo],
    queryFn: () =>
      fetchAllRows<MutasiMenu>((from, to) => {
        let q = supabase.from("v_mutasi_menu").select("*")
        if (dateFrom) q = q.gte("tgl_transaksi", dateFrom)
        if (dateTo) q = q.lte("tgl_transaksi", dateTo)
        return q
          .order("tgl_transaksi", { ascending: false })
          .order("penjualan_id", { ascending: false })
          .order("menu_id", { ascending: false })
          .range(from, to)
      }),
  })

  const {
    data: mutasi,
    isLoading: loadingMutasi,
    error: errMutasi,
    refetch: refetchMutasi,
  } = useQuery({
    queryKey: ["mutasi", dateFrom, dateTo],
    queryFn: () =>
      fetchAllRows<MutasiDashboard>((from, to) => {
        let q = supabase.from("v_mutasi_dashboard").select("*")
        if (dateFrom) q = q.gte("tgl_transaksi", dateFrom)
        if (dateTo) q = q.lte("tgl_transaksi", dateTo)
        return q
          .order("tgl_transaksi", { ascending: false })
          .order("waktu_pencatatan", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to)
      }),
  })

  const {
    data: saldoList,
    isLoading: loadingSaldo,
    error: errSaldo,
    refetch: refetchSaldo,
  } = useQuery({
    queryKey: ["saldo-bahan-baku"],
    queryFn: async () => {
      const [saldoRes, jenisRes] = await Promise.all([
        supabase.from("v_saldo_bahan_baku").select("*").eq("is_active", true).order("nama"),
        supabase.from("bahan_baku").select("id, jenis").eq("is_active", true),
      ])
      if (saldoRes.error) throw saldoRes.error
      const jenisMap = new Map(
        ((jenisRes.data ?? []) as { id: string; jenis: "BAHAN_BAKU" | "BAHAN_PRODUKSI" }[]).map((x) => [x.id, x.jenis])
      )
      return ((saldoRes.data ?? []) as SaldoBahanBaku[]).map((s) => ({
        ...s,
        jenis: s.jenis ?? jenisMap.get(s.id) ?? "BAHAN_BAKU",
      }))
    },
  })

  const { data: menuDivisions } = useQuery({
    queryKey: ["menu-divisions"],
    queryFn: async () => {
      const { data, error } = await supabase.from("menu").select("id, division")
      if (error) throw error
      return data as { id: string; division: string }[]
    },
  })

  const { data: dbHealthRes } = useQuery({
    queryKey: ["database-health"],
    queryFn: fetchDatabaseHealth,
    enabled: isAdmin,
    staleTime: 1000 * 60 * 5,
    retry: false,
  })

  const { data: belanjaHistoryRes } = useQuery({
    queryKey: ["belanja-harian-all-history"],
    queryFn: fetchAllBelanjaHistory,
    enabled: isAdmin,
    staleTime: 1000 * 60 * 5,
    retry: false,
  })

  const recentPriceSpikes = useMemo(() => {
    if (!isAdmin || !belanjaHistoryRes?.rows?.length) return []
    const cutoff14d = daysAgo(14)
    const trends = buildPriceTrends(belanjaHistoryRes.rows)
    return trends.filter(
      (t) =>
        t.isSignificantRise &&
        t.latestDate >= cutoff14d &&
        (divisionFilter === "all" || t.division === divisionFilter)
    )
  }, [isAdmin, belanjaHistoryRes, divisionFilter])

  const dbHealth = dbHealthRes?.health ?? null
  const lastBackupIso = dbHealth?.last_backup_at ?? getLocalLastBackupAt()
  const daysSinceBackup = daysSinceIso(lastBackupIso)
  const showDbCapacityAlert = isAdmin && dbHealth && (dbHealth.status === "WARNING" || dbHealth.status === "CRITICAL")
  const showBackupReminder =
    isAdmin && !showDbCapacityAlert && !dismissedBackupTip && (daysSinceBackup === null || daysSinceBackup >= 7)

  const divisionMap = useMemo(
    () => new Map(menuDivisions?.map((m) => [m.id, m.division] as [string, string]) ?? []),
    [menuDivisions]
  )
  const bahanDivMap = useMemo(
    () => new Map(saldoList?.map((s) => [s.id, s.division] as [string, string]) ?? []),
    [saldoList]
  )

  const filteredSaldoByDiv = useMemo(
    () => (saldoList ?? []).filter((s) => divisionFilter === "all" || s.division === divisionFilter),
    [saldoList, divisionFilter]
  )

  const minusSaldoCount = useMemo(
    () => filteredSaldoByDiv.filter((s) => Number(s.saldo_akhir) < 0).length,
    [filteredSaldoByDiv]
  )

  const displayedSaldo = useMemo(() => {
    const q = saldoSearch.trim().toLowerCase()
    return filteredSaldoByDiv.filter((s) => {
      if (saldoJenisFilter !== "all" && s.jenis !== saldoJenisFilter) return false
      if (q && !s.nama.toLowerCase().includes(q) && !s.satuan.toLowerCase().includes(q)) return false
      if (saldoQuickFilter === "minus") return Number(s.saldo_akhir) < 0
      if (saldoQuickFilter === "empty") return Number(s.saldo_akhir) <= 0
      if (saldoQuickFilter === "low") {
        return s.minimum_stok !== null && s.minimum_stok > 0 && s.saldo_akhir <= s.minimum_stok
      }
      return true
    })
  }, [filteredSaldoByDiv, saldoSearch, saldoQuickFilter, saldoJenisFilter])

  const mutasiByDivision = useMemo(
    () =>
      (mutasi ?? []).filter(
        (m) => divisionFilter === "all" || bahanDivMap.get(m.bahan_baku_id) === divisionFilter
      ),
    [mutasi, divisionFilter, bahanDivMap]
  )

  const mutasiMenuByDivision = useMemo(
    () =>
      (mutasiMenu ?? []).filter(
        (m) => divisionFilter === "all" || divisionMap.get(m.menu_id) === divisionFilter
      ),
    [mutasiMenu, divisionFilter, divisionMap]
  )

  const filteredMutasi = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return mutasiByDivision
    return mutasiByDivision.filter((m) => m.bahan_baku_nama.toLowerCase().includes(q))
  }, [mutasiByDivision, searchQuery])

  const filteredMutasiMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return mutasiMenuByDivision
    return mutasiMenuByDivision.filter(
      (m) =>
        m.menu_nama.toLowerCase().includes(q) ||
        (m.menu_kategori && m.menu_kategori.toLowerCase().includes(q))
    )
  }, [mutasiMenuByDivision, searchQuery])

  // Hitung jumlah catatan IN / OUT (tidak lagi mencampur gram + galon menjadi "unit")
  const countIn = useMemo(() => mutasiByDivision.filter((m) => m.jenis === "IN").length, [mutasiByDivision])
  const countOut = useMemo(() => mutasiByDivision.filter((m) => m.jenis === "OUT").length, [mutasiByDivision])
  const bahanMinimum = useMemo(
    () =>
      filteredSaldoByDiv.filter(
        (s) => s.minimum_stok !== null && s.minimum_stok > 0 && s.saldo_akhir <= s.minimum_stok
      ),
    [filteredSaldoByDiv]
  )

  const anyError = errSaldo || errMutasi || errMenu

  return (
    <div className="space-y-5">
      <PageHeader
        icon={LayoutDashboard}
        title="Dashboard"
        description="Cek cepat stok, barang masuk, dan aktivitas harian"
      >
        <div className="flex items-center gap-1.5" role="group" aria-label="Filter divisi dashboard">
          {(["all", "bar", "kitchen"] as const).map((div) => (
            <Button
              key={div}
              type="button"
              size="sm"
              variant={divisionFilter === div ? "default" : "outline"}
              className="h-9 text-xs cursor-pointer"
              onClick={() => setDivisionFilter(div)}
            >
              {div === "all" ? "Semua Divisi" : div === "bar" ? "Bar" : "Kitchen"}
            </Button>
          ))}
        </div>
      </PageHeader>

      {/* Aksi Cepat Harian (1-tap dari HP maupun Laptop) */}
      <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
        <Button asChild size="sm" className="h-11 gap-1.5 bg-teal-700 hover:bg-teal-800 text-white px-2.5 sm:px-3.5">
          <Link to="/barang-masuk">
            <PackagePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="sm:hidden">Masuk</span>
            <span className="hidden sm:inline">Barang Masuk</span>
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-11 gap-1.5 bg-white px-2.5 sm:px-3.5">
          <Link to="/barang-keluar">
            <PackageMinus className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span className="sm:hidden">POS</span>
            <span className="hidden sm:inline">Closing POS</span>
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-11 gap-1.5 bg-white px-2.5 sm:px-3.5">
          <Link to="/produksi">
            <CookingPot className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span className="sm:hidden">Masak</span>
            <span className="hidden sm:inline">Input Masak</span>
          </Link>
        </Button>
      </div>

      {anyError && (
        <QueryErrorState
          title="Gagal memuat data Dashboard"
          error={anyError}
          onRetry={() => {
            refetchSaldo()
            refetchMutasi()
            refetchMenu()
          }}
        />
      )}

      {/* Peringatan Kapasitas Database 500 MB / Pengingat Backup (Khusus Admin) */}
      {showDbCapacityAlert && dbHealth && (
        <div
          className={cn(
            "rounded-lg border p-3.5 flex flex-wrap items-center justify-between gap-3",
            dbHealth.status === "CRITICAL"
              ? "bg-red-50 border-red-300 text-red-950"
              : "bg-amber-50 border-amber-300 text-amber-950"
          )}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Database
              className={cn(
                "h-5 w-5 shrink-0 mt-0.5",
                dbHealth.status === "CRITICAL" ? "text-red-600" : "text-amber-600"
              )}
              aria-hidden="true"
            />
            <div className="text-xs sm:text-sm">
              <p className="font-bold">
                {dbHealth.status === "CRITICAL"
                  ? `Database hampir penuh (${Number(dbHealth.usage_percent).toFixed(1)}% dari 500 MB)!`
                  : `Kapasitas database sudah ${Number(dbHealth.usage_percent).toFixed(1)}% dari 500 MB`}
              </p>
              <p className="text-xs opacity-90 mt-0.5">
                Terpakai {formatBytes(dbHealth.db_bytes)} / 500 MB. Segera download Backup &amp; jalankan Tutup Buku agar Supabase tidak terkunci Read-Only.
              </p>
            </div>
          </div>
          <Button asChild size="sm" variant={dbHealth.status === "CRITICAL" ? "destructive" : "default"}>
            <Link to="/backup">Buka Backup &amp; Data</Link>
          </Button>
        </div>
      )}

      {showBackupReminder && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-blue-950">
          <div className="flex items-center gap-2 min-w-0">
            <Database className="h-4 w-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span className="truncate sm:whitespace-normal">
              {daysSinceBackup === null
                ? "Belum ada catatan backup data. Simpan cadangan 1 klik agar data aman."
                : `Terakhir backup ${daysSinceBackup} hari lalu. Disarankan backup rutin minimal 1× seminggu.`}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button asChild size="sm" variant="outline" className="h-8 text-xs bg-white">
              <Link to="/backup">Backup Sekarang</Link>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-blue-700 hover:bg-blue-100 cursor-pointer"
              onClick={() => setDismissedBackupTip(true)}
              aria-label="Tutup pengingat backup"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard title="Bahan Aktif" value={filteredSaldoByDiv.length} unit="jenis" icon={Archive} />
        <StatCard title="Barang Masuk" value={countIn} unit="catatan" icon={PackagePlus} color="green" />
        <StatCard title="Barang Keluar" value={countOut} unit="catatan" icon={PackageMinus} color="red" />
        <StatCard title="Stok Menipis" value={bahanMinimum.length} unit="bahan" icon={AlertTriangle} color="amber" />
      </div>

      {/* Alert stok minimum — bisa diklik langsung ke Barang Masuk */}
      {bahanMinimum.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" aria-hidden="true" />
              STOK DI BAWAH MINIMUM ({bahanMinimum.length})
            </div>
            <Link
              to="/barang-masuk"
              className="text-xs font-semibold text-amber-900 hover:underline inline-flex items-center gap-1"
            >
              Catat Belanja / Masuk <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="flex flex-wrap gap-2">
            {bahanMinimum.map((b) => (
              <Link key={b.id} to="/barang-masuk" title="Klik untuk catat barang masuk">
                <Badge
                  variant="warning"
                  className="px-3 py-1 text-xs hover:bg-amber-200/80 transition-colors cursor-pointer"
                >
                  {b.nama}: {formatNumber(b.saldo_akhir)} {b.satuan}
                </Badge>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Alert Lonjakan Harga >= 10% dalam 14 hari terakhir (Admin) */}
      {isAdmin && recentPriceSpikes.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg p-3.5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2 text-rose-900 font-bold text-sm">
              <TrendingUp className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
              KENAIKAN HARGA TAJAM ≥10% ({recentPriceSpikes.length} barang · 14 hari terakhir)
            </div>
            <Link
              to="/barang-masuk?tab=harga"
              className="text-xs font-semibold text-rose-900 hover:underline inline-flex items-center gap-1"
            >
              Lihat Pantau Harga <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {recentPriceSpikes.slice(0, 6).map((item) => (
              <Link key={item.key} to="/barang-masuk?tab=harga">
                <Badge
                  variant="outline"
                  className="px-2.5 py-1 text-xs bg-white text-rose-900 border-rose-300 hover:bg-rose-100 transition-colors cursor-pointer"
                >
                  {item.nama} <strong className="ml-1">▲ {formatPercentDelta(item.diffPercent)}</strong>
                </Badge>
              </Link>
            ))}
            {recentPriceSpikes.length > 6 && (
              <Link to="/barang-masuk?tab=harga">
                <Badge variant="outline" className="px-2.5 py-1 text-xs bg-white text-rose-800 border-rose-200">
                  +{recentPriceSpikes.length - 6} lainnya
                </Badge>
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Main Content Layout: di HP, Cek Cepat Stok tampil PERTAMA sebelum tabel mutasi */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Right on desktop, First on mobile: Cek Cepat Saldo Aktual */}
        <div className="order-first xl:order-last space-y-4">
          <Card>
            <CardHeader className="py-3.5 border-b bg-muted/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-bold uppercase tracking-wider">Cek Cepat Stok</CardTitle>
                <Badge variant="outline">{displayedSaldo.length} bahan</Badge>
              </div>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
                <Input
                  type="search"
                  placeholder="Cari sisa stok bahan..."
                  aria-label="Cari sisa stok bahan"
                  value={saldoSearch}
                  onChange={(e) => setSaldoSearch(e.target.value)}
                  className="pl-8 h-9 text-xs bg-white"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: "all", label: "Semua" },
                    { key: "BAHAN_PRODUKSI", label: "Porsian" },
                    { key: "BAHAN_BAKU", label: "Mentah & Bumbu" },
                  ] as const
                ).map((j) => (
                  <button
                    key={j.key}
                    type="button"
                    onClick={() => setSaldoJenisFilter(j.key)}
                    className={cn(
                      "h-7 px-2.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer",
                      saldoJenisFilter === j.key
                        ? "bg-teal-700 text-white border-teal-700"
                        : "bg-white text-muted-foreground border-border hover:text-foreground"
                    )}
                  >
                    {j.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: "all", label: "Semua Status" },
                    { key: "empty", label: "Stok ≤ 0" },
                    { key: "low", label: "Menipis" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setSaldoQuickFilter(f.key)}
                    className={cn(
                      "h-7 px-2.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer",
                      saldoQuickFilter === f.key
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-white text-muted-foreground border-border hover:text-foreground"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
                {minusSaldoCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSaldoQuickFilter("minus")}
                    className={cn(
                      "h-7 px-2.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer",
                      saldoQuickFilter === "minus"
                        ? "bg-rose-700 text-white border-rose-700"
                        : "bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100"
                    )}
                  >
                    Minus ({minusSaldoCount})
                  </button>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="max-h-[420px] xl:max-h-[580px] overflow-y-auto">
                <div className="divide-y">
                  {loadingSaldo ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="p-3">
                        <Skeleton className="h-9 w-full" />
                      </div>
                    ))
                  ) : displayedSaldo.length === 0 ? (
                    <div className="p-8 text-center text-xs text-muted-foreground">
                      Tidak ada bahan yang cocok.
                    </div>
                  ) : (
                    displayedSaldo.map((s) => {
                      const isLow = s.minimum_stok !== null && s.minimum_stok > 0 && s.saldo_akhir <= s.minimum_stok
                      const isMinus = Number(s.saldo_akhir) < 0
                      const isZero = Number(s.saldo_akhir) <= 0
                      return (
                        <div key={s.id} className={cn("p-3 flex items-center justify-between gap-2 hover:bg-muted/30 transition-colors", isMinus && "bg-rose-50/50")}>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-sm font-medium truncate">{s.nama}</p>
                              {isMinus && (
                                <Badge variant="destructive" className="text-[9px] h-4 px-1 shrink-0">
                                  Minus
                                </Badge>
                              )}
                            </div>
                            <p className="text-[10px] text-muted-foreground uppercase">
                              {s.satuan} · {s.jenis === "BAHAN_PRODUKSI" ? "Porsian" : "Mentah/Bumbu"}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p
                              className={cn(
                                "text-sm font-bold tabular-nums",
                                isZero ? "text-rose-600" : isLow ? "text-amber-600" : "text-foreground"
                              )}
                            >
                              {formatNumber(s.saldo_akhir)}
                            </p>
                            {s.minimum_stok !== null && s.minimum_stok > 0 && (
                              <p className="text-[10px] text-muted-foreground">Min: {formatNumber(s.minimum_stok)}</p>
                            )}
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Left on desktop: Filter & Table */}
        <div className="xl:col-span-2 space-y-5">
          <Card>
            <CardContent className="p-4 sm:p-5 flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
                <Input
                  placeholder={viewMode === "bahan" ? "Cari pergerakan bahan..." : "Cari menu terjual..."}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 h-10"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex bg-muted p-1 rounded-md shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode("bahan")
                      setSearchQuery("")
                    }}
                    className={cn(
                      "px-3 py-1.5 text-xs font-semibold rounded transition-all cursor-pointer",
                      viewMode === "bahan" ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Mutasi Bahan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode("menu")
                      setSearchQuery("")
                    }}
                    className={cn(
                      "px-3 py-1.5 text-xs font-semibold rounded transition-all cursor-pointer",
                      viewMode === "menu" ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Mutasi Menu
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="date"
                    aria-label="Dari tanggal"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="h-10 text-xs sm:text-sm w-36"
                  />
                  <span className="text-muted-foreground">-</span>
                  <Input
                    type="date"
                    aria-label="Sampai tanggal"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="h-10 text-xs sm:text-sm w-36"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {viewMode === "bahan" ? (
            <Card className="overflow-hidden">
              <CardHeader className="py-4 border-b bg-muted/30">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-bold uppercase tracking-wider">Mutasi Bahan Baku</CardTitle>
                  <Badge variant="outline">{filteredMutasi.length} catatan</Badge>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="max-h-[500px] overflow-y-auto">
                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-white/95 backdrop-blur-sm z-10 border-b">
                        <tr className="bg-muted/50">
                          <th className="text-left px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Tgl</th>
                          <th className="text-left px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Bahan Baku</th>
                          <th className="text-right px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Jumlah</th>
                          <th className="text-right px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Saldo</th>
                          <th className="text-center px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Sumber</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {loadingMutasi ? (
                          Array.from({ length: 5 }).map((_, i) => (
                            <tr key={i}>
                              <td colSpan={5} className="p-4">
                                <Skeleton className="h-4 w-full" />
                              </td>
                            </tr>
                          ))
                        ) : filteredMutasi.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-12 text-center text-muted-foreground">
                              Tidak ada mutasi pada periode ini.
                            </td>
                          </tr>
                        ) : (
                          filteredMutasi.map((row) => (
                            <tr key={row.id} className="hover:bg-muted/30 transition-colors">
                              <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">{formatDate(row.tgl_transaksi)}</td>
                              <td className="px-4 py-3 font-semibold text-foreground">{row.bahan_baku_nama}</td>
                              <td className="px-4 py-3 text-right font-medium tabular-nums">
                                {row.jenis === "IN" ? (
                                  <span className="text-green-700">+{formatNumber(row.qty)} {row.satuan}</span>
                                ) : (
                                  <span className="text-red-600">-{formatNumber(row.qty)} {row.satuan}</span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right font-bold tabular-nums">
                                {formatNumber(row.saldo_sesudah)} {row.satuan}
                              </td>
                              <td className="px-4 py-3 text-center">
                                <SourceBadge source={row.sumber} />
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {/* Mobile cards */}
                  <div className="lg:hidden divide-y divide-border">
                    {loadingMutasi ? (
                      Array.from({ length: 5 }).map((_, i) => (
                        <div key={i} className="p-3">
                          <Skeleton className="h-12 w-full" />
                        </div>
                      ))
                    ) : filteredMutasi.length === 0 ? (
                      <div className="py-12 text-center text-muted-foreground text-sm">Tidak ada mutasi pada periode ini.</div>
                    ) : (
                      filteredMutasi.map((row) => (
                        <div key={row.id} className="p-3 flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <Badge variant={row.jenis === "IN" ? "success" : "secondary"} className="text-[10px] uppercase font-bold py-0 h-5">
                                {row.jenis === "IN" ? "Masuk" : "Keluar"}
                              </Badge>
                              <p className="text-sm font-semibold truncate">{row.bahan_baku_nama}</p>
                            </div>
                            <p className="text-xs text-muted-foreground">{formatDate(row.tgl_transaksi)}</p>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <p className={cn("text-sm font-bold", row.jenis === "IN" ? "text-green-700" : "text-red-600")}>
                              {row.jenis === "IN" ? "+" : "-"}{formatNumber(row.qty)} {row.satuan}
                            </p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <CardHeader className="py-4 border-b bg-muted/30">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-bold uppercase tracking-wider">Mutasi Penjualan Menu</CardTitle>
                  <Badge variant="outline">{filteredMutasiMenu.length} item</Badge>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="max-h-[500px] overflow-y-auto">
                  <div className="hidden lg:block overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-white/95 backdrop-blur-sm z-10 border-b">
                        <tr className="bg-muted/50">
                          <th className="text-left px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Tgl</th>
                          <th className="text-left px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Menu</th>
                          <th className="text-left px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Kategori</th>
                          <th className="text-right px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Qty Terjual</th>
                          <th className="text-right px-4 py-3 font-medium text-muted-foreground uppercase text-[10px]">Total Nilai</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {loadingMenu ? (
                          Array.from({ length: 5 }).map((_, i) => (
                            <tr key={i}>
                              <td colSpan={5} className="p-4">
                                <Skeleton className="h-4 w-full" />
                              </td>
                            </tr>
                          ))
                        ) : filteredMutasiMenu.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-12 text-center text-muted-foreground">
                              Tidak ada penjualan menu ditemukan.
                            </td>
                          </tr>
                        ) : (
                          filteredMutasiMenu.map((row, idx) => (
                            <tr key={`${row.penjualan_id}-${row.menu_id}-${idx}`} className="hover:bg-muted/30 transition-colors">
                              <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">{formatDate(row.tgl_transaksi)}</td>
                              <td className="px-4 py-3 font-semibold text-foreground">{row.menu_nama}</td>
                              <td className="px-4 py-3 text-xs text-muted-foreground">{row.kategori ?? "-"}</td>
                              <td className="px-4 py-3 text-right font-bold text-green-700 tabular-nums">
                                {formatNumber(row.qty_terjual)} porsi
                              </td>
                              <td className="px-4 py-3 text-right font-semibold tabular-nums">
                                Rp {formatNumber(row.total_nilai)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {/* Mobile cards */}
                  <div className="lg:hidden divide-y divide-border">
                    {loadingMenu ? (
                      Array.from({ length: 5 }).map((_, i) => (
                        <div key={i} className="p-3">
                          <Skeleton className="h-12 w-full" />
                        </div>
                      ))
                    ) : filteredMutasiMenu.length === 0 ? (
                      <div className="py-12 text-center text-muted-foreground text-sm">Tidak ada penjualan menu ditemukan.</div>
                    ) : (
                      filteredMutasiMenu.map((row, idx) => (
                        <div key={`${row.penjualan_id}-${row.menu_id}-${idx}`} className="p-3">
                          <div className="flex items-start justify-between gap-3 mb-1">
                            <p className="text-sm font-semibold leading-tight">{row.menu_nama}</p>
                            <Badge variant="secondary" className="text-[10px] shrink-0 uppercase font-bold py-0 h-5">
                              {divisionMap.get(row.menu_id) ?? "..."}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between mt-2">
                            <p className="text-xs text-muted-foreground">{formatDate(row.tgl_transaksi)} • {row.kategori ?? "-"}</p>
                            <p className="text-sm font-bold text-green-700 tabular-nums">{formatNumber(row.qty_terjual)} porsi</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

function StatCard({ title, value, unit, icon: Icon, color = "gray" }: any) {
  const colors: any = {
    gray: { icon: "text-muted-foreground bg-gray-100", border: "border-l-gray-400" },
    green: { icon: "text-green-600 bg-green-100", border: "border-l-green-500" },
    red: { icon: "text-red-600 bg-red-100", border: "border-l-red-500" },
    amber: { icon: "text-amber-600 bg-amber-100", border: "border-l-amber-500" },
  }
  const c = colors[color] ?? colors.gray
  return (
    <Card className={cn("border-l-4", c.border)}>
      <CardContent className="p-3.5 sm:p-5 flex items-center gap-3 sm:gap-4">
        <div className={cn("h-10 w-10 sm:h-12 sm:w-12 rounded-lg flex items-center justify-center shrink-0", c.icon)}>
          <Icon className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider truncate">{title}</p>
          <div className="flex items-baseline gap-1">
            <span className="text-xl sm:text-2xl font-black tabular-nums">
              {value !== undefined && value !== null ? formatNumber(value) : "0"}
            </span>
            <span className="text-xs text-muted-foreground">{unit}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function SourceBadge({ source }: { source: string }) {
  const map: Record<string, { label: string; variant: "default" | "secondary" | "success" | "warning" }> = {
    MANUAL_IN: { label: "Masuk", variant: "success" },
    MANUAL_OUT: { label: "Keluar", variant: "secondary" },
    POS_IMPORT: { label: "POS", variant: "default" },
    MANUAL_SALE: { label: "Kasir", variant: "warning" },
    PRODUKSI: { label: "Masak", variant: "default" },
  }
  const info = map[source] ?? { label: source, variant: "secondary" }
  return <Badge variant={info.variant} className="text-[10px] uppercase font-bold py-0 h-5">{info.label}</Badge>
}
