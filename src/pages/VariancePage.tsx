import { useQuery } from "@tanstack/react-query"
import { Fragment, useState, useMemo, useRef } from "react"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PageHeader } from "@/components/common/PageHeader"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import {
  Scale,
  Upload,
  FileDown,
  CheckCircle2,
  TrendingDown,
  TrendingUp,
  CircleAlert,
  ChevronDown,
  AlertTriangle,
  Activity,
} from "lucide-react"
import * as XLSX from "xlsx-js-style"
import {
  readUploadFile,
  computeVariance,
  findBahanMatch,
  type DateGroup,
  type FileRow,
  type OpnameFormat,
  type SysItem,
  type VarianceCalc,
} from "@/lib/varianceCheck"
import { TRANSACTION_SOURCE_LABEL, OUT_REASON_LABEL, type BahanBaku, type TransactionSource, type OutReason } from "@/types/database"
import { cn, sanitizeExcelCell } from "@/lib/utils"

interface Ev {
  jenis: string
  qty: number
  sumber: string
  alasan_out: string | null
}

interface RowResult {
  fileRow: FileRow
  bahan?: BahanBaku
  calc: VarianceCalc
  events: Map<string, Ev[]>
  status: "ok" | "lebih" | "kurang" | "unknown"
  hasMovement: boolean
  movementSummary: string
}

const fmtDate = (iso: string) => {
  const p = iso.split("-")
  return `${p[2]}/${p[1]}/${p[0]}`
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""))

