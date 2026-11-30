import { useState, useRef, useMemo } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { supabase } from "@/lib/supabase"
import { useAuthStore } from "@/stores/authStore"
import { today, formatDate, formatNumber, formatRupiah, getErrorMessage, cn } from "@/lib/utils"
import {
  fetchAllBelanjaHistory,
  buildPriceTrends,
  buildTrendLookup,
  compareDraftRowPrice,
  formatPercentDelta,
} from "@/lib/priceTracker"
import {
  readPoUploadFile,
  matchPoItemToBahan,
  convertPoQty,
  poDivisionToCode,
  isInventoryPoCategory,
  PO_CATEGORY_LABEL,
  type PoCategoryCode,
} from "@/lib/importBarangMasuk"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { toast } from "@/stores/toastStore"
import {
  Upload,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Save,
  RotateCcw,
  Utensils,
  PackageCheck,
  Briefcase,
} from "lucide-react"
import type { BahanBaku } from "@/types/database"
import type { BelanjaHarianRow } from "@/lib/exportBelanjaExcel"

export const LOCAL_BELANJA_FALLBACK_KEY = "berlaris_belanja_harian_fallback_v1"

type PaymentStatus = "BELUM BAYAR" | "TEMPO" | "OK"
type SheetFilter = "ALL" | PoCategoryCode

interface SheetRow {
  rowKey: string
  selected: boolean
  namaBarang: string
  vendor: string
  hargaSatuan: string
  poTo: PoCategoryCode
  qtyOrder: string
  satuanOrder: string
  statusBayar: PaymentStatus
  bahanBakuId: string
  qtyMasuk: string
  note: string
  needsReview: boolean
}

