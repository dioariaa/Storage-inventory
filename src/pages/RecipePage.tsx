import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useMemo, useState } from "react"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { useAuthStore } from "@/stores/authStore"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { SearchableSelect } from "@/components/ui/searchable-select"
import {
  Plus,
  Trash2,
  BookOpen,
  Pencil,
  Sparkles,
  Search,
  AlertTriangle,
  CheckCircle2,
  Copy,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  TrendingUp,
} from "lucide-react"
import { cn, formatNumber, formatRupiah, getErrorMessage } from "@/lib/utils"
import {
  fetchAllBelanjaHistory,
  buildPriceTrends,
  buildLatestBahanUnitCostMap,
} from "@/lib/priceTracker"
import type { Menu, BahanBaku, Recipe } from "@/types/database"
import { TambahMenuWizardModal } from "@/components/menu/TambahMenuWizardModal"
import { PageHeader } from "@/components/common/PageHeader"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { toast } from "@/stores/toastStore"

interface RecipeWithBahan extends Omit<Recipe, "bahan_baku"> {
  bahan_baku: BahanBaku | null
}

interface DraftRow {
  key: string
  bahan_baku_id: string
  qty: string
}

type StatusFilter = "all" | "complete" | "missing" | "inactive_bahan"

const PREVIEW_LIMIT = 6
const makeRowKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