export function VariancePage() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState("")
  const [detectedFormat, setDetectedFormat] = useState<OpnameFormat | null>(null)
  const [dateGroups, setDateGroups] = useState<DateGroup[]>([])
  const [fileRows, setFileRows] = useState<FileRow[]>([])
  const [checkDate, setCheckDate] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | "diff" | "kurang" | "lebih" | "ok" | "unknown">("all")
  const [jenisFilter, setJenisFilter] = useState<"all" | "BAHAN_PRODUKSI" | "BAHAN_BAKU">("all")
  const [movementFilter, setMovementFilter] = useState<"all" | "moved" | "idle">("all")
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())

  const { data: bahanList, error: errBahan, refetch: refetchBahan } = useQuery({
    queryKey: ["bahan-baku-aktif-full"],
    queryFn: async () => {
      const { data, error } = await supabase.from("bahan_baku").select("*").eq("is_active", true).order("nama")
      if (error) throw error
      return data as BahanBaku[]
    },
  })

  const minDate = dateGroups[0]?.date ?? ""
  const maxDate = dateGroups[dateGroups.length - 1]?.date ?? ""

  const { data: varianceSysData, error: errDetails, refetch: refetchDetails } = useQuery({
    queryKey: ["variance-details", minDate, maxDate],
    enabled: Boolean(minDate && maxDate),
    queryFn: async () => {
      // Coba RPC 024 get_saldo_bahan_before_date agar hanya menarik transaksi dalam rentang [minDate, maxDate]
      const openRes = await (supabase as any).rpc("get_saldo_bahan_before_date", { p_date: minDate })
      if (!openRes.error) {
        const openingMap = new Map<string, number>(
          ((openRes.data ?? []) as { bahan_baku_id: string; saldo_sebelum: number }[]).map((x) => [
            x.bahan_baku_id,
            Number(x.saldo_sebelum ?? 0),
          ])
        )
        const rangeDetails = await fetchAllRows<any>((from, to) =>
          supabase
            .from("transaksi_detail")
            .select("id, bahan_baku_id, qty, transaksi!inner(tgl_transaksi, jenis, sumber, alasan_out, is_posted)")
            .eq("transaksi.is_posted", true)
            .gte("transaksi.tgl_transaksi", minDate)
            .lte("transaksi.tgl_transaksi", maxDate)
            .order("id", { ascending: true })
            .range(from, to)
        )
        return { openingMap, details: rangeDetails }
      }

      const msg = String(openRes.error.message ?? "")
      const missingFn =
        openRes.error.code === "PGRST202" ||
        openRes.error.code === "42883" ||
        msg.includes("get_saldo_bahan_before_date")
      if (!missingFn) throw openRes.error

      // Fallback kompatibel bila migrasi 024 belum dijalankan: batasi sampai maxDate saja
      const legacyDetails = await fetchAllRows<any>((from, to) =>
        supabase
          .from("transaksi_detail")
          .select("id, bahan_baku_id, qty, transaksi!inner(tgl_transaksi, jenis, sumber, alasan_out, is_posted)")
          .eq("transaksi.is_posted", true)
          .lte("transaksi.tgl_transaksi", maxDate)
          .order("id", { ascending: true })
          .range(from, to)
      )
      return { openingMap: null as Map<string, number> | null, details: legacyDetails }
    },
  })

  const details = varianceSysData?.details
  const openingMap = varianceSysData?.openingMap ?? null

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    setUploadError(null)
    setFileName(file.name)
    const res = await readUploadFile(file)
    if (res.error) {
      setUploadError(res.error)
      return
    }
    setDetectedFormat(res.format)
    setDateGroups(res.groups)
    setFileRows(res.rows)
    setCheckDate(res.groups[res.groups.length - 1].date)
    setStatusFilter("all")
    setJenisFilter("all")
    setMovementFilter("all")
    setExpanded(new Set())
  }

  const sysItems = useMemo(() => {
    const m = new Map<string, SysItem>()
    bahanList?.forEach((b) =>
      m.set(b.id, {
        stokAwal: openingMap ? (openingMap.get(b.id) ?? b.stok_awal ?? 0) : (b.stok_awal ?? 0),
        flows: new Map(),
      })
    )
    details?.forEach((d) => {
      const it = m.get(d.bahan_baku_id)
      if (!it) return
      const t = d.transaksi
      const f = it.flows.get(t.tgl_transaksi) ?? { in: 0, out: 0 }
      if (t.jenis === "IN") f.in += d.qty
      else f.out += d.qty
      it.flows.set(t.tgl_transaksi, f)
    })
    return m
  }, [bahanList, details, openingMap])

  const dates = useMemo(() => dateGroups.map((g) => g.date), [dateGroups])

  const eventsMap = useMemo(() => {
    const m = new Map<string, Map<string, Ev[]>>()
    details?.forEach((d) => {
      const t = d.transaksi
      let ev = m.get(d.bahan_baku_id)
      if (!ev) {
        ev = new Map()
        m.set(d.bahan_baku_id, ev)
      }
      let arr = ev.get(t.tgl_transaksi)
      if (!arr) {
        arr = []
        ev.set(t.tgl_transaksi, arr)
      }
      arr.push({ jenis: t.jenis, qty: d.qty, sumber: t.sumber, alasan_out: t.alasan_out })
    })
    return m
  }, [details])

  const rows: RowResult[] = useMemo(() => {
    if (!fileRows.length || !bahanList || !details) return []
    const barBahan = bahanList.filter((b) => b.division === "bar")
    return fileRows.map((fr) => {
      const bahan =
        detectedFormat === "opname_bar"
          ? findBahanMatch(fr.nama, barBahan) ?? findBahanMatch(fr.nama, bahanList)
          : findBahanMatch(fr.nama, bahanList)
      if (!bahan) {
        const hasManualMove = fr.cells.some(
          (c) => (!checkDate || c.date <= checkDate) && (c.mIn > 0 || c.mOut > 0)
        )
        return {
          fileRow: fr,
          calc: { tl: [], manualBal: 0, sistemBal: 0, variance: 0, firstDiv: null, flowEdited: false },
          events: new Map(),
          status: "unknown" as const,
          hasMovement: hasManualMove,
          movementSummary: hasManualMove ? "Ada IN/OUT manual" : "Tanpa transaksi IN/OUT",
        }
      }
      const sys = sysItems.get(bahan.id)
      const calc = computeVariance(fr, dates, sys, checkDate)
      const EPS = 0.0001
      const cleanVar = Math.abs(calc.variance) <= EPS ? 0 : calc.variance
      const status = cleanVar === 0 ? ("ok" as const) : cleanVar > 0 ? ("lebih" as const) : ("kurang" as const)
      let sumSIn = 0
      let sumSOut = 0
      let sumMIn = 0
      let sumMOut = 0
      for (const t of calc.tl) {
        sumSIn += t.sIn
        sumSOut += t.sOut
        sumMIn += t.mIn
        sumMOut += t.mOut
      }
      const hasMovement = sumSIn > EPS || sumSOut > EPS || sumMIn > EPS || sumMOut > EPS
      const movementSummary = hasMovement
        ? `Sistem (+${fmt(sumSIn)} / -${fmt(sumSOut)}) · Manual (+${fmt(sumMIn)} / -${fmt(sumMOut)})`
        : "Tidak ada transaksi IN maupun OUT pada rentang tanggal ini"
      return {
        fileRow: fr,
        bahan,
        calc: { ...calc, variance: cleanVar },
        events: eventsMap.get(bahan.id) ?? new Map(),
        status,
        hasMovement,
        movementSummary,
      }
    })
  }, [fileRows, bahanList, details, dates, sysItems, checkDate, eventsMap, detectedFormat])

  const counts = useMemo(() => {
    const c = { ok: 0, lebih: 0, kurang: 0, unknown: 0, moved: 0, idle: 0 }
    rows.forEach((r) => {
      c[r.status]++
      if (r.hasMovement) c.moved++
      else c.idle++
    })
    return c
  }, [rows])

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (jenisFilter !== "all" && r.bahan?.jenis !== jenisFilter) return false
      if (movementFilter === "moved" && !r.hasMovement) return false
      if (movementFilter === "idle" && r.hasMovement) return false
      if (statusFilter === "all") return true
      if (statusFilter === "diff") return r.status === "kurang" || r.status === "lebih"
      return r.status === statusFilter
    })
  }, [rows, statusFilter, jenisFilter, movementFilter])

  const toggle = (idx: number) => {
    setExpanded((prev) => {
      const n = new Set(prev)
      if (n.has(idx)) n.delete(idx)
      else n.add(idx)
      return n
    })
  }

  const exportExcel = () => {
    const wb = XLSX.utils.book_new()

    const STY = {
      pos: { fill: { fgColor: { rgb: "FFDDEBF7" } }, font: { color: { rgb: "FF1F4E78" }, bold: true } },
      neg: { fill: { fgColor: { rgb: "FFFFC7CE" } }, font: { color: { rgb: "FF9C0006" }, bold: true } },
      ok: { fill: { fgColor: { rgb: "FFC6EFCE" } }, font: { color: { rgb: "FF006100" }, bold: true } },
    }
    const enc = (r: number, c: number) => XLSX.utils.encode_cell({ r, c })
    const vStyle = (ws: any, r: number, c: number, v: number) => {
      const cell = ws[enc(r, c)]
      if (!cell) return
      if (Math.abs(v) <= 0.0001) cell.s = STY.ok
      else cell.s = v > 0 ? STY.pos : STY.neg
    }

    // Sheet 1: format rekap mutasi, 7 kolom per tanggal (IN MANUAL, OUT MANUAL, IN SISTEM, OUT SISTEM, SELISIH IN, SELISIH OUT, SELISIH STOK)
    const h1: (string | number)[] = ["NO", "ITEM (PORSI)", "STOC"]
    const h2: (string | number)[] = ["", "", ""]
    dateGroups.forEach((g) => {
      h1.push(fmtDate(g.date), "", "", "", "", "", "")
      h2.push("IN MANUAL", "OUT MANUAL", "IN SISTEM", "OUT SISTEM", "SELISIH IN", "SELISIH OUT", "SELISIH STOK")
    })
    const aoa1: (string | number)[][] = [h1, h2]
    const s1vals: { r: number; c: number; v: number }[][] = []
    rows.forEach((r, i) => {
      const row: (string | number)[] = [i + 1, sanitizeExcelCell(r.bahan?.nama ?? r.fileRow.nama), r.fileRow.stoc]
      const perDate: { r: number; c: number; v: number }[] = []
      const rowIdx = i + 2
      r.calc.tl.forEach((t, di) => {
        const base = 3 + di * 7
        row.push(t.mIn, t.mOut, t.sIn, t.sOut, t.mIn - t.sIn, t.mOut - t.sOut, t.varHari)
        perDate.push(
          { r: rowIdx, c: base + 4, v: t.mIn - t.sIn },
          { r: rowIdx, c: base + 5, v: t.mOut - t.sOut },
          { r: rowIdx, c: base + 6, v: t.varHari },
        )
      })
      aoa1.push(row)
      s1vals.push(perDate)
    })
    const ws1 = XLSX.utils.aoa_to_sheet(aoa1)
    const merges: any[] = [
      { s: { r: 0, c: 0 }, e: { r: 1, c: 0 } },
      { s: { r: 0, c: 1 }, e: { r: 1, c: 1 } },
      { s: { r: 0, c: 2 }, e: { r: 1, c: 2 } },
    ]
    dateGroups.forEach((_, idx) => {
      const base = 3 + idx * 7
      merges.push({ s: { r: 0, c: base }, e: { r: 0, c: base + 6 } })
    })
    ws1["!merges"] = merges
    ws1["!cols"] = [
      { wch: 5 },
      { wch: 30 },
      { wch: 10 },
      ...dateGroups.flatMap(() => Array(7).fill({ wch: 11 })),
    ]
    s1vals.forEach((perDate) => perDate.forEach((d) => vStyle(ws1, d.r, d.c, d.v)))
    XLSX.utils.book_append_sheet(wb, ws1, "mutasi manual vs sistem")

    // Sheet 2: variance detail per tanggal
    const aoa2: (string | number)[][] = [
      [
        "NO",
        "ITEM",
        "SATUAN",
        "TANGGAL",
        "IN MANUAL",
        "OUT MANUAL",
        "IN SISTEM",
        "OUT SISTEM",
        "SELISIH IN",
        "SELISIH OUT",
        "SELISIH STOK",
        "SALDO MANUAL",
        "SALDO SISTEM",
        "VARIANCE",
      ],
    ]
    const s2cells: { r: number; c: number; v: number }[] = []
    let no = 0
    rows.forEach((r) => {
      if (!r.bahan) return
      r.calc.tl.forEach((t) => {
        no++
        const rowIdx = no
        aoa2.push([
          no,
          sanitizeExcelCell(r.bahan!.nama),
          sanitizeExcelCell(r.bahan!.satuan),
          fmtDate(t.date),
          t.mIn,
          t.mOut,
          t.sIn,
          t.sOut,
          t.mIn - t.sIn,
          t.mOut - t.sOut,
          t.varHari,
          t.manualBal,
          t.sistemBal,
          t.varBal,
        ])
        s2cells.push(
          { r: rowIdx, c: 8, v: t.mIn - t.sIn },
          { r: rowIdx, c: 9, v: t.mOut - t.sOut },
          { r: rowIdx, c: 10, v: t.varHari },
          { r: rowIdx, c: 13, v: t.varBal },
        )
      })
    })
    const ws2 = XLSX.utils.aoa_to_sheet(aoa2)
    ws2["!cols"] = [
      { wch: 5 }, { wch: 30 }, { wch: 8 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
      { wch: 12 }, { wch: 12 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 12 }, { wch: 12 }, { wch: 10 },
    ]
    s2cells.forEach((d) => vStyle(ws2, d.r, d.c, d.v))
    XLSX.utils.book_append_sheet(wb, ws2, "variance detail")

    // Sheet 3: ringkasan per item
    const aoa3: (string | number)[][] = [
      ["NO", "ITEM", "SATUAN", "TGL CEK", "PERGERAKAN", "SALDO MANUAL", "SALDO SISTEM", "VARIANCE", "TGL AWAL SELISIH", "STATUS"],
    ]
    rows.forEach((r, i) => {
      aoa3.push([
        i + 1,
        sanitizeExcelCell(r.bahan?.nama ?? r.fileRow.nama),
        sanitizeExcelCell(r.bahan?.satuan ?? ""),
        checkDate ? fmtDate(checkDate) : "",
        r.hasMovement ? "ADA IN/OUT" : "TANPA IN/OUT",
        r.calc.manualBal,
        r.calc.sistemBal,
        r.calc.variance,
        r.calc.firstDiv ? fmtDate(r.calc.firstDiv) : "",
        r.status === "ok" ? "OK" : r.status === "lebih" ? "LEBIH" : r.status === "kurang" ? "KURANG" : "TIDAK DIKENALI",
      ])
    })
    const ws3 = XLSX.utils.aoa_to_sheet(aoa3)
    ws3["!cols"] = [
      { wch: 5 }, { wch: 30 }, { wch: 8 }, { wch: 12 }, { wch: 15 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 16 }, { wch: 16 },
    ]
    const MOVE_STY = {
      moved: { fill: { fgColor: { rgb: "FFE0E7FF" } }, font: { color: { rgb: "FF3730A3" }, bold: true } },
      idle: { fill: { fgColor: { rgb: "FFF1F5F9" } }, font: { color: { rgb: "FF64748B" } } },
    }
    rows.forEach((r, i) => {
      const rowIdx = i + 1
      const moveCell = ws3[enc(rowIdx, 4)]
      if (moveCell) moveCell.s = r.hasMovement ? MOVE_STY.moved : MOVE_STY.idle
      vStyle(ws3, rowIdx, 7, r.calc.variance)
      const statusCell = ws3[enc(rowIdx, 9)]
      if (statusCell) {
        if (r.status === "ok") statusCell.s = STY.ok
        else if (r.status === "lebih") statusCell.s = STY.pos
        else if (r.status === "kurang") statusCell.s = STY.neg
      }
    })
    XLSX.utils.book_append_sheet(wb, ws3, "ringkasan")

    XLSX.writeFile(wb, `cek_variance${checkDate ? `_${checkDate}` : ""}.xlsx`)
  }

  const statusBadge = (r: RowResult) => {
    if (r.status === "unknown")
      return (
        <Badge variant="outline" className="text-[10px] gap-1">
          <CircleAlert className="h-3 w-3" /> Tidak Dikenali
        </Badge>
      )
    if (r.status === "ok")
      return (
        <Badge className="text-[10px] gap-1 bg-emerald-600">
          <CheckCircle2 className="h-3 w-3" /> OK
        </Badge>
      )
    if (r.status === "lebih")
      return (
        <Badge className="text-[10px] gap-1 bg-sky-600">
          <TrendingUp className="h-3 w-3" /> Lebih
        </Badge>
      )
    return (
      <Badge className="text-[10px] gap-1 bg-rose-600">
        <TrendingDown className="h-3 w-3" /> Kurang
      </Badge>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Scale}
        title="Cek Selisih Stok (Variance)"
        description="Bandingkan arus & saldo fisik (file opname) vs sistem per tanggal"
      />

      {(errBahan || errDetails) && (
        <QueryErrorState
          title="Gagal memuat data stok sistem"
          error={errBahan || errDetails}
          onRetry={() => {
            refetchBahan()
            refetchDetails()
          }}
        />
      )}

      {uploadError && (
        <div role="alert" className="bg-destructive/10 text-destructive rounded-lg p-3.5 text-sm flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{uploadError}</span>
        </div>
      )}

      <Card>
        <CardContent className="p-4 sm:p-5 space-y-4">
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleUpload} />
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => fileRef.current?.click()} className="gap-2">
              <Upload className="h-4 w-4" /> Upload File Opname
            </Button>
            {fileName && <span className="text-sm text-muted-foreground truncate">{fileName}</span>}
            {detectedFormat && (
              <Badge variant="secondary" className="text-[11px]">
                {detectedFormat === "opname_bar" ? "Format: Opname Bar (S-A / IN / OUT / BLC)" : "Format: Rekap Mutasi"}
              </Badge>
            )}
            {rows.length > 0 && (
              <Button variant="outline" onClick={exportExcel} className="gap-2 ml-auto">
                <FileDown className="h-4 w-4" /> Export Hasil
              </Button>
            )}
          </div>

          {dateGroups.length > 0 && (
            <div className="flex flex-wrap items-end gap-4">
              <div className="space-y-1.5 w-44">
                <Label className="text-xs">Tanggal ringkasan</Label>
                <Select value={checkDate} onValueChange={setCheckDate}>
                  <SelectTrigger className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {dateGroups.map((g) => (
                      <SelectItem key={g.date} value={g.date}>
                        {fmtDate(g.date)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 w-48">
                <Label className="text-xs">Kelompok Bahan</Label>
                <Select
                  value={jenisFilter}
                  onValueChange={(v) => {
                    setJenisFilter(v as any)
                    setExpanded(new Set())
                  }}
                >
                  <SelectTrigger className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua Jenis</SelectItem>
                    <SelectItem value="BAHAN_PRODUKSI">Porsian / Siap Masak</SelectItem>
                    <SelectItem value="BAHAN_BAKU">Mentah &amp; Bumbu</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 w-52">
                <Label className="text-xs">Pergerakan IN / OUT</Label>
                <Select
                  value={movementFilter}
                  onValueChange={(v) => {
                    setMovementFilter(v as any)
                    setExpanded(new Set())
                  }}
                >
                  <SelectTrigger className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua ({rows.length})</SelectItem>
                    <SelectItem value="moved">Ada Pergerakan ({counts.moved})</SelectItem>
                    <SelectItem value="idle">Tanpa IN/OUT ({counts.idle})</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="text-xs text-muted-foreground pb-2">
                Rentang cek:{" "}
                {dateGroups.length > 0
                  ? `${fmtDate(dateGroups[0].date)} – ${fmtDate(dateGroups[dateGroups.length - 1].date)}`
                  : "-"}
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            Mendukung format <b>export Rekap Mutasi</b> (<code>IN / OUT / Balance</code>) maupun <b>Form Opname Bar</b>{" "}
            (<code>S-A / IN / OUT / BLC</code> dengan tanggal di baris <code>TGL :</code> di-merge 4 kolom). Isi kolom{" "}
            <b>Balance / BLC</b> dengan hitungan fisik, atau isi <b>IN/OUT</b> sesuai arus fisik.
          </p>

          {rows.length > 0 && (
            <div className="flex flex-wrap gap-2 text-xs" role="group" aria-label="Filter status selisih">
              {(
                [
                  { key: "all", label: `Semua (${rows.length})`, icon: null },
                  { key: "diff", label: `Hanya Selisih (${counts.kurang + counts.lebih})`, icon: AlertTriangle, color: "text-amber-600" },
                  { key: "kurang", label: `Kurang (${counts.kurang})`, icon: TrendingDown, color: "text-rose-600" },
                  { key: "lebih", label: `Lebih (${counts.lebih})`, icon: TrendingUp, color: "text-sky-600" },
                  { key: "ok", label: `Cocok / OK (${counts.ok})`, icon: CheckCircle2, color: "text-emerald-600" },
                  ...(counts.unknown > 0
                    ? [{ key: "unknown" as const, label: `Tidak dikenali (${counts.unknown})`, icon: CircleAlert, color: "text-slate-600" }]
                    : []),
                ] as const
              ).map((chip) => {
                const IconComp = chip.icon
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => {
                      setStatusFilter(chip.key)
                      setExpanded(new Set())
                    }}
                    className={cn(
                      "h-8 px-3 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer",
                      statusFilter === chip.key
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-white text-foreground border-border hover:bg-muted"
                    )}
                  >
                    {IconComp && (
                      <IconComp
                        className={cn("h-3.5 w-3.5", statusFilter === chip.key ? "text-primary-foreground" : chip.color)}
                        aria-hidden="true"
                      />
                    )}
                    {chip.label}
                  </button>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {rows.length > 0 && (
        <>
        {/* Mobile Card View (< lg) */}
        <div className="lg:hidden space-y-2.5">
          {filteredRows.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                Tidak ada item pada filter status ini.
              </CardContent>
            </Card>
          ) : (
            filteredRows.map((r, idx) => (
              <Card
                key={idx}
                className={cn(
                  r.hasMovement
                    ? "border-l-4 border-l-indigo-500"
                    : "opacity-80 bg-slate-50/50"
                )}
              >
                <CardContent className="p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-semibold text-sm leading-snug">{r.bahan?.nama ?? r.fileRow.nama}</p>
                        {r.hasMovement ? (
                          <Badge
                            variant="outline"
                            title={r.movementSummary}
                            className="text-[10px] h-4 px-1.5 bg-indigo-50 text-indigo-800 border-indigo-200 gap-0.5"
                          >
                            <Activity className="h-2.5 w-2.5" aria-hidden="true" />
                            Ada IN/OUT
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            title={r.movementSummary}
                            className="text-[10px] h-4 px-1.5 bg-slate-100 text-slate-500 border-slate-200"
                          >
                            Tanpa IN/OUT
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {r.bahan ? `${r.bahan.division === "kitchen" ? "Kitchen" : "Bar"} · ${r.bahan.satuan}` : "Tidak cocok dengan master"}
                      </p>
                    </div>
                    {statusBadge(r)}
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-md bg-muted/40 p-2 text-xs tabular-nums">
                    <div>
                      <p className="text-[10px] text-muted-foreground">Fisik</p>
                      <p className="font-semibold">{fmt(r.calc.manualBal)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">Sistem</p>
                      <p className="font-semibold">{fmt(r.calc.sistemBal)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-muted-foreground">Selisih</p>
                      <p
                        className={cn(
                          "font-bold",
                          r.calc.variance === 0
                            ? "text-emerald-600"
                            : r.calc.variance > 0
                              ? "text-sky-600"
                              : "text-rose-600"
                        )}
                      >
                        {r.calc.variance > 0 ? `+${fmt(r.calc.variance)}` : fmt(r.calc.variance)}
                      </p>
                    </div>
                  </div>
                  {r.calc.firstDiv && (
                    <p className="text-[11px] text-muted-foreground">
                      Mulai selisih: <b className="text-foreground">{fmtDate(r.calc.firstDiv)}</b>
                    </p>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <Card className="hidden lg:block">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="p-2 w-11"></th>
                    <th className="p-3 text-center font-medium">NO</th>
                    <th className="p-3 text-left font-medium">ITEM</th>
                    <th className="p-3 text-center font-medium">SATUAN</th>
                    <th className="p-3 text-center font-medium">SALDO FISIK</th>
                    <th className="p-3 text-center font-medium">SALDO SISTEM</th>
                    <th className="p-3 text-center font-medium">SELISIH</th>
                    <th className="p-3 text-center font-medium">TGL AWAL SELISIH</th>
                    <th className="p-3 text-center font-medium">STATUS</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-muted-foreground">
                        Tidak ada item pada filter status ini.
                      </td>
                    </tr>
                  ) : filteredRows.map((r, idx) => {
                    const open = expanded.has(idx) && !!r.bahan
                    return (
                      <Fragment key={idx}>
                        <tr
                          className={cn(
                            "border-b hover:bg-muted/30",
                            open && "bg-muted/30",
                            r.hasMovement
                              ? "border-l-4 border-l-indigo-500"
                              : "bg-slate-50/40 text-muted-foreground"
                          )}
                        >
                          <td className="p-1 text-center">
                            {r.bahan && (
                              <button
                                onClick={() => toggle(idx)}
                                className="h-11 w-11 inline-flex items-center justify-center rounded-md hover:bg-muted"
                                aria-label="Detail per tanggal"
                              >
                                <ChevronDown className={"h-4 w-4 transition-transform " + (open ? "rotate-180" : "")} />
                              </button>
                            )}
                          </td>
                          <td className="p-3 text-center text-muted-foreground">{idx + 1}</td>
                          <td className="p-3 font-medium">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={r.hasMovement ? "text-foreground font-semibold" : "text-muted-foreground"}>
                                {r.bahan?.nama ?? r.fileRow.nama}
                              </span>
                              {r.bahan && (
                                <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                  {r.bahan.division === "kitchen" ? "Kitchen" : "Bar"}
                                </Badge>
                              )}
                              {r.hasMovement ? (
                                <Badge
                                  variant="outline"
                                  title={r.movementSummary}
                                  className="text-[10px] h-5 px-1.5 bg-indigo-50 text-indigo-800 border-indigo-200 gap-1"
                                >
                                  <Activity className="h-3 w-3" aria-hidden="true" />
                                  Ada IN/OUT
                                </Badge>
                              ) : (
                                <Badge
                                  variant="outline"
                                  title={r.movementSummary}
                                  className="text-[10px] h-5 px-1.5 bg-slate-100 text-slate-500 border-slate-200"
                                >
                                  Tanpa IN/OUT
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="p-3 text-center text-muted-foreground">{r.bahan?.satuan ?? "-"}</td>
                          <td className="p-3 text-center tabular-nums">{fmt(r.calc.manualBal)}</td>
                          <td className="p-3 text-center tabular-nums">{fmt(r.calc.sistemBal)}</td>
                          <td
                            className={
                              "p-3 text-center font-semibold tabular-nums " +
                              (r.calc.variance === 0
                                ? "text-emerald-600"
                                : r.calc.variance > 0
                                  ? "text-sky-600"
                                  : "text-rose-600")
                            }
                          >
                            {r.calc.variance > 0 ? `+${fmt(r.calc.variance)}` : fmt(r.calc.variance)}
                          </td>
                          <td className="p-3 text-center text-xs">{r.calc.firstDiv ? fmtDate(r.calc.firstDiv) : "-"}</td>
                          <td className="p-3 text-center">{statusBadge(r)}</td>
                        </tr>
                        {open && (
                          <tr className="border-b bg-muted/20">
                            <td colSpan={9} className="p-4">
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-muted-foreground">
                                      <th className="p-2 text-left" rowSpan={2}>Tanggal</th>
                                      <th className="p-2 text-center border-l" colSpan={2}>IN</th>
                                      <th className="p-2 text-center border-l" colSpan={2}>OUT</th>
                                      <th className="p-2 text-center border-l text-sky-600" colSpan={3}>Selisih</th>
                                      <th className="p-2 text-center border-l" colSpan={2}>Balance</th>
                                      <th className="p-2 text-right border-l" rowSpan={2}>Variance</th>
                                    </tr>
                                    <tr className="text-muted-foreground">
                                      <th className="p-2 text-right border-l">Sistem</th>
                                      <th className="p-2 text-right">Manual</th>
                                      <th className="p-2 text-right border-l">Sistem</th>
                                      <th className="p-2 text-right">Manual</th>
                                      <th className="p-2 text-right border-l">IN</th>
                                      <th className="p-2 text-right">OUT</th>
                                      <th className="p-2 text-right">STOK</th>
                                      <th className="p-2 text-right border-l">Sistem</th>
                                      <th className="p-2 text-right">Manual</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {r.calc.tl.map((t) => {
                                      const inDiff = t.sIn !== t.mIn
                                      const outDiff = t.sOut !== t.mOut
                                      const balDiff = t.varBal !== 0
                                      const sInDiff = t.mIn - t.sIn !== 0
                                      const sOutDiff = t.mOut - t.sOut !== 0
                                      const sStokDiff = t.varHari !== 0
                                      return (
                                        <tr key={t.date} className={t.isCount || balDiff ? "font-medium" : ""}>
                                          <td className="p-2 whitespace-nowrap">
                                            {fmtDate(t.date)}
                                            {t.isCount && (
                                              <Badge className="ml-2 text-[10px] px-1.5 py-0 bg-violet-600">fisik</Badge>
                                            )}
                                          </td>
                                          <td className={"p-2 text-right tabular-nums border-l " + (inDiff ? "text-rose-600 font-semibold" : "")}>
                                            {t.sIn > 0 ? fmt(t.sIn) : "-"}
                                          </td>
                                          <td className={"p-2 text-right tabular-nums " + (inDiff ? "text-rose-600 font-semibold" : "")}>
                                            {t.mIn > 0 ? fmt(t.mIn) : "-"}
                                          </td>
                                          <td className={"p-2 text-right tabular-nums border-l " + (outDiff ? "text-rose-600 font-semibold" : "")}>
                                            {t.sOut > 0 ? fmt(t.sOut) : "-"}
                                          </td>
                                          <td className={"p-2 text-right tabular-nums " + (outDiff ? "text-rose-600 font-semibold" : "")}>
                                            {t.mOut > 0 ? fmt(t.mOut) : "-"}
                                          </td>
                                          <td
                                            className={
                                              "p-2 text-right tabular-nums border-l " +
                                              (sInDiff
                                                ? t.mIn - t.sIn > 0
                                                  ? "bg-sky-500/20 text-sky-700 font-semibold"
                                                  : "bg-rose-500/20 text-rose-700 font-semibold"
                                                : "")
                                            }
                                          >
                                            {t.mIn - t.sIn !== 0 ? (t.mIn - t.sIn > 0 ? `+${fmt(t.mIn - t.sIn)}` : fmt(t.mIn - t.sIn)) : "-"}
                                          </td>
                                          <td
                                            className={
                                              "p-2 text-right tabular-nums " +
                                              (sOutDiff
                                                ? t.mOut - t.sOut > 0
                                                  ? "bg-sky-500/20 text-sky-700 font-semibold"
                                                  : "bg-rose-500/20 text-rose-700 font-semibold"
                                                : "")
                                            }
                                          >
                                            {t.mOut - t.sOut !== 0 ? (t.mOut - t.sOut > 0 ? `+${fmt(t.mOut - t.sOut)}` : fmt(t.mOut - t.sOut)) : "-"}
                                          </td>
                                          <td
                                            className={
                                              "p-2 text-right tabular-nums " +
                                              (sStokDiff
                                                ? t.varHari > 0
                                                  ? "bg-sky-500/20 text-sky-700 font-semibold"
                                                  : "bg-rose-500/20 text-rose-700 font-semibold"
                                                : "")
                                            }
                                          >
                                            {t.varHari !== 0 ? (t.varHari > 0 ? `+${fmt(t.varHari)}` : fmt(t.varHari)) : "-"}
                                          </td>
                                          <td className={"p-2 text-right tabular-nums border-l " + (balDiff ? "text-rose-600 font-semibold" : "")}>
                                            {fmt(t.sistemBal)}
                                          </td>
                                          <td className={"p-2 text-right tabular-nums " + (balDiff ? "text-rose-600 font-semibold" : "")}>
                                            {fmt(t.manualBal)}
                                          </td>
                                          <td
                                            className={
                                              "p-2 text-right tabular-nums border-l font-semibold " +
                                              (t.varBal === 0
                                                ? "text-emerald-600"
                                                : t.varBal > 0
                                                  ? "bg-sky-500/20 text-sky-700"
                                                  : "bg-rose-500/20 text-rose-700")
                                            }
                                          >
                                            {t.varBal > 0 ? `+${fmt(t.varBal)}` : fmt(t.varBal)}
                                          </td>
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                </table>
                              </div>
                              <p className="mt-2 text-[11px] text-muted-foreground">
                                <b>Sistem</b> = hitungan dari transaksi posted di database. <b>Manual</b> = angka di file opname (IN/OUT arus fisik, atau Balance = hitungan fisik). Merah = beda.
                              </p>
                              {r.calc.firstDiv && (
                                <div className="mt-3 text-xs space-y-1">
                                  <p className="font-medium">Transaksi sistem pada {fmtDate(r.calc.firstDiv)}:</p>
                                  {(r.events.get(r.calc.firstDiv) ?? []).length === 0 ? (
                                    <p className="text-muted-foreground">
                                      Tidak ada transaksi tercatat pada tanggal ini — selisih mungkin dari transaksi yang tidak tercatat.
                                    </p>
                                  ) : (
                                    <ul className="list-disc list-inside text-muted-foreground">
                                      {(r.events.get(r.calc.firstDiv) ?? []).map((e, i) => (
                                        <li key={i}>
                                          {e.jenis === "IN" ? "Masuk" : "Keluar"} {fmt(e.qty)} (
                                          {TRANSACTION_SOURCE_LABEL[e.sumber as TransactionSource] ?? e.sumber}
                                          {e.alasan_out ? `, ${OUT_REASON_LABEL[e.alasan_out as OutReason] ?? e.alasan_out}` : ""})
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                  {(() => {
                                    const target = Math.abs(r.calc.tl.find((t) => t.date === r.calc.firstDiv)?.varBal ?? 0)
                                    const cands: (Ev & { date: string })[] = []
                                    r.events.forEach((arr, d) => {
                                      if (d > r.calc.firstDiv!) return
                                      arr.forEach((e) => {
                                        if (Math.abs(e.qty - target) < 0.001) cands.push({ ...e, date: d })
                                      })
                                    })
                                    if (!cands.length || target === 0) return null
                                    return (
                                      <p className="text-muted-foreground">
                                        <span className="font-medium text-foreground">Kandidat penyebab</span> (qty sama dengan selisih{" "}
                                        {fmt(target)}):{" "}
                                        {cands
                                          .slice(0, 6)
                                          .map((e) => `${e.jenis === "IN" ? "Masuk" : "Keluar"} ${fmt(e.qty)} @ ${fmtDate(e.date)} (${TRANSACTION_SOURCE_LABEL[e.sumber as TransactionSource] ?? e.sumber})`)
                                          .join("; ")}
                                      </p>
                                    )
                                  })()}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
        </>
      )}
    </div>
  )
}