const genRowKey = () => `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

const makeBlankRow = (poTo: PoCategoryCode = "BAR"): SheetRow => ({
  rowKey: genRowKey(),
  selected: true,
  namaBarang: "",
  vendor: "",
  hargaSatuan: "",
  poTo,
  qtyOrder: "",
  satuanOrder: poTo === "BAR" || poTo === "KITCHEN" ? "GR" : "PCS",
  statusBayar: "BELUM BAYAR",
  bahanBakuId: "",
  qtyMasuk: "",
  note: isInventoryPoCategory(poTo) ? "" : "Laporan saja (tidak dihitung stok)",
  needsReview: false,
})

function normalizePaymentStatus(raw: string): PaymentStatus {
  const up = raw.trim().toUpperCase()
  if (up === "OK" || up === "LUNAS" || up === "PAID") return "OK"
  if (up.includes("TEMPO")) return "TEMPO"
  return "BELUM BAYAR"
}

function poCodeToDivision(poTo: PoCategoryCode): "bar" | "kitchen" | "staff_meal" | "operasional" {
  if (poTo === "BAR") return "bar"
  if (poTo === "KITCHEN") return "kitchen"
  if (poTo === "STAFF_MEAL") return "staff_meal"
  return "operasional"
}

function suggestStockUnit(satuanOrder: string): string {
  const up = satuanOrder.trim().toUpperCase()
  if (["KG", "KILO", "GR", "GRAM", "G", "ONS"].includes(up)) return "GR"
  if (["L", "LTR", "LITER", "ML", "MILILITER", "BOTOL", "BTL", "GALON"].includes(up)) return "ML"
  if (up === "EKOR") return "EKOR"
  if (up === "PACK" || up === "PAK") return "PACK"
  return "PCS"
}

interface BarangMasukExcelGridProps {
  onSavedToRekap?: () => void
}

export function BarangMasukExcelGrid({ onSavedToRekap }: BarangMasukExcelGridProps) {
  const { profile } = useAuthStore()
  const isAdmin = profile?.role === "admin"
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const errorBannerRef = useRef<HTMLDivElement>(null)

  const [tanggal, setTanggal] = useState(today())
  const [catatan, setCatatan] = useState("")
  const [fileName, setFileName] = useState("")
  const [sheetFilter, setSheetFilter] = useState<SheetFilter>("ALL")
  const [rows, setRows] = useState<SheetRow[]>(() => [makeBlankRow("BAR")])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [fallbackNotice, setFallbackNotice] = useState(false)
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false)

  // Quick-create Bahan Baku baru langsung dari baris Barang Masuk (Admin)
  const [newBahanRowKey, setNewBahanRowKey] = useState<string | null>(null)
  const [newBahanNama, setNewBahanNama] = useState("")
  const [newBahanSatuan, setNewBahanSatuan] = useState("PCS")
  const [newBahanDiv, setNewBahanDiv] = useState<"bar" | "kitchen">("bar")
  const [newBahanJenis, setNewBahanJenis] = useState<"BAHAN_BAKU" | "BAHAN_PRODUKSI">("BAHAN_BAKU")
  const [newBahanMinStok, setNewBahanMinStok] = useState("")
  const [newBahanErr, setNewBahanErr] = useState<string | null>(null)

  const { data: bahanList } = useQuery({
    queryKey: ["bahan-baku-aktif"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("bahan_baku")
        .select("*")
        .eq("is_active", true)
        .order("nama")
      if (error) throw error
      return data as BahanBaku[]
    },
  })

  const bahanMap = useMemo(() => {
    const m = new Map<string, BahanBaku>()
    for (const b of bahanList ?? []) m.set(b.id, b)
    return m
  }, [bahanList])

  const { data: belanjaHistoryRes } = useQuery({
    queryKey: ["belanja-harian-all-history"],
    queryFn: fetchAllBelanjaHistory,
    staleTime: 60_000,
  })

  const priceTrendLookup = useMemo(() => {
    const trends = buildPriceTrends(belanjaHistoryRes?.rows ?? [], bahanMap)
    return buildTrendLookup(trends)
  }, [belanjaHistoryRes, bahanMap])

  const rowPriceMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof compareDraftRowPrice>>()
    for (const r of rows) {
      map.set(r.rowKey, compareDraftRowPrice(r, priceTrendLookup))
    }
    return map
  }, [rows, priceTrendLookup])

  const priceAlertCounts = useMemo(() => {
    let up = 0
    let down = 0
    for (const r of rows) {
      if (!r.selected) continue
      const cmp = rowPriceMap.get(r.rowKey)
      if (!cmp) continue
      if (cmp.direction === "up") up++
      else if (cmp.direction === "down") down++
    }
    return { up, down }
  }, [rows, rowPriceMap])

  const barBahanOptions = useMemo(
    () =>
      (bahanList ?? [])
        .filter((b) => b.division === "bar")
        .map((b) => ({ id: b.id, label: b.nama, hint: b.satuan })),
    [bahanList]
  )

  const kitchenBahanOptions = useMemo(
    () =>
      (bahanList ?? [])
        .filter((b) => b.division === "kitchen")
        .map((b) => ({ id: b.id, label: b.nama, hint: b.satuan })),
    [bahanList]
  )

  const vendorSuggestions = useMemo(() => {
    const set = new Set<string>(["SAYURANZ", "CV JAYA UTAMA", "LOTTE GROSIR"])
    for (const r of rows) {
      if (r.vendor.trim()) set.add(r.vendor.trim().toUpperCase())
    }
    return [...set]
  }, [rows])

  const updateRow = (rowKey: string, patch: Partial<SheetRow>) => {
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r)))
  }

  const openQuickCreateBahan = (row: SheetRow) => {
    setNewBahanRowKey(row.rowKey)
    setNewBahanNama(row.namaBarang.trim().toUpperCase())
    setNewBahanSatuan(suggestStockUnit(row.satuanOrder))
    setNewBahanDiv(row.poTo === "KITCHEN" ? "kitchen" : "bar")
    setNewBahanJenis("BAHAN_BAKU")
    setNewBahanMinStok("")
    setNewBahanErr(null)
  }

  const createBahanMutation = useMutation({
    mutationFn: async () => {
      const nama = newBahanNama.trim()
      const satuan = newBahanSatuan.trim().toUpperCase()
      if (!nama) throw new Error("Nama bahan wajib diisi.")
      if (!satuan) throw new Error("Satuan stok wajib diisi (mis. GR, ML, PCS).")

      const minStok = newBahanMinStok.trim() === "" ? null : Number(newBahanMinStok)
      if (minStok !== null && (!Number.isFinite(minStok) || minStok < 0)) {
        throw new Error("Minimum stok harus 0 atau lebih.")
      }

      // Cek apakah nama bahan sudah ada (case-insensitive)
      const { data: existing, error: cekErr } = await supabase
        .from("bahan_baku")
        .select("*")
        .ilike("nama", nama)
        .maybeSingle()
      if (cekErr) throw cekErr
      if (existing) {
        const ex = existing as BahanBaku
        if (!ex.is_active) {
          throw new Error(
            `Bahan "${ex.nama}" sudah ada di Master dengan status Nonaktif. Aktifkan kembali di Master Bahan Baku atau gunakan nama berbeda.`
          )
        }
        return { created: ex, alreadyExisted: true }
      }

      const { data: inserted, error: insErr } = await supabase
        .from("bahan_baku")
        .insert({
          nama,
          satuan,
          stok_awal: 0,
          minimum_stok: minStok,
          is_active: true,
          division: newBahanDiv,
          jenis: newBahanJenis,
          created_by: profile?.id ?? null,
        } as any)
        .select("*")
        .single()
      if (insErr) throw insErr
      return { created: inserted as BahanBaku, alreadyExisted: false }
    },
    onSuccess: ({ created, alreadyExisted }) => {
      queryClient.setQueryData<BahanBaku[]>(["bahan-baku-aktif"], (old) => {
        const list = old ?? []
        if (list.some((b) => b.id === created.id)) return list
        return [...list, created].sort((a, b) => a.nama.localeCompare(b.nama))
      })
      queryClient.invalidateQueries({ queryKey: ["bahan-baku-aktif"] })
      queryClient.invalidateQueries({ queryKey: ["saldo-bahan-baku"] })
      queryClient.invalidateQueries({ queryKey: ["bahan-baku-options"] })
      queryClient.invalidateQueries({ queryKey: ["bahan-baku-aktif-full"] })
      queryClient.invalidateQueries({ queryKey: ["bahan-baku-all-for-price"] })
      queryClient.invalidateQueries({ queryKey: ["produksi-master"] })
      queryClient.invalidateQueries({ queryKey: ["bom-admin"] })

      // Otomatis pasang bahan baru ke baris yang sedang diedit
      if (newBahanRowKey) {
        setRows((prev) =>
          prev.map((r) => {
            if (r.rowKey !== newBahanRowKey) return r
            const qtyNum = Number(r.qtyOrder) || 0
            const conv = convertPoQty(qtyNum, r.satuanOrder || created.satuan, r.namaBarang || created.nama, created.satuan)
            return {
              ...r,
              namaBarang: r.namaBarang.trim() ? r.namaBarang : created.nama,
              poTo: created.division === "kitchen" ? "KITCHEN" : "BAR",
              bahanBakuId: created.id,
              qtyMasuk: qtyNum > 0 ? String(conv.qtyConverted) : r.qtyMasuk,
              note: qtyNum > 0 ? conv.note : "",
              needsReview: qtyNum > 0 ? conv.needsReview : false,
            }
          })
        )
      }

      toast.success(
        alreadyExisted
          ? `Bahan "${created.nama}" sudah ada di Master dan langsung dipilih pada baris ini.`
          : `Bahan baru "${created.nama}" (${created.satuan}) ditambahkan ke Master & langsung dipilih.`
      )
      setNewBahanRowKey(null)
      setNewBahanErr(null)
    },
    onError: (err) => {
      setNewBahanErr(getErrorMessage(err))
    },
  })

  const handleUploadPo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

    setErrorMsg(null)
    setSuccessMsg(null)
    setFileName(file.name)

    const res = await readPoUploadFile(file)
    if (res.error) {
      setErrorMsg(res.error)
      return
    }

    if (res.tanggal) setTanggal(res.tanggal)
    setCatatan(`PO Harian (${file.name})`)

    const list = bahanList ?? []
    const built: SheetRow[] = res.rows.map((r) => {
      const poTo = poDivisionToCode(r.division)
      const isInv = isInventoryPoCategory(poTo)
      const matched = isInv ? matchPoItemToBahan(r.rawNama, r.division, list) : undefined
      if (isInv && matched) {
        const conv = convertPoQty(r.qtyOrder, r.satuanOrder, r.rawNama, matched.satuan)
        return {
          rowKey: genRowKey(),
          selected: true,
          namaBarang: r.rawNama,
          vendor: r.vendor,
          hargaSatuan: r.hargaSatuan > 0 ? String(r.hargaSatuan) : "",
          poTo,
          qtyOrder: String(r.qtyOrder),
          satuanOrder: r.satuanOrder || matched.satuan,
          statusBayar: normalizePaymentStatus(r.checklist),
          bahanBakuId: matched.id,
          qtyMasuk: String(conv.qtyConverted),
          note: conv.note,
          needsReview: conv.needsReview,
        }
      }
      return {
        rowKey: genRowKey(),
        selected: true,
        namaBarang: r.rawNama,
        vendor: r.vendor,
        hargaSatuan: r.hargaSatuan > 0 ? String(r.hargaSatuan) : "",
        poTo,
        qtyOrder: String(r.qtyOrder),
        satuanOrder: r.satuanOrder || "PCS",
        statusBayar: normalizePaymentStatus(r.checklist),
        bahanBakuId: "",
        qtyMasuk: isInv ? String(r.qtyOrder) : "",
        note: isInv
          ? "Belum cocok — pilih bahan baku"
          : poTo === "STAFF_MEAL"
            ? "Laporan saja (habis hari ini)"
            : "Laporan saja (non-stok)",
        needsReview: isInv,
      }
    })

    setSheetFilter("ALL")
    setRows(built)
  }

  const handlePoToChange = (row: SheetRow, nextPoTo: PoCategoryCode) => {
    if (!isInventoryPoCategory(nextPoTo)) {
      updateRow(row.rowKey, {
        poTo: nextPoTo,
        bahanBakuId: "",
        qtyMasuk: "",
        note: nextPoTo === "STAFF_MEAL" ? "Laporan saja (habis hari ini)" : "Laporan saja (non-stok)",
        needsReview: false,
      })
      return
    }

    const list = bahanList ?? []
    const matched = row.namaBarang.trim()
      ? matchPoItemToBahan(row.namaBarang, poCodeToDivision(nextPoTo), list)
      : undefined
    const qtyNum = Number(row.qtyOrder) || 0
    if (matched) {
      const conv = convertPoQty(qtyNum, row.satuanOrder || matched.satuan, row.namaBarang, matched.satuan)
      updateRow(row.rowKey, {
        poTo: nextPoTo,
        bahanBakuId: matched.id,
        qtyMasuk: qtyNum > 0 ? String(conv.qtyConverted) : "",
        note: qtyNum > 0 ? conv.note : "",
        needsReview: qtyNum > 0 ? conv.needsReview : false,
      })
    } else {
      updateRow(row.rowKey, {
        poTo: nextPoTo,
        bahanBakuId: "",
        qtyMasuk: row.qtyOrder,
        note: row.namaBarang.trim() ? "Pilih bahan baku" : "",
        needsReview: Boolean(row.namaBarang.trim()),
      })
    }
  }

  const handleBahanSelect = (row: SheetRow, bahanId: string) => {
    const b = bahanMap.get(bahanId)
    if (!b) {
      updateRow(row.rowKey, { bahanBakuId: "", note: "Pilih bahan baku", needsReview: true })
      return
    }
    const qtyNum = Number(row.qtyOrder) || 0
    const nextSatuanOrder = row.satuanOrder || b.satuan
    const conv =
      qtyNum > 0
        ? convertPoQty(qtyNum, nextSatuanOrder, row.namaBarang || b.nama, b.satuan)
        : { qtyConverted: 0, note: "", needsReview: false }
    updateRow(row.rowKey, {
      bahanBakuId: bahanId,
      namaBarang: row.namaBarang.trim() ? row.namaBarang : b.nama,
      satuanOrder: nextSatuanOrder,
      qtyMasuk: qtyNum > 0 ? String(conv.qtyConverted) : "",
      note: conv.note,
      needsReview: conv.needsReview,
    })
  }

  const handleQtyOrUnitChange = (row: SheetRow, nextQtyOrder: string, nextSatuanOrder: string) => {
    if (!isInventoryPoCategory(row.poTo)) {
      updateRow(row.rowKey, { qtyOrder: nextQtyOrder, satuanOrder: nextSatuanOrder })
      return
    }
    const b = row.bahanBakuId ? bahanMap.get(row.bahanBakuId) : undefined
    const qtyNum = Number(nextQtyOrder) || 0
    if (b && qtyNum > 0) {
      const conv = convertPoQty(qtyNum, nextSatuanOrder || b.satuan, row.namaBarang || b.nama, b.satuan)
      updateRow(row.rowKey, {
        qtyOrder: nextQtyOrder,
        satuanOrder: nextSatuanOrder,
        qtyMasuk: String(conv.qtyConverted),
        note: conv.note,
        needsReview: conv.needsReview,
      })
    } else {
      updateRow(row.rowKey, {
        qtyOrder: nextQtyOrder,
        satuanOrder: nextSatuanOrder,
        qtyMasuk: nextQtyOrder,
      })
    }
  }

  const visibleRows = useMemo(() => {
    if (sheetFilter === "ALL") return rows
    return rows.filter((r) => r.poTo === sheetFilter)
  }, [rows, sheetFilter])

  // Ringkasan live ala kolom kanan Excel GENERAL BELANJA
  const stats = useMemo(() => {
    const byCat: Record<PoCategoryCode, { count: number; total: number }> = {
      BAR: { count: 0, total: 0 },
      KITCHEN: { count: 0, total: 0 },
      STAFF_MEAL: { count: 0, total: 0 },
      OPERASIONAL: { count: 0, total: 0 },
    }
    let selectedInvCount = 0
    let selectedReportOnlyCount = 0
    let reviewCount = 0

    for (const r of rows) {
      const hasContent = r.namaBarang.trim() !== "" || r.bahanBakuId !== ""
      if (!r.selected || !hasContent) continue
      const rowTotal = (Number(r.hargaSatuan) || 0) * (Number(r.qtyOrder) || 0)
      byCat[r.poTo].count++
      byCat[r.poTo].total += rowTotal
      if (isInventoryPoCategory(r.poTo)) {
        selectedInvCount++
        if (r.needsReview || !r.bahanBakuId) reviewCount++
      } else {
        selectedReportOnlyCount++
      }
    }

    const grandTotal =
      byCat.BAR.total + byCat.KITCHEN.total + byCat.STAFF_MEAL.total + byCat.OPERASIONAL.total
    return { byCat, grandTotal, selectedInvCount, selectedReportOnlyCount, reviewCount }
  }, [rows])

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!tanggal) throw new Error("Tanggal belanja wajib diisi.")

      const activeRows = rows.filter(
        (r) => r.selected && (r.namaBarang.trim() !== "" || r.bahanBakuId !== "")
      )
      if (activeRows.length === 0) {
        throw new Error("Isi minimal satu baris barang sebelum menyimpan.")
      }

      const invRows = activeRows.filter((r) => isInventoryPoCategory(r.poTo))
      const reportOnlyRows = activeRows.filter((r) => !isInventoryPoCategory(r.poTo))

      // Validasi baris inventori (BAR / KITCHEN)
      for (const r of invRows) {
        if (!r.bahanBakuId) {
          throw new Error(`Baris "${r.namaBarang || "(tanpa nama)"}" (${r.poTo}) belum dicocokkan ke master Bahan Baku.`)
        }
        if (!(Number(r.qtyMasuk) > 0)) {
          throw new Error(`Qty Masuk untuk "${r.namaBarang || bahanMap.get(r.bahanBakuId)?.nama}" harus lebih dari 0.`)
        }
      }

      // Validasi baris laporan saja (STAFF MEAL / OPERASIONAL)
      for (const r of reportOnlyRows) {
        if (!r.namaBarang.trim()) {
          throw new Error(`Nama barang untuk baris ${PO_CATEGORY_LABEL[r.poTo]} wajib diisi.`)
        }
        if (!(Number(r.qtyOrder) > 0)) {
          throw new Error(`Qty Order untuk "${r.namaBarang}" (${PO_CATEGORY_LABEL[r.poTo]}) harus lebih dari 0.`)
        }
      }

      // 1. Jika ada item BAR / KITCHEN -> catat sebagai transaksi IN stok (atomik RPC 018 + fallback)
      let transaksiId: string | null = null
      if (invRows.length > 0) {
        const items = invRows.map((r) => ({
          bahan_baku_id: r.bahanBakuId,
          qty: Number(r.qtyMasuk),
        }))
        const trxCatatan = catatan || (fileName ? `Import PO (${fileName})` : `Belanja Harian (${tanggal})`)

        const rpcRes = await (supabase as any).rpc("catat_transaksi_manual", {
          p_tanggal: tanggal,
          p_jenis: "IN",
          p_alasan_out: null,
          p_catatan: trxCatatan,
          p_items: items,
        })

        if (rpcRes.error) {
          const msg = String(rpcRes.error.message ?? "")
          const missingFn =
            rpcRes.error.code === "PGRST202" ||
            rpcRes.error.code === "42883" ||
            msg.includes("catat_transaksi_manual")
          if (!missingFn) throw rpcRes.error

          // Fallback insert transaksi standar
          const qtyByBahan = new Map<string, number>()
          for (const it of items) {
            qtyByBahan.set(it.bahan_baku_id, (qtyByBahan.get(it.bahan_baku_id) ?? 0) + it.qty)
          }
          const saldoMap: Record<string, number> = {}
          for (const bahanId of qtyByBahan.keys()) {
            const { data: sData, error: sErr } = await supabase.rpc("get_saldo_bahan", {
              p_bahan_baku_id: bahanId,
            } as any)
            if (sErr) throw sErr
            saldoMap[bahanId] = Number(sData ?? 0)
          }

          const { data: trx, error: trxErr } = await supabase
            .from("transaksi")
            .insert({
              tgl_transaksi: tanggal,
              jenis: "IN",
              sumber: "MANUAL_IN",
              catatan: trxCatatan,
              is_posted: true,
              posted_at: new Date().toISOString(),
              created_by: profile?.id,
            } as any)
            .select("id")
            .single()
          if (trxErr) throw trxErr
          transaksiId = (trx as any).id

          const running = { ...saldoMap }
          const details = items.map((it) => {
            const before = running[it.bahan_baku_id]
            const after = before + it.qty
            running[it.bahan_baku_id] = after
            return {
              transaksi_id: transaksiId,
              bahan_baku_id: it.bahan_baku_id,
              qty: it.qty,
              saldo_sebelum: before,
              saldo_sesudah: after,
            }
          })
          const { error: detErr } = await supabase.from("transaksi_detail").insert(details as any)
          if (detErr) throw detErr
        } else {
          transaksiId = (rpcRes.data as string) ?? null
        }
      }

      // 2. Simpan SEMUA baris (termasuk STAFF_MEAL & OPERASIONAL) ke belanja_harian untuk Rekap
      const belanjaPayload = activeRows.map((r) => {
        const isInv = isInventoryPoCategory(r.poTo)
        const bahan = isInv && r.bahanBakuId ? bahanMap.get(r.bahanBakuId) : undefined
        const harga = Number(r.hargaSatuan) || 0
        const qtyOrd = Number(r.qtyOrder) || (isInv ? Number(r.qtyMasuk) || 0 : 0)
        return {
          tgl_belanja: tanggal,
          nama_barang: r.namaBarang.trim() || bahan?.nama || "-",
          vendor: r.vendor.trim() || null,
          harga_satuan: harga,
          po_to: r.poTo,
          qty_order: qtyOrd,
          satuan_order: r.satuanOrder.trim().toUpperCase() || bahan?.satuan || null,
          total_harga: Number((harga * qtyOrd).toFixed(2)),
          status_bayar: r.statusBayar,
          tgl_payment: r.statusBayar === "OK" ? tanggal : null,
          bahan_baku_id: isInv ? r.bahanBakuId : null,
          qty_masuk_stok: isInv ? Number(r.qtyMasuk) : null,
          satuan_stok: isInv ? bahan?.satuan ?? null : null,
          transaksi_id: isInv ? transaksiId : null,
          catatan: catatan || null,
          created_by: profile?.id ?? null,
        }
      })

      let usedLocalFallback = false
      const { error: bErr } = await (supabase as any).from("belanja_harian").insert(belanjaPayload)
      if (bErr) {
        const msg = String(bErr.message ?? "")
        const missingTable =
          bErr.code === "42P01" ||
          bErr.code === "PGRST205" ||
          msg.includes("belanja_harian")
        if (!missingTable) throw bErr

        // Fallback sementara di localStorage browser jika SQL 020 belum dijalankan
        usedLocalFallback = true
        const existingRaw = localStorage.getItem(LOCAL_BELANJA_FALLBACK_KEY)
        const existing: BelanjaHarianRow[] = existingRaw ? JSON.parse(existingRaw) : []
        const localAdded: BelanjaHarianRow[] = belanjaPayload.map((p) => ({
          ...p,
          id: genRowKey(),
        }))
        localStorage.setItem(LOCAL_BELANJA_FALLBACK_KEY, JSON.stringify([...localAdded, ...existing]))
      }

      return {
        invCount: invRows.length,
        reportOnlyCount: reportOnlyRows.length,
        usedLocalFallback,
      }
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["mutasi"] })
      queryClient.invalidateQueries({ queryKey: ["saldo-bahan-baku"] })
      queryClient.invalidateQueries({ queryKey: ["riwayat"] })
      queryClient.invalidateQueries({ queryKey: ["rekap-mutasi"] })
      queryClient.invalidateQueries({ queryKey: ["variance-details"] })
      queryClient.invalidateQueries({ queryKey: ["produksi-master"] })
      queryClient.invalidateQueries({ queryKey: ["belanja-harian"] })
      queryClient.invalidateQueries({ queryKey: ["belanja-harian-all-history"] })
      setErrorMsg(null)
      setFallbackNotice(res.usedLocalFallback)
      const msg =
        `Tersimpan! ${res.invCount} item BAR/KITCHEN masuk ke stok` +
        (res.reportOnlyCount > 0
          ? `, ${res.reportOnlyCount} item Staff Meal/Operasional dicatat di Rekap.`
          : ".")
      setSuccessMsg(msg)
      toast.success(msg)
      setRows([makeBlankRow("BAR")])
      setFileName("")
      setCatatan("")
      onSavedToRekap?.()
    },
    onError: (err: unknown) => {
      setErrorMsg(getErrorMessage(err))
      setTimeout(() => errorBannerRef.current?.focus(), 0)
    },
  })

  return (
    <div className="space-y-4">
      {successMsg && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg p-3.5 text-sm flex items-start gap-2.5"
        >
          <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      {fallbackNotice && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 text-xs flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Stok BAR/KITCHEN sudah masuk ke database, tetapi tabel <code>belanja_harian</code> belum dibuat di Supabase (catatan Staff Meal &amp; Rekap sementara disimpan di browser ini). Jalankan <code>020_barang_masuk_po_rekap.sql</code> di Supabase SQL Editor agar rekap tersimpan permanen di server.
          </span>
        </div>
      )}

      {errorMsg && (
        <div
          ref={errorBannerRef}
          tabIndex={-1}
          role="alert"
          className="bg-red-50 border border-red-200 text-red-900 rounded-lg p-3.5 text-sm flex items-start gap-2.5 focus:outline-none focus:ring-2 focus:ring-red-500"
        >
          <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Live Rekap Strip — mirroring Excel GENERAL BELANJA right summary box */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 truncate">Bar</span>
            <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-teal-50 text-teal-800 border-teal-200 whitespace-nowrap shrink-0">
              Masuk Stok
            </Badge>
          </div>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{formatRupiah(stats.byCat.BAR.total)}</p>
          <p className="text-[11px] text-slate-500">{stats.byCat.BAR.count} item dipilih</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 truncate">Kitchen</span>
            <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-teal-50 text-teal-800 border-teal-200 whitespace-nowrap shrink-0">
              Masuk Stok
            </Badge>
          </div>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{formatRupiah(stats.byCat.KITCHEN.total)}</p>
          <p className="text-[11px] text-slate-500">{stats.byCat.KITCHEN.count} item dipilih</p>
        </div>

        <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900">Staff Meal</span>
            <Badge variant="warning" className="text-[10px] h-4 px-1.5 whitespace-nowrap shrink-0">
              Laporan
            </Badge>
          </div>
          <p className="text-lg font-bold text-amber-950 tabular-nums mt-1">{formatRupiah(stats.byCat.STAFF_MEAL.total)}</p>
          <p className="text-[11px] text-amber-800">{stats.byCat.STAFF_MEAL.count} item · Non-stok</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">Operasional</span>
            <Badge variant="secondary" className="text-[10px] h-4 px-1.5 whitespace-nowrap shrink-0">
              Laporan
            </Badge>
          </div>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">{formatRupiah(stats.byCat.OPERASIONAL.total)}</p>
          <p className="text-[11px] text-slate-600">{stats.byCat.OPERASIONAL.count} item · Non-stok</p>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-lg border border-teal-700/30 bg-teal-50/70 p-3">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-teal-900">Total Belanja</span>
            <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
          </div>
          <p className="text-lg font-black text-teal-950 tabular-nums mt-1">{formatRupiah(stats.grandTotal)}</p>
          <p className="text-[11px] text-teal-800">
            {stats.selectedInvCount} stok · {stats.selectedReportOnlyCount} laporan
          </p>
        </div>
      </div>

      {/* Spreadsheet Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-slate-200 bg-slate-50/80 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40 space-y-1">
              <Label htmlFor="tgl-belanja" className="text-xs font-semibold text-slate-700">
                Tanggal Order
              </Label>
              <Input
                id="tgl-belanja"
                type="date"
                className="h-9 bg-white text-xs"
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
              />
            </div>

            <div className="flex-1 min-w-[200px] space-y-1">
              <Label htmlFor="catatan-belanja" className="text-xs font-semibold text-slate-700">
                Catatan Lembar (opsional)
              </Label>
              <Input
                id="catatan-belanja"
                className="h-9 bg-white text-xs"
                placeholder="Mis. Belanja pasar pagi / PO 25 Nov..."
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={handleUploadPo}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 bg-white border-teal-600/40 text-teal-800 hover:bg-teal-50 cursor-pointer"
                onClick={() => fileRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {fileName ? `Ganti File (${fileName.slice(0, 18)})` : "Import Excel PO"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1 bg-white cursor-pointer"
                onClick={() =>
                  setRows((prev) => [
                    ...prev,
                    makeBlankRow(sheetFilter === "ALL" ? "BAR" : sheetFilter),
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Tambah Baris
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9 gap-1 text-slate-600 cursor-pointer"
                onClick={() => {
                  const hasData = rows.some((r) => r.namaBarang.trim() || r.bahanBakuId || Number(r.qtyOrder) > 0)
                  if (hasData) setResetConfirmOpen(true)
                  else {
                    setRows([makeBlankRow("BAR")])
                    setFileName("")
                    setCatatan("")
                    setErrorMsg(null)
                  }
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
              </Button>
            </div>
          </div>

          {/* Filter Pills per PO TO */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter kategori PO">
              {(
                [
                  { key: "ALL", label: `Semua (${rows.length})` },
                  { key: "BAR", label: `Bar (${rows.filter((r) => r.poTo === "BAR").length})` },
                  { key: "KITCHEN", label: `Kitchen (${rows.filter((r) => r.poTo === "KITCHEN").length})` },
                  { key: "STAFF_MEAL", label: `Staff Meal (${rows.filter((r) => r.poTo === "STAFF_MEAL").length})` },
                  { key: "OPERASIONAL", label: `Operasional (${rows.filter((r) => r.poTo === "OPERASIONAL").length})` },
                ] as { key: SheetFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setSheetFilter(tab.key)}
                  className={cn(
                    "h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer border",
                    sheetFilter === tab.key
                      ? "bg-slate-800 text-white border-slate-800"
                      : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {priceAlertCounts.up > 0 && (
                <span className="text-xs text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full font-semibold">
                  ▲ {priceAlertCounts.up} barang naik harga
                </span>
              )}
              {priceAlertCounts.down > 0 && (
                <span className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full font-semibold">
                  ▼ {priceAlertCounts.down} turun harga
                </span>
              )}
              {stats.reviewCount > 0 && (
                <span className="text-xs text-amber-800 font-medium inline-flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                  {stats.reviewCount} baris inventori perlu cek bahan/satuan
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Mobile Card Input Mode (< lg) — nyaman di HP tanpa geser 1320px */}
        <div className="lg:hidden divide-y divide-slate-200 max-h-[580px] overflow-y-auto">
          {visibleRows.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-slate-500">
              Tidak ada baris pada filter ini. Tap <b>+ Tambah Baris</b> atau <b>Import Excel PO</b>.
            </div>
          ) : (
            visibleRows.map((row, idx) => {
              const isInv = isInventoryPoCategory(row.poTo)
              const bahan = row.bahanBakuId ? bahanMap.get(row.bahanBakuId) : undefined
              const rowTotal = (Number(row.hargaSatuan) || 0) * (Number(row.qtyOrder) || 0)
              const options = row.poTo === "BAR" ? barBahanOptions : kitchenBahanOptions
              return (
                <div
                  key={row.rowKey}
                  className={cn(
                    "p-3.5 space-y-3",
                    !row.selected && "opacity-55 bg-slate-50",
                    row.selected && row.poTo === "STAFF_MEAL" && "bg-amber-50/45",
                    row.selected && row.poTo === "OPERASIONAL" && "bg-slate-50/70"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(e) => updateRow(row.rowKey, { selected: e.target.checked })}
                      />
                      <span>Baris #{idx + 1}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`PO TO mobile baris ${idx + 1}`}
                        value={row.poTo}
                        onChange={(e) => handlePoToChange(row, e.target.value as PoCategoryCode)}
                        className={cn(
                          "h-8 px-2 rounded text-xs font-semibold border cursor-pointer",
                          row.poTo === "BAR" && "bg-sky-50 text-sky-900 border-sky-200",
                          row.poTo === "KITCHEN" && "bg-emerald-50 text-emerald-900 border-emerald-200",
                          row.poTo === "STAFF_MEAL" && "bg-amber-100 text-amber-950 border-amber-300",
                          row.poTo === "OPERASIONAL" && "bg-slate-100 text-slate-800 border-slate-300"
                        )}
                      >
                        <option value="BAR">BAR</option>
                        <option value="KITCHEN">KITCHEN</option>
                        <option value="STAFF_MEAL">STAFF MEAL</option>
                        <option value="OPERASIONAL">OPERASIONAL</option>
                      </select>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label={`Hapus baris mobile ${idx + 1}`}
                        disabled={rows.length === 1}
                        onClick={() => setRows((prev) => prev.filter((x) => x.rowKey !== row.rowKey))}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] text-slate-600">Nama Barang</Label>
                    <Input
                      className="h-10 bg-white text-sm"
                      placeholder="Mis. Diamond Freshmilk / Otak-otak"
                      value={row.namaBarang}
                      onChange={(e) => updateRow(row.rowKey, { namaBarang: e.target.value })}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Qty</Label>
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        className="h-10 bg-white text-right tabular-nums font-semibold"
                        placeholder="0"
                        value={row.qtyOrder}
                        onChange={(e) => handleQtyOrUnitChange(row, e.target.value, row.satuanOrder)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Satuan</Label>
                      <Input
                        className="h-10 bg-white uppercase text-xs"
                        placeholder="KG/PCS"
                        value={row.satuanOrder}
                        onChange={(e) => handleQtyOrUnitChange(row, row.qtyOrder, e.target.value.toUpperCase())}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Harga (Rp)</Label>
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        className="h-10 bg-white text-right tabular-nums text-xs"
                        placeholder="0"
                        value={row.hargaSatuan}
                        onChange={(e) => updateRow(row.rowKey, { hargaSatuan: e.target.value })}
                      />
                    </div>
                  </div>
                  {(() => {
                    const cmp = rowPriceMap.get(row.rowKey)
                    if (!cmp || cmp.direction === "stable") return null
                    return (
                      <div
                        className={cn(
                          "rounded px-2.5 py-1 text-[11px] font-semibold flex items-center justify-between gap-2",
                          cmp.direction === "up"
                            ? "bg-rose-50 text-rose-800 border border-rose-200"
                            : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        )}
                      >
                        <span>
                          {cmp.direction === "up" ? "▲ Harga naik" : "▼ Harga turun"}{" "}
                          {formatPercentDelta(cmp.diffPercent)}
                          {cmp.isExtreme ? " (Cek typo nol!)" : ""}
                        </span>
                        <span className="font-normal opacity-80">
                          Sblm: {formatRupiah(cmp.prevOrderPrice)}/{cmp.prevOrderUnit}
                        </span>
                      </div>
                    )
                  })()}

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Vendor</Label>
                      <Input
                        list="po-vendor-suggestions"
                        className="h-9 bg-white text-xs"
                        placeholder="Nama vendor..."
                        value={row.vendor}
                        onChange={(e) => updateRow(row.rowKey, { vendor: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Status Bayar</Label>
                      <select
                        value={row.statusBayar}
                        onChange={(e) => updateRow(row.rowKey, { statusBayar: e.target.value as PaymentStatus })}
                        className="h-9 w-full rounded-md border border-input bg-white px-2 text-xs font-semibold"
                      >
                        <option value="BELUM BAYAR">BELUM BAYAR</option>
                        <option value="TEMPO">TEMPO</option>
                        <option value="OK">OK (LUNAS)</option>
                      </select>
                    </div>
                  </div>

                  {isInv ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-[11px] font-semibold text-teal-900">
                          Masuk ke Stok ({row.poTo === "BAR" ? "Bar" : "Kitchen"})
                        </Label>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => openQuickCreateBahan(row)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-900 hover:underline cursor-pointer"
                          >
                            <Plus className="h-3 w-3" aria-hidden="true" /> Bahan Baru
                          </button>
                        )}
                      </div>
                      <SearchableSelect
                        value={row.bahanBakuId}
                        onChange={(val) => handleBahanSelect(row, val)}
                        options={options}
                        placeholder={`Pilih bahan ${row.poTo === "BAR" ? "Bar" : "Kitchen"}...`}
                        emptyText="Tidak ditemukan"
                        className="h-10 bg-white text-xs"
                      />
                      {row.bahanBakuId && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-600">Qty Masuk Stok:</span>
                          <div className="flex items-center gap-1.5">
                            <Input
                              type="number"
                              min="0"
                              step="any"
                              className="h-9 w-24 bg-white text-right tabular-nums font-semibold"
                              value={row.qtyMasuk}
                              onChange={(e) => updateRow(row.rowKey, { qtyMasuk: e.target.value, needsReview: false })}
                            />
                            <span className="text-xs font-medium text-slate-600">{bahan?.satuan ?? "-"}</span>
                          </div>
                        </div>
                      )}
                      {row.note && (
                        <p className={cn("text-[11px]", row.needsReview || !row.bahanBakuId ? "text-amber-800 font-semibold" : "text-slate-500")}>
                          {row.note}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-amber-300 bg-white/80 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
                      <Utensils className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                      <span>
                        <b>Laporan Saja</b> — tidak dihitung ke stok inventori
                      </span>
                    </div>
                  )}

                  {rowTotal > 0 && (
                    <div className="flex justify-between text-xs pt-1 border-t border-slate-200/70">
                      <span className="text-slate-500">Subtotal Baris</span>
                      <span className="font-bold text-slate-900 tabular-nums">{formatRupiah(rowTotal)}</span>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* Desktop Excel-Like Spreadsheet Table */}
        <div className="hidden lg:block overflow-x-auto max-h-[560px] overflow-y-auto">
          <table className="w-full min-w-[1320px] border-collapse text-xs">
            <thead className="sticky top-0 z-20 bg-slate-800 text-white">
              <tr>
                <th className="border-r border-slate-700 px-2 py-2.5 text-center w-12 font-semibold sticky left-0 bg-slate-800 z-30">
                  <div className="flex items-center justify-center gap-1">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua baris"
                      className="cursor-pointer"
                      checked={visibleRows.length > 0 && visibleRows.every((r) => r.selected)}
                      onChange={(e) => {
                        const checked = e.target.checked
                        const keys = new Set(visibleRows.map((v) => v.rowKey))
                        setRows((prev) =>
                          prev.map((r) => (keys.has(r.rowKey) ? { ...r, selected: checked } : r))
                        )
                      }}
                    />
                    <span>#</span>
                  </div>
                </th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold min-w-[190px]">
                  NAMA BARANG
                </th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold min-w-[125px]">
                  VENDOR
                </th>
                <th className="border-r border-slate-700 px-2 py-2.5 text-right font-semibold min-w-[110px]">
                  HARGA SATUAN
                </th>
                <th className="border-r border-slate-700 px-2 py-2.5 text-left font-semibold min-w-[130px]">
                  PO TO
                </th>
                <th className="border-r border-slate-700 px-2 py-2.5 text-right font-semibold min-w-[84px]">
                  QTY
                </th>
                <th className="border-r border-slate-700 px-2 py-2.5 text-left font-semibold min-w-[80px]">
                  SATUAN
                </th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold min-w-[110px]">
                  TOTAL
                </th>
                <th className="border-r border-slate-700 px-2 py-2.5 text-left font-semibold min-w-[120px]">
                  CHECKLIST
                </th>
                <th className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold min-w-[280px]">
                  MASUK STOK INVENTORI
                </th>
                <th className="px-2 py-2.5 text-center w-10 font-semibold">
                  <span className="sr-only">Hapus</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-10 text-center text-slate-500">
                    Tidak ada baris pada filter ini. Klik <b>+ Tambah Baris</b> atau <b>Import Excel PO</b>.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, idx) => {
                  const isInv = isInventoryPoCategory(row.poTo)
                  const bahan = row.bahanBakuId ? bahanMap.get(row.bahanBakuId) : undefined
                  const rowTotal = (Number(row.hargaSatuan) || 0) * (Number(row.qtyOrder) || 0)
                  const options = row.poTo === "BAR" ? barBahanOptions : kitchenBahanOptions
                  return (
                    <tr
                      key={row.rowKey}
                      className={cn(
                        "border-b border-slate-200 transition-colors",
                        !row.selected && "opacity-50 bg-slate-50",
                        row.selected && row.poTo === "STAFF_MEAL" && "bg-amber-50/45 hover:bg-amber-50/80",
                        row.selected && row.poTo === "OPERASIONAL" && "bg-slate-50/70 hover:bg-slate-100/70",
                        row.selected && isInv && (row.needsReview || !row.bahanBakuId) && row.namaBarang.trim()
                          ? "bg-yellow-50/60 hover:bg-yellow-50"
                          : row.selected && isInv
                            ? "bg-white hover:bg-teal-50/30"
                            : ""
                      )}
                    >
                      {/* # + Checkbox */}
                      <td className="border-r border-slate-200 px-2 py-1.5 text-center text-slate-500 tabular-nums sticky left-0 bg-inherit z-10">
                        <div className="flex items-center justify-center gap-1.5">
                          <input
                            type="checkbox"
                            aria-label={`Pilih baris ${idx + 1}`}
                            className="cursor-pointer"
                            checked={row.selected}
                            onChange={(e) => updateRow(row.rowKey, { selected: e.target.checked })}
                          />
                          <span className="font-mono text-[11px]">{idx + 1}</span>
                        </div>
                      </td>

                      {/* NAMA BARANG */}
                      <td className="border-r border-slate-200 p-1">
                        <input
                          type="text"
                          aria-label={`Nama barang baris ${idx + 1}`}
                          placeholder="Ketik nama barang..."
                          className="w-full h-8 px-2 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/40 font-medium text-slate-900"
                          value={row.namaBarang}
                          onChange={(e) => updateRow(row.rowKey, { namaBarang: e.target.value })}
                        />
                      </td>

                      {/* VENDOR */}
                      <td className="border-r border-slate-200 p-1">
                        <input
                          type="text"
                          list="po-vendor-suggestions"
                          aria-label={`Vendor baris ${idx + 1}`}
                          placeholder="Vendor..."
                          className="w-full h-8 px-2 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/40 text-slate-700"
                          value={row.vendor}
                          onChange={(e) => updateRow(row.rowKey, { vendor: e.target.value })}
                        />
                      </td>

                      {/* HARGA SATUAN */}
                      <td className="border-r border-slate-200 p-1">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Harga satuan baris ${idx + 1}`}
                          placeholder="0"
                          className="w-full h-8 px-2 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/40 text-right tabular-nums text-slate-900"
                          value={row.hargaSatuan}
                          onChange={(e) => updateRow(row.rowKey, { hargaSatuan: e.target.value })}
                        />
                        {(() => {
                          const cmp = rowPriceMap.get(row.rowKey)
                          if (!cmp || cmp.direction === "stable") return null
                          const tip = `Sebelumnya ${formatRupiah(cmp.prevOrderPrice)}/${cmp.prevOrderUnit} (${formatDate(cmp.prevDate)} · ${cmp.prevVendor})`
                          return (
                            <div
                              title={tip}
                              className={cn(
                                "mt-0.5 text-[10px] font-bold text-right px-1.5 py-0.5 rounded tabular-nums truncate",
                                cmp.direction === "up"
                                  ? cmp.isExtreme
                                    ? "bg-rose-600 text-white"
                                    : "bg-rose-100 text-rose-800"
                                  : "bg-emerald-100 text-emerald-800"
                              )}
                            >
                              {cmp.direction === "up" ? "▲" : "▼"} {formatPercentDelta(cmp.diffPercent)}
                              {cmp.isExtreme ? " Cek!" : ""}
                            </div>
                          )
                        })()}
                      </td>

                      {/* PO TO */}
                      <td className="border-r border-slate-200 p-1">
                        <select
                          aria-label={`PO TO baris ${idx + 1}`}
                          value={row.poTo}
                          onChange={(e) => handlePoToChange(row, e.target.value as PoCategoryCode)}
                          className={cn(
                            "w-full h-8 px-2 rounded text-xs font-semibold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-600/40",
                            row.poTo === "BAR" && "bg-sky-50 text-sky-900 border-sky-200",
                            row.poTo === "KITCHEN" && "bg-emerald-50 text-emerald-900 border-emerald-200",
                            row.poTo === "STAFF_MEAL" && "bg-amber-100 text-amber-950 border-amber-300",
                            row.poTo === "OPERASIONAL" && "bg-slate-100 text-slate-800 border-slate-300"
                          )}
                        >
                          <option value="BAR">BAR</option>
                          <option value="KITCHEN">KITCHEN</option>
                          <option value="STAFF_MEAL">STAFF MEAL</option>
                          <option value="OPERASIONAL">OPERASIONAL</option>
                        </select>
                      </td>

                      {/* QTY ORDER */}
                      <td className="border-r border-slate-200 p-1">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Qty order baris ${idx + 1}`}
                          placeholder="0"
                          className="w-20 h-8 px-1.5 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/40 text-right tabular-nums font-semibold text-slate-900"
                          value={row.qtyOrder}
                          onChange={(e) => handleQtyOrUnitChange(row, e.target.value, row.satuanOrder)}
                        />
                      </td>

                      {/* SATUAN ORDER */}
                      <td className="border-r border-slate-200 p-1">
                        <input
                          type="text"
                          aria-label={`Satuan order baris ${idx + 1}`}
                          placeholder="KG/PCS"
                          className="w-16 h-8 px-1.5 rounded bg-transparent focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/40 uppercase text-slate-700"
                          value={row.satuanOrder}
                          onChange={(e) => handleQtyOrUnitChange(row, row.qtyOrder, e.target.value.toUpperCase())}
                        />
                      </td>

                      {/* TOTAL (auto formula) */}
                      <td className="border-r border-slate-200 px-2.5 py-1.5 text-right tabular-nums font-bold text-slate-900 bg-slate-50/60 whitespace-nowrap">
                        {rowTotal > 0 ? formatRupiah(rowTotal) : "-"}
                      </td>

                      {/* CHECKLIST */}
                      <td className="border-r border-slate-200 p-1">
                        <select
                          aria-label={`Status bayar baris ${idx + 1}`}
                          value={row.statusBayar}
                          onChange={(e) =>
                            updateRow(row.rowKey, { statusBayar: e.target.value as PaymentStatus })
                          }
                          className={cn(
                            "w-full h-8 px-2 rounded text-[11px] font-semibold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-600/40",
                            row.statusBayar === "OK" && "bg-emerald-50 text-emerald-800 border-emerald-200",
                            row.statusBayar === "TEMPO" && "bg-blue-50 text-blue-800 border-blue-200",
                            row.statusBayar === "BELUM BAYAR" && "bg-rose-50 text-rose-800 border-rose-200"
                          )}
                        >
                          <option value="BELUM BAYAR">BELUM BAYAR</option>
                          <option value="TEMPO">TEMPO</option>
                          <option value="OK">OK (LUNAS)</option>
                        </select>
                      </td>

                      {/* MASUK STOK INVENTORI */}
                      <td className="border-r border-slate-200 p-1.5">
                        {isInv ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <div className="flex-1 min-w-[155px]">
                                <SearchableSelect
                                  value={row.bahanBakuId}
                                  onChange={(val) => handleBahanSelect(row, val)}
                                  options={options}
                                  placeholder={`Pilih bahan ${row.poTo === "BAR" ? "Bar" : "Kitchen"}...`}
                                  emptyText="Tidak ditemukan"
                                  className="h-8 text-xs bg-white"
                                />
                              </div>
                              {isAdmin && !row.bahanBakuId && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  title="Daftarkan bahan baku baru ke Master tanpa keluar halaman"
                                  className="h-8 px-2 text-[11px] font-semibold text-teal-800 border-teal-300 bg-teal-50/70 hover:bg-teal-100 shrink-0 cursor-pointer"
                                  onClick={() => openQuickCreateBahan(row)}
                                >
                                  <Plus className="h-3 w-3 mr-0.5" aria-hidden="true" />
                                  Baru
                                </Button>
                              )}
                              <div className="flex items-center gap-1 shrink-0">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  aria-label={`Qty masuk stok baris ${idx + 1}`}
                                  className="h-8 w-20 px-2 rounded border border-slate-200 bg-white text-right tabular-nums font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                                  value={row.qtyMasuk}
                                  disabled={!row.bahanBakuId}
                                  onChange={(e) =>
                                    updateRow(row.rowKey, { qtyMasuk: e.target.value, needsReview: false })
                                  }
                                />
                                <span className="text-[11px] font-medium text-slate-600 w-10 truncate">
                                  {bahan?.satuan ?? "-"}
                                </span>
                              </div>
                            </div>
                            {row.note && (
                              <p
                                className={cn(
                                  "text-[10px] leading-tight px-0.5",
                                  row.needsReview || !row.bahanBakuId
                                    ? "text-amber-800 font-semibold"
                                    : "text-slate-500"
                                )}
                              >
                                {row.note}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-white/80 border border-dashed border-amber-300/80">
                            {row.poTo === "STAFF_MEAL" ? (
                              <Utensils className="h-3.5 w-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                            ) : (
                              <Briefcase className="h-3.5 w-3.5 text-slate-600 shrink-0" aria-hidden="true" />
                            )}
                            <div className="min-w-0">
                              <p className="text-[11px] font-semibold text-slate-800 leading-tight">
                                Laporan Saja (Tidak Dihitung Stok)
                              </p>
                              <p className="text-[10px] text-slate-500 leading-tight">
                                {row.poTo === "STAFF_MEAL"
                                  ? "Barang habis di hari itu — masuk rekap biaya saja"
                                  : "Non-inventori — masuk rekap biaya operasional"}
                              </p>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* HAPUS BARIS */}
                      <td className="px-1.5 py-1 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-slate-400 hover:text-red-600 cursor-pointer"
                          aria-label={`Hapus baris ${idx + 1}`}
                          disabled={rows.length === 1}
                          onClick={() => setRows((prev) => prev.filter((x) => x.rowKey !== row.rowKey))}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        <datalist id="po-vendor-suggestions">
          {vendorSuggestions.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>

        {/* Sticky Bottom Action Bar */}
        <div className="p-3 sm:p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <PackageCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <b>{stats.selectedInvCount}</b> item BAR/KITCHEN masuk stok
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-900">
              <Utensils className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <b>{stats.selectedReportOnlyCount}</b> item Staff Meal/Operasional (laporan saja)
            </span>
            <span className="font-bold text-slate-900 tabular-nums">
              Total: {formatRupiah(stats.grandTotal)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 cursor-pointer"
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  makeBlankRow("STAFF_MEAL"),
                ])
              }
            >
              <Utensils className="h-3.5 w-3.5 mr-1.5 text-amber-700" aria-hidden="true" />
              + Baris Staff Meal
            </Button>
            <Button
              type="button"
              className="h-10 px-5 gap-2 bg-teal-700 hover:bg-teal-800 text-white font-semibold cursor-pointer"
              disabled={
                saveMutation.isPending ||
                stats.selectedInvCount + stats.selectedReportOnlyCount === 0
              }
              onClick={() => saveMutation.mutate()}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {saveMutation.isPending
                ? "Menyimpan..."
                : `Simpan Lembar (${formatNumber(stats.selectedInvCount + stats.selectedReportOnlyCount)} baris)`}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={resetConfirmOpen}
        onOpenChange={setResetConfirmOpen}
        title="Kosongkan Lembar Input?"
        description={`Semua ${rows.length} baris yang belum disimpan pada lembar ini akan dihapus.`}
        confirmLabel="Ya, Reset Lembar"
        onConfirm={() => {
          setRows([makeBlankRow("BAR")])
          setFileName("")
          setCatatan("")
          setErrorMsg(null)
          setResetConfirmOpen(false)
        }}
      />

      {/* Modal Tambah Bahan Baku Baru langsung dari Lembar Input */}
      <Dialog open={newBahanRowKey !== null} onOpenChange={(o) => !o && setNewBahanRowKey(null)}>
        <DialogContent className="max-w-md w-[calc(100vw-1.5rem)]">
          <DialogHeader>
            <DialogTitle>Tambah Bahan Baku Baru</DialogTitle>
            <DialogDescription className="text-xs">
              Daftarkan bahan baru ke Master lalu otomatis pasangkan ke baris ini (Stok Awal diset 0 agar tidak dobel dengan barang masuk hari ini).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-1">
            {newBahanErr && (
              <div role="alert" className="rounded-md bg-destructive/10 text-destructive text-xs p-2.5">
                {newBahanErr}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="quick-bahan-nama">Nama Bahan Baku</Label>
              <Input
                id="quick-bahan-nama"
                value={newBahanNama}
                onChange={(e) => setNewBahanNama(e.target.value)}
                placeholder="Contoh: SYRUP LYCHEE MONIN"
                className="h-10"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="quick-bahan-div">Divisi</Label>
                <select
                  id="quick-bahan-div"
                  value={newBahanDiv}
                  onChange={(e) => setNewBahanDiv(e.target.value as "bar" | "kitchen")}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="bar">Bar</option>
                  <option value="kitchen">Kitchen</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="quick-bahan-jenis">Kelompok Bahan</Label>
                <select
                  id="quick-bahan-jenis"
                  value={newBahanJenis}
                  onChange={(e) => setNewBahanJenis(e.target.value as "BAHAN_BAKU" | "BAHAN_PRODUKSI")}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="BAHAN_BAKU">Mentah &amp; Bumbu</option>
                  <option value="BAHAN_PRODUKSI">Porsian / Siap Masak</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="quick-bahan-satuan">Satuan Stok</Label>
                <Input
                  id="quick-bahan-satuan"
                  value={newBahanSatuan}
                  onChange={(e) => setNewBahanSatuan(e.target.value.toUpperCase())}
                  placeholder="GR / ML / PCS"
                  className="h-10 uppercase"
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {["GR", "ML", "PCS", "PACK", "EKOR"].map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setNewBahanSatuan(u)}
                      className={cn(
                        "px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer",
                        newBahanSatuan === u
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      )}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="quick-bahan-min">Minimum Stok (opsional)</Label>
                <Input
                  id="quick-bahan-min"
                  type="number"
                  min="0"
                  step="any"
                  value={newBahanMinStok}
                  onChange={(e) => setNewBahanMinStok(e.target.value)}
                  placeholder="Kosongkan jika tidak ada"
                  className="h-10"
                />
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setNewBahanRowKey(null)}
              disabled={createBahanMutation.isPending}
              className="cursor-pointer"
            >
              Batal
            </Button>
            <Button
              type="button"
              onClick={() => createBahanMutation.mutate()}
              disabled={createBahanMutation.isPending || !newBahanNama.trim() || !newBahanSatuan.trim()}
              className="cursor-pointer"
            >
              {createBahanMutation.isPending ? "Menyimpan..." : "Simpan & Pilih Bahan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