export function RecipePage() {
  const { profile } = useAuthStore()
  const queryClient = useQueryClient()
  const isAdmin = profile?.role === "admin"

  // Filters
  const [search, setSearch] = useState("")
  const [filterDivision, setFilterDivision] = useState<"all" | "bar" | "kitchen">("all")
  const [filterKategori, setFilterKategori] = useState("all")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [showInactiveMenus, setShowInactiveMenus] = useState(false)
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({})

  // Modals
  const [wizardOpen, setWizardOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [selectedMenu, setSelectedMenu] = useState<Menu | null>(null)
  const [draftRows, setDraftRows] = useState<DraftRow[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const [showCopyPicker, setShowCopyPicker] = useState(false)
  const [copySourceMenuId, setCopySourceMenuId] = useState("")
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)

  // Data queries
  const {
    data: menuList,
    isLoading: loadingMenus,
    error: menuError,
    refetch: refetchMenus,
  } = useQuery({
    queryKey: ["menu-list-all"],
    queryFn: () =>
      fetchAllRows<Menu>((from, to) =>
        supabase.from("menu").select("*").order("nama", { ascending: true }).order("id", { ascending: true }).range(from, to)
      ),
  })

  const { data: bahanList } = useQuery({
    queryKey: ["bahan-baku-aktif"],
    queryFn: () =>
      fetchAllRows<BahanBaku>((from, to) =>
        supabase
          .from("bahan_baku")
          .select("*")
          .eq("is_active", true)
          .order("nama", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to)
      ),
  })

  const {
    data: recipes,
    isLoading: loadingRecipes,
    error: recipeError,
    refetch: refetchRecipes,
  } = useQuery({
    queryKey: ["recipes-all"],
    queryFn: () =>
      fetchAllRows<RecipeWithBahan>((from, to) =>
        supabase
          .from("recipe")
          .select("*, bahan_baku(*)")
          .order("id", { ascending: true })
          .range(from, to)
      ),
    staleTime: 0,
    refetchOnMount: true,
  })

  const { data: belanjaHistoryRes } = useQuery({
    queryKey: ["belanja-harian-all-history"],
    queryFn: fetchAllBelanjaHistory,
    staleTime: 60_000,
    retry: false,
  })

  const isLoading = loadingMenus || loadingRecipes
  const loadError = menuError || recipeError

  // Lookup maps
  const activeBahanMap = useMemo(
    () => new Map((bahanList ?? []).map((b) => [b.id, b])),
    [bahanList]
  )

  const bahanCostMap = useMemo(() => {
    if (!belanjaHistoryRes?.rows?.length) return new Map()
    const trends = buildPriceTrends(belanjaHistoryRes.rows, activeBahanMap)
    return buildLatestBahanUnitCostMap(trends)
  }, [belanjaHistoryRes, activeBahanMap])

  const recipesByMenuId = useMemo(() => {
    const map = new Map<string, RecipeWithBahan[]>()
    for (const r of recipes ?? []) {
      const list = map.get(r.menu_id) ?? []
      list.push(r)
      map.set(r.menu_id, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.bahan_baku?.nama ?? "").localeCompare(b.bahan_baku?.nama ?? ""))
    }
    return map
  }, [recipes])

  // Lookup bahan termasuk yang nonaktif (jika masih terpasang di resep)
  const anyBahanMap = useMemo(() => {
    const map = new Map<string, BahanBaku>(activeBahanMap)
    for (const r of recipes ?? []) {
      if (r.bahan_baku && !map.has(r.bahan_baku.id)) {
        map.set(r.bahan_baku.id, r.bahan_baku)
      }
    }
    return map
  }, [activeBahanMap, recipes])

  // Menu yang ditampilkan sesuai toggle aktif/nonaktif + divisi
  const inactiveMenuCount = useMemo(
    () => (menuList ?? []).filter((m) => !m.is_active).length,
    [menuList]
  )

  const baseMenus = useMemo(() => {
    return (menuList ?? [])
      .filter((m) => (showInactiveMenus ? true : m.is_active))
      .filter((m) => filterDivision === "all" || m.division === filterDivision)
      .sort((a, b) => a.nama.localeCompare(b.nama))
  }, [menuList, showInactiveMenus, filterDivision])

  // Kategori dinamis mengikuti divisi yang dipilih
  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const m of baseMenus) {
      if (m.kategori) set.add(m.kategori)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [baseMenus])

  // Ringkasan status untuk chips (mengikuti divisi & kategori)
  const scopedMenus = useMemo(() => {
    return baseMenus.filter((m) => filterKategori === "all" || m.kategori === filterKategori)
  }, [baseMenus, filterKategori])

  const statusCounts = useMemo(() => {
    let complete = 0
    let missing = 0
    let inactiveBahan = 0
    for (const m of scopedMenus) {
      const items = recipesByMenuId.get(m.id) ?? []
      if (items.length === 0) {
        missing++
      } else {
        complete++
        if (items.some((r) => r.bahan_baku?.is_active === false)) {
          inactiveBahan++
        }
      }
    }
    return {
      all: scopedMenus.length,
      complete,
      missing,
      inactiveBahan,
    }
  }, [scopedMenus, recipesByMenuId])

  // Final filtered menu list (cari berdasarkan nama menu ATAU nama bahan baku)
  const qLower = search.trim().toLowerCase()
  const filteredMenus = useMemo(() => {
    return scopedMenus.filter((m) => {
      const items = recipesByMenuId.get(m.id) ?? []
      const hasInactive = items.some((r) => r.bahan_baku?.is_active === false)

      if (statusFilter === "complete" && items.length === 0) return false
      if (statusFilter === "missing" && items.length > 0) return false
      if (statusFilter === "inactive_bahan" && !hasInactive) return false

      if (!qLower) return true
      if (m.nama.toLowerCase().includes(qLower)) return true
      if ((m.kategori ?? "").toLowerCase().includes(qLower)) return true
      return items.some((r) => (r.bahan_baku?.nama ?? "").toLowerCase().includes(qLower))
    })
  }, [scopedMenus, recipesByMenuId, statusFilter, qLower])

  // Pilihan menu sumber untuk fitur "Salin dari Menu Lain"
  const copySourceOptions = useMemo(() => {
    return (menuList ?? [])
      .filter((m) => m.id !== selectedMenu?.id && (recipesByMenuId.get(m.id)?.length ?? 0) > 0)
      .sort((a, b) => a.nama.localeCompare(b.nama))
      .map((m) => {
        const count = recipesByMenuId.get(m.id)?.length ?? 0
        return {
          id: m.id,
          label: m.nama,
          hint: `${m.division === "bar" ? "Bar" : "Kitchen"} · ${count} bahan`,
        }
      })
  }, [menuList, selectedMenu, recipesByMenuId])

  // Modal helpers
  const openEditMenu = (menu: Menu) => {
    setSelectedMenu(menu)
    setFormError(null)
    setShowCopyPicker(false)
    setCopySourceMenuId("")
    const existing = recipesByMenuId.get(menu.id) ?? []
    setDraftRows(
      existing.length > 0
        ? existing.map((r) => ({
            key: r.id,
            bahan_baku_id: r.bahan_baku_id,
            qty: String(r.qty),
          }))
        : [{ key: makeRowKey(), bahan_baku_id: "", qty: "" }]
    )
    setEditOpen(true)
  }

  const updateRow = (key: string, patch: Partial<Omit<DraftRow, "key">>) => {
    setFormError(null)
    setDraftRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  const addRow = () => {
    setFormError(null)
    setDraftRows((prev) => [...prev, { key: makeRowKey(), bahan_baku_id: "", qty: "" }])
  }

  const removeRow = (key: string) => {
    setFormError(null)
    setDraftRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.key !== key)))
  }

  const applyCopyFromMenu = (sourceMenuId: string) => {
    setCopySourceMenuId(sourceMenuId)
    const srcItems = recipesByMenuId.get(sourceMenuId) ?? []
    if (srcItems.length === 0) return
    // Salin hanya bahan yang masih aktif agar bersih
    const activeOnly = srcItems.filter((r) => r.bahan_baku?.is_active !== false)
    const chosen = activeOnly.length > 0 ? activeOnly : srcItems
    setDraftRows(
      chosen.map((r) => ({
        key: makeRowKey(),
        bahan_baku_id: r.bahan_baku_id,
        qty: String(r.qty),
      }))
    )
    setShowCopyPicker(false)
    setFormError(null)
    const srcName = menuList?.find((m) => m.id === sourceMenuId)?.nama ?? "menu lain"
    toast.info(`Menyalin ${chosen.length} bahan dari "${srcName}". Silakan sesuaikan lalu simpan.`)
  }

  // Simpan resep
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!selectedMenu) throw new Error("Menu tidak ditemukan")
      if (draftRows.length === 0) throw new Error("Minimal 1 bahan baku harus diisi.")

      const cleaned: { bahan_baku_id: string; qty: number }[] = []
      const seen = new Set<string>()

      for (let i = 0; i < draftRows.length; i++) {
        const row = draftRows[i]
        if (!row.bahan_baku_id) {
          throw new Error(`Baris ke-${i + 1}: pilih bahan baku terlebih dahulu.`)
        }
        const qtyNum = Number(row.qty)
        if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
          const nama = anyBahanMap.get(row.bahan_baku_id)?.nama ?? `baris ke-${i + 1}`
          throw new Error(`Jumlah (qty) untuk "${nama}" harus lebih dari 0.`)
        }
        if (seen.has(row.bahan_baku_id)) {
          const nama = anyBahanMap.get(row.bahan_baku_id)?.nama ?? "bahan yang sama"
          throw new Error(`Bahan "${nama}" dipilih lebih dari 1 kali. Gabungkan jumlahnya pada satu baris.`)
        }
        seen.add(row.bahan_baku_id)
        cleaned.push({ bahan_baku_id: row.bahan_baku_id, qty: qtyNum })
      }

      // Coba RPC atomik 024 dulu agar delete + insert resep dalam 1 transaksi DB
      const rpcRes = await (supabase as any).rpc("simpan_recipe_menu", {
        p_menu_id: selectedMenu.id,
        p_items: cleaned,
      })
      if (!rpcRes.error) return

      const rpcMsg = String(rpcRes.error.message ?? "")
      const missingRpc =
        rpcRes.error.code === "PGRST202" ||
        rpcRes.error.code === "42883" ||
        rpcMsg.includes("simpan_recipe_menu")
      if (!missingRpc) throw rpcRes.error

      const { error: delErr } = await supabase.from("recipe").delete().eq("menu_id", selectedMenu.id)
      if (delErr) throw delErr

      const toInsert = cleaned.map((item) => ({
        menu_id: selectedMenu.id,
        bahan_baku_id: item.bahan_baku_id,
        qty: item.qty,
        created_by: profile?.id,
      }))
      const { error: insErr } = await supabase.from("recipe").insert(toInsert as any)
      if (insErr) throw insErr
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recipes-all"] })
      queryClient.invalidateQueries({ queryKey: ["recipes-usage-by-bahan"] })
      queryClient.invalidateQueries({ queryKey: ["all-recipes"] })
      queryClient.invalidateQueries({ queryKey: ["recipe-count-per-menu"] })
      toast.success(`Resep "${selectedMenu?.nama}" berhasil disimpan.`)
      setEditOpen(false)
    },
    onError: (err) => {
      setFormError(getErrorMessage(err))
    },
  })

  // Hapus seluruh resep menu
  const clearRecipeMutation = useMutation({
    mutationFn: async () => {
      if (!selectedMenu) return
      const { error } = await supabase.from("recipe").delete().eq("menu_id", selectedMenu.id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["recipes-all"] })
      queryClient.invalidateQueries({ queryKey: ["recipes-usage-by-bahan"] })
      queryClient.invalidateQueries({ queryKey: ["all-recipes"] })
      queryClient.invalidateQueries({ queryKey: ["recipe-count-per-menu"] })
      toast.success(`Resep "${selectedMenu?.nama}" dikosongkan.`)
      setClearConfirmOpen(false)
      setEditOpen(false)
    },
    onError: (err) => {
      toast.error(`Gagal menghapus resep: ${getErrorMessage(err)}`)
    },
  })

  const existingRecipeCountForSelected = selectedMenu
    ? (recipesByMenuId.get(selectedMenu.id)?.length ?? 0)
    : 0

  const selectedDraftBahanIds = useMemo(
    () => new Set(draftRows.map((r) => r.bahan_baku_id).filter(Boolean)),
    [draftRows]
  )

  const hasAnyActiveFilter =
    search.trim() !== "" || filterDivision !== "all" || filterKategori !== "all" || statusFilter !== "all"

  const resetFilters = () => {
    setSearch("")
    setFilterDivision("all")
    setFilterKategori("all")
    setStatusFilter("all")
  }

  return (
    <div className="space-y-5">
      <PageHeader
        icon={BookOpen}
        title="Recipe"
        description="Atur komposisi bahan baku per porsi menu (otomatis terpotong saat closing POS)"
      >
        {isAdmin && (
          <Button onClick={() => setWizardOpen(true)} className="h-9 gap-1.5 cursor-pointer">
            <Sparkles className="h-4 w-4 text-amber-300" aria-hidden="true" />
            Tambah Menu &amp; Resep
          </Button>
        )}
      </PageHeader>

      {loadError && (
        <QueryErrorState
          title="Gagal memuat data Recipe"
          error={loadError}
          onRetry={() => {
            refetchMenus()
            refetchRecipes()
          }}
        />
      )}

      {/* Status Chips — langsung kelihatan PR menu yang belum punya resep atau ada bahan nonaktif */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter status resep">
        <button
          type="button"
          onClick={() => setStatusFilter("all")}
          className={cn(
            "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer",
            statusFilter === "all"
              ? "bg-primary text-primary-foreground border-primary"
              : "bg-white text-foreground border-border hover:bg-accent"
          )}
        >
          Semua Menu
          <span className="opacity-80">({statusCounts.all})</span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("complete")}
          className={cn(
            "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer",
            statusFilter === "complete"
              ? "bg-emerald-700 text-white border-emerald-700"
              : "bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100"
          )}
        >
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Sudah Ada Resep ({statusCounts.complete})
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter("missing")}
          className={cn(
            "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer",
            statusFilter === "missing"
              ? "bg-amber-600 text-white border-amber-600"
              : statusCounts.missing > 0
                ? "bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100"
                : "bg-white text-muted-foreground border-border hover:bg-accent"
          )}
        >
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          Belum Ada Resep ({statusCounts.missing})
        </button>

        {statusCounts.inactiveBahan > 0 && (
          <button
            type="button"
            onClick={() => setStatusFilter("inactive_bahan")}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer",
              statusFilter === "inactive_bahan"
                ? "bg-rose-700 text-white border-rose-700"
                : "bg-rose-50 text-rose-900 border-rose-300 hover:bg-rose-100"
            )}
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Ada Bahan Nonaktif ({statusCounts.inactiveBahan})
          </button>
        )}
      </div>

      {/* Filter Bar — Ringkas: Cari Menu/Bahan + Pill Divisi + Kategori */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search
            className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="search"
            placeholder="Cari nama menu atau nama bahan baku (misal: espresso, susu)..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-11 bg-white"
            aria-label="Cari menu atau bahan baku"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Divisi Pills */}
          <div
            className="inline-flex rounded-lg border bg-white p-1 h-11 items-center"
            role="group"
            aria-label="Filter divisi"
          >
            {(["all", "bar", "kitchen"] as const).map((div) => (
              <button
                key={div}
                type="button"
                onClick={() => {
                  setFilterDivision(div)
                  setFilterKategori("all")
                }}
                className={cn(
                  "px-3 h-9 rounded-md text-xs font-semibold transition-colors cursor-pointer",
                  filterDivision === div
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {div === "all" ? "Semua" : div === "bar" ? "Bar" : "Kitchen"}
              </button>
            ))}
          </div>

          <div className="w-44">
            <Select value={filterKategori} onValueChange={setFilterKategori}>
              <SelectTrigger className="h-11 bg-white">
                <SelectValue placeholder="Semua Kategori" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Kategori</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Sub-bar: jumlah hasil + toggle menu nonaktif + reset filter */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span>
            Menampilkan <strong className="text-foreground">{filteredMenus.length}</strong> dari{" "}
            <strong className="text-foreground">{scopedMenus.length}</strong> menu
            {qLower && (
              <>
                {" "}
                untuk <span className="font-medium text-foreground">"{search.trim()}"</span>
              </>
            )}
          </span>
          {hasAnyActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-primary font-semibold hover:underline cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" /> Reset filter
            </button>
          )}
        </div>

        {inactiveMenuCount > 0 && (
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showInactiveMenus}
              onChange={(e) => setShowInactiveMenus(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-gray-300"
            />
            Tampilkan menu nonaktif ({inactiveMenuCount})
          </label>
        )}
      </div>

      {/* Daftar Kartu Resep — Grid 1/2/3 Kolom, Urut A-Z */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4 space-y-3">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-24 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filteredMenus.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-3">
            <BookOpen className="h-10 w-10 text-muted-foreground/40 mx-auto" />
            <div>
              <p className="font-semibold text-sm text-foreground">Tidak ada menu yang cocok</p>
              <p className="text-xs text-muted-foreground mt-1">
                Coba ubah kata kunci pencarian atau reset filter yang sedang aktif.
              </p>
            </div>
            {hasAnyActiveFilter && (
              <Button variant="outline" size="sm" onClick={resetFilters} className="cursor-pointer">
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Tampilkan Semua Menu
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredMenus.map((menu) => {
            const items = recipesByMenuId.get(menu.id) ?? []
            const isMissing = items.length === 0
            const hasInactiveBahan = items.some((r) => r.bahan_baku?.is_active === false)
            const isExpanded = Boolean(expandedCards[menu.id])
            const visibleItems = isExpanded ? items : items.slice(0, PREVIEW_LIMIT)
            const hiddenCount = items.length - visibleItems.length

            return (
              <Card
                key={menu.id}
                className={cn(
                  "flex flex-col justify-between transition-shadow hover:shadow-md",
                  isMissing && "border-dashed border-amber-300 bg-amber-50/30",
                  !isMissing && hasInactiveBahan && "border-rose-200"
                )}
              >
                <div className="p-4 space-y-3">
                  {/* Card Header */}
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-bold text-sm leading-snug text-foreground">{menu.nama}</h3>
                      <Badge
                        variant="outline"
                        className={cn(
                          "shrink-0 text-[10px] font-semibold px-2 py-0.5",
                          menu.division === "bar"
                            ? "bg-sky-50 text-sky-800 border-sky-200"
                            : "bg-orange-50 text-orange-800 border-orange-200"
                        )}
                      >
                        {menu.division === "bar" ? "Bar" : "Kitchen"}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {menu.kategori && (
                        <Badge variant="secondary" className="text-[11px] font-normal px-2 py-0">
                          {menu.kategori}
                        </Badge>
                      )}
                      {!menu.is_active && (
                        <Badge variant="outline" className="text-[11px] text-muted-foreground">
                          Menu Nonaktif
                        </Badge>
                      )}
                      {isMissing ? (
                        <Badge
                          variant="outline"
                          className="text-[11px] bg-amber-100 text-amber-900 border-amber-300"
                        >
                          Belum ada resep
                        </Badge>
                      ) : (
                        <span className="text-[11px] text-muted-foreground font-medium">
                          {items.length} bahan
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Ingredient List */}
                  {isMissing ? (
                    <div className="rounded-md bg-white/80 border border-amber-200/80 px-3 py-4 text-center text-xs text-amber-900">
                      Menu ini belum punya komposisi bahan. Stok tidak akan terpotong saat closing POS.
                    </div>
                  ) : (
                    <div className="divide-y divide-border/60 border-t border-b">
                      {visibleItems.map((r) => {
                        const inactive = r.bahan_baku?.is_active === false
                        const bahanName = r.bahan_baku?.nama ?? "-"
                        const isSearchMatch = Boolean(qLower) && bahanName.toLowerCase().includes(qLower)

                        return (
                          <div
                            key={r.id}
                            className={cn(
                              "flex items-center justify-between gap-2 py-1.5 text-xs",
                              isSearchMatch && "bg-teal-50/80 -mx-1.5 px-1.5 rounded"
                            )}
                          >
                            <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                              <span
                                className={cn(
                                  "truncate",
                                  inactive ? "line-through text-muted-foreground" : "text-foreground"
                                )}
                                title={bahanName}
                              >
                                {bahanName}
                              </span>
                              {inactive && (
                                <Badge variant="destructive" className="text-[10px] h-4 px-1.5 shrink-0">
                                  Nonaktif · dilewati di POS
                                </Badge>
                              )}
                            </div>
                            <span className="shrink-0 tabular-nums font-semibold text-foreground">
                              {formatNumber(r.qty)}{" "}
                              <span className="font-normal text-muted-foreground">
                                {r.bahan_baku?.satuan ?? ""}
                              </span>
                            </span>
                          </div>
                        )
                      })}

                      {items.length > PREVIEW_LIMIT && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCards((prev) => ({ ...prev, [menu.id]: !prev[menu.id] }))
                          }
                          className="w-full py-1.5 text-[11px] font-semibold text-primary hover:underline flex items-center justify-center gap-1 cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="h-3.5 w-3.5" /> Ringkas daftar bahan
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3.5 w-3.5" /> Lihat {hiddenCount} bahan lainnya ({items.length} total)
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Estimasi Modal / HPP Bahan dari Riwayat Belanja */}
                  {!isMissing && (() => {
                    const activeItems = items.filter((r) => r.bahan_baku?.is_active !== false)
                    let totalCost = 0
                    let pricedCount = 0
                    let hasSpikingIngredient = false
                    for (const r of activeItems) {
                      const info = bahanCostMap.get(r.bahan_baku_id)
                      if (info && info.costPerStockUnit > 0) {
                        totalCost += Number(r.qty) * info.costPerStockUnit
                        pricedCount++
                        if (info.diffPercent !== null && info.diffPercent >= 10) {
                          hasSpikingIngredient = true
                        }
                      }
                    }
                    if (pricedCount === 0) return null
                    return (
                      <div className="rounded-md bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-muted-foreground">Est. HPP Bahan:</span>
                          {hasSpikingIngredient && (
                            <Badge
                              variant="outline"
                              className="text-[9px] h-4 px-1 bg-rose-50 text-rose-800 border-rose-200 gap-0.5 shrink-0"
                            >
                              <TrendingUp className="h-2.5 w-2.5" /> Naik
                            </Badge>
                          )}
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <span className="font-bold text-foreground">{formatRupiah(Math.round(totalCost))}</span>
                          {pricedCount < activeItems.length && (
                            <span className="text-[10px] text-muted-foreground ml-1">
                              ({pricedCount}/{activeItems.length} bahan)
                            </span>
                          )}
                        </div>
                      </div>
                    )
                  })()}
                </div>

                {/* Card Footer CTA */}
                {isAdmin && (
                  <div className="px-4 pb-3.5 pt-0">
                    <Button
                      size="sm"
                      variant={isMissing ? "default" : "outline"}
                      onClick={() => openEditMenu(menu)}
                      className="w-full h-9 cursor-pointer"
                    >
                      {isMissing ? (
                        <>
                          <Plus className="h-4 w-4 mr-1.5" /> Atur Resep
                        </>
                      ) : (
                        <>
                          <Pencil className="h-3.5 w-3.5 mr-1.5" /> Edit Resep
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {/* Modal Edit / Set Resep — Lebar, Scrollable, Mobile-Friendly, Ada Salin Resep */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-2xl w-[calc(100vw-1.5rem)] max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden">
          <DialogHeader className="px-5 pt-5 pb-3.5 border-b bg-white shrink-0 text-left">
            <div className="flex flex-wrap items-center gap-2 pr-8">
              <DialogTitle className="text-base sm:text-lg leading-snug">
                {selectedMenu?.nama ?? "Atur Resep"}
              </DialogTitle>
              {selectedMenu && (
                <>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[11px]",
                      selectedMenu.division === "bar"
                        ? "bg-sky-50 text-sky-800 border-sky-200"
                        : "bg-orange-50 text-orange-800 border-orange-200"
                    )}
                  >
                    {selectedMenu.division === "bar" ? "Bar" : "Kitchen"}
                  </Badge>
                  {selectedMenu.kategori && (
                    <Badge variant="secondary" className="text-[11px]">
                      {selectedMenu.kategori}
                    </Badge>
                  )}
                </>
              )}
            </div>
            <DialogDescription className="text-xs">
              Isi takaran bahan baku untuk <strong>1 porsi</strong> menu ini.
            </DialogDescription>
          </DialogHeader>

          {/* Body Scrollable */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {formError && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive text-xs sm:text-sm p-3">
                {formError}
              </div>
            )}

            {/* Tool Cepat: Salin Resep dari Menu Lain */}
            {copySourceOptions.length > 0 && (
              <div className="rounded-lg border bg-slate-50/80 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Resep mirip dengan menu lain?
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs bg-white cursor-pointer"
                    onClick={() => setShowCopyPicker((v) => !v)}
                  >
                    <Copy className="h-3.5 w-3.5 mr-1.5" />
                    {showCopyPicker ? "Tutup" : "Salin dari Menu Lain"}
                  </Button>
                </div>
                {showCopyPicker && (
                  <SearchableSelect
                    value={copySourceMenuId}
                    onChange={applyCopyFromMenu}
                    options={copySourceOptions}
                    placeholder="Pilih menu yang resepnya ingin disalin..."
                    emptyText="Menu tidak ditemukan"
                  />
                )}
              </div>
            )}

            {/* Daftar Baris Bahan */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Komposisi Bahan ({draftRows.length} item)
                </Label>
                <span className="hidden sm:inline text-[11px] text-muted-foreground">
                  Takaran per 1 porsi
                </span>
              </div>

              <div className="space-y-2">
                {draftRows.map((row, idx) => {
                  const chosenBahan = row.bahan_baku_id ? anyBahanMap.get(row.bahan_baku_id) : undefined
                  const isInactiveBahan = chosenBahan?.is_active === false

                  // Opsi dropdown: semua bahan aktif + bahan nonaktif yang sedang terpasang di baris ini
                  const options = (bahanList ?? [])
                    .filter((b) => b.id === row.bahan_baku_id || !selectedDraftBahanIds.has(b.id))
                    .map((b) => ({
                      id: b.id,
                      label: b.nama,
                      hint: `${b.satuan} · ${b.division === "bar" ? "Bar" : "Kitchen"}`,
                    }))

                  if (chosenBahan && isInactiveBahan) {
                    options.unshift({
                      id: chosenBahan.id,
                      label: `${chosenBahan.nama} (Nonaktif)`,
                      hint: chosenBahan.satuan,
                    })
                  }

                  return (
                    <div
                      key={row.key}
                      className={cn(
                        "rounded-lg border p-2.5 sm:p-2 bg-white space-y-2 sm:space-y-0 sm:flex sm:items-center sm:gap-2",
                        isInactiveBahan && "border-rose-300 bg-rose-50/40"
                      )}
                    >
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span className="text-[11px] font-mono text-muted-foreground w-5 text-center shrink-0">
                          {idx + 1}.
                        </span>
                        <div className="flex-1 min-w-0">
                          <SearchableSelect
                            value={row.bahan_baku_id}
                            onChange={(v) => updateRow(row.key, { bahan_baku_id: v })}
                            options={options}
                            placeholder="Cari & pilih bahan baku..."
                            emptyText="Bahan tidak ditemukan"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pl-7 sm:pl-0 shrink-0">
                        <div className="flex items-center gap-1.5 flex-1 sm:flex-none">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            placeholder="Qty"
                            value={row.qty}
                            onChange={(e) => updateRow(row.key, { qty: e.target.value })}
                            className="h-10 sm:w-24 text-right tabular-nums"
                            aria-label={`Jumlah bahan baris ${idx + 1}`}
                          />
                          <span className="text-xs font-medium text-muted-foreground w-12 truncate shrink-0">
                            {chosenBahan?.satuan || "-"}
                          </span>
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-10 w-10 text-destructive hover:bg-destructive/10 shrink-0 cursor-pointer"
                          onClick={() => removeRow(row.key)}
                          disabled={draftRows.length <= 1}
                          aria-label={`Hapus baris ${idx + 1}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addRow}
                className="w-full sm:w-auto h-10 border-dashed cursor-pointer"
              >
                <Plus className="h-4 w-4 mr-1.5" /> Tambah Bahan Baku
              </Button>
            </div>
          </div>

          {/* Sticky Footer */}
          <div className="px-5 py-3.5 border-t bg-slate-50/80 shrink-0 flex flex-wrap items-center justify-between gap-2">
            <div>
              {existingRecipeCountForSelected > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive hover:bg-destructive/10 h-9 text-xs cursor-pointer"
                  onClick={() => setClearConfirmOpen(true)}
                  disabled={saveMutation.isPending || clearRecipeMutation.isPending}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5" /> Kosongkan Resep
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditOpen(false)}
                disabled={saveMutation.isPending}
                className="cursor-pointer"
              >
                Batal
              </Button>
              <Button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending}
                className="cursor-pointer"
              >
                {saveMutation.isPending ? "Menyimpan..." : "Simpan Resep"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title={`Kosongkan Resep "${selectedMenu?.nama ?? ""}"?`}
        description="Seluruh komposisi bahan pada menu ini akan dihapus. Menu tetap ada di Master Menu, tetapi stok tidak akan terpotong saat closing POS sebelum resep diatur lagi."
        confirmLabel="Ya, Kosongkan Resep"
        variant="destructive"
        loading={clearRecipeMutation.isPending}
        onConfirm={() => clearRecipeMutation.mutate()}
      />

      {/* Modal Wizard Menu & Resep */}
      <TambahMenuWizardModal open={wizardOpen} onOpenChange={setWizardOpen} />
    </div>
  )
}
