import { useQuery } from "@tanstack/react-query"
import { useState, useMemo, useEffect, useRef, Fragment } from "react"
import { supabase, fetchAllRows } from "@/lib/supabase"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { PageHeader } from "@/components/common/PageHeader"
import { QueryErrorState } from "@/components/common/QueryErrorState"
import * as XLSX from "xlsx-js-style"
import { FileDown, Calendar, Search, Printer } from "lucide-react"
import { today, daysAgo, cn, sanitizeExcelCell } from "@/lib/utils"
import {
  buildKitchenTemplateSections,
  exportKitchenPrintableExcel,
  type KitchenMutasiRowData,
} from "@/lib/kitchenMutasiTemplate"

type RowMutasi = KitchenMutasiRowData

export function RekapMutasiPage() {
  const [dateFrom, setDateFrom] = useState(() => daysAgo(7))
  const [dateTo, setDateTo] = useState(today)
  const [division, setDivision] = useState("all")
  const [jenis, setJenis] = useState<"all" | "BAHAN_PRODUKSI" | "BAHAN_BAKU">("all")
  const [kitchenLayout, setKitchenLayout] = useState<"cetak" | "standar">("cetak")
  const [search, setSearch] = useState("")

  const { data: rows, isLoading, error: loadError, refetch } = useQuery({
    queryKey: ["rekap-mutasi", dateFrom, dateTo, division],
    enabled: Boolean(dateFrom && dateTo),
    queryFn: async (): Promise<RowMutasi[]> => {
      let bq = supabase
        .from("bahan_baku")
        .select("id, nama, satuan, stok_awal, division, jenis")
        .eq("is_active", true)
        .order("nama")
      if (division !== "all") bq = bq.eq("division", division)

      const [bahanRes, openRes] = await Promise.all([
        bq,
        (supabase as any).rpc("get_saldo_bahan_before_date", { p_date: dateFrom }),
      ])
      if (bahanRes.error) throw bahanRes.error

      let openingMap: Map<string, number> | null = null
      let allDetails: any[] = []

      if (!openRes.error) {
        openingMap = new Map<string, number>(
          ((openRes.data ?? []) as { bahan_baku_id: string; saldo_sebelum: number }[]).map((x) => [
            x.bahan_baku_id,
            Number(x.saldo_sebelum ?? 0),
          ])
        )
        allDetails = await fetchAllRows<any>((from, to) =>
          supabase
            .from("transaksi_detail")
            .select("id, bahan_baku_id, qty, transaksi!inner(tgl_transaksi, jenis, is_posted)")
            .eq("transaksi.is_posted", true)
            .gte("transaksi.tgl_transaksi", dateFrom)
            .lte("transaksi.tgl_transaksi", dateTo)
            .order("id", { ascending: true })
            .range(from, to)
        )
      } else {
        const msg = String(openRes.error.message ?? "")
        const missingFn =
          openRes.error.code === "PGRST202" ||
          openRes.error.code === "42883" ||
          msg.includes("get_saldo_bahan_before_date")
        if (!missingFn) throw openRes.error

        allDetails = await fetchAllRows<any>((from, to) =>
          supabase
            .from("transaksi_detail")
            .select("id, bahan_baku_id, qty, transaksi!inner(tgl_transaksi, jenis, is_posted)")
            .eq("transaksi.is_posted", true)
            .lte("transaksi.tgl_transaksi", dateTo)
            .order("id", { ascending: true })
            .range(from, to)
        )
      }

      const result: RowMutasi[] = (bahanRes.data ?? []).map((b: any) => ({
        id: b.id,
        nama: b.nama,
        satuan: b.satuan ?? "",
        division: b.division ?? "bar",
        jenis: (b.jenis === "BAHAN_PRODUKSI" ? "BAHAN_PRODUKSI" : "BAHAN_BAKU") as "BAHAN_BAKU" | "BAHAN_PRODUKSI",
        saldoAwal: openingMap ? (openingMap.get(b.id) ?? Number(b.stok_awal ?? 0)) : Number(b.stok_awal ?? 0),
        saldoAkhir: 0,
        cells: {},
      }))
      const byId = new Map(result.map((r) => [r.id, r]))

      allDetails.forEach((d: any) => {
        const row = byId.get(d.bahan_baku_id)
        if (!row) return
        const tgl = d.transaksi.tgl_transaksi
        const qty = Number(d.qty ?? 0)
        const isIn = d.transaksi.jenis === "IN"
        if (tgl < dateFrom) {
          row.saldoAwal += isIn ? qty : -qty
        } else if (tgl <= dateTo) {
          const c = (row.cells[tgl] ??= { in: 0, out: 0 })
          if (isIn) c.in += qty
          else c.out += qty
        }
      })

      result.forEach((r) => {
        r.saldoAkhir = r.saldoAwal
        for (const c of Object.values(r.cells)) r.saldoAkhir += c.in - c.out
      })

      return result
    },
  })

  const dates = useMemo(() => {
    if (!dateFrom || !dateTo || dateFrom > dateTo) return []
    const arr: string[] = []
    const start = new Date(`${dateFrom}T00:00:00Z`)
    const end = new Date(`${dateTo}T00:00:00Z`)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return []
    const maxDays = 366
    for (let d = new Date(start); d <= end && arr.length < maxDays; d.setUTCDate(d.getUTCDate() + 1)) {
      arr.push(d.toISOString().split("T")[0])
    }
    return arr
  }, [dateFrom, dateTo])

  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""))
  const fmtDate = (iso: string) => {
    const p = iso.split("-")
    return `${p[2]}/${p[1]}/${p[0]}`
  }

  const isKitchenPrintMode = division === "kitchen" && kitchenLayout === "cetak"

  // Dual scrollbar: sinkron atas <-> bawah
  const topScrollRef = useRef<HTMLDivElement>(null)
  const bottomScrollRef = useRef<HTMLDivElement>(null)
  const [spacerW, setSpacerW] = useState(1)
  useEffect(() => {
    const el = bottomScrollRef.current
    if (el) setSpacerW(el.scrollWidth)
  }, [rows, dates, isLoading, isKitchenPrintMode, search])

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = rows ?? []
    return list.filter((r) => {
      if (jenis !== "all" && r.jenis !== jenis) return false
      if (q && !r.nama.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, search, jenis])

  const kitchenTemplateData = useMemo(() => {
    if (!isKitchenPrintMode) return null
    const built = buildKitchenTemplateSections(rows ?? [])
    const q = search.trim().toLowerCase()
    const sections = built.sections.map((sec) => ({
      ...sec,
      slots: q
        ? sec.slots.filter((s) => (s.row?.nama ?? s.templateName).toLowerCase().includes(q))
        : sec.slots,
    }))
    return { ...built, sections }
  }, [isKitchenPrintMode, rows, search])

  const exportStandardExcel = () => {
    const aoa: (string | number)[][] = []

    const row1: (string | number)[] = ["NO", "ITEM (PORSI)", "STOK AWAL"]
    const row2: (string | number)[] = ["", "", ""]
    dates.forEach((d) => {
      row1.push(fmtDate(d), "", "")
      row2.push("IN", "OUT", "Balance")
    })
    aoa.push(row1, row2)

    filteredRows.forEach((r, idx) => {
      let running = r.saldoAwal
      const dataRow: (string | number)[] = [idx + 1, sanitizeExcelCell(r.nama), r.saldoAwal]
      dates.forEach((d) => {
        const c = r.cells[d]
        const inn = c?.in ?? 0
        const out = c?.out ?? 0
        running = running + inn - out
        dataRow.push(inn > 0 ? fmt(inn) : "", out > 0 ? fmt(out) : "", fmt(running))
      })
      aoa.push(dataRow)
    })

    const ws = XLSX.utils.aoa_to_sheet(aoa)
    const merges: { s: { r: number; c: number }; e: { r: number; c: number } }[] = [
      { s: { r: 0, c: 0 }, e: { r: 1, c: 0 } },
      { s: { r: 0, c: 1 }, e: { r: 1, c: 1 } },
      { s: { r: 0, c: 2 }, e: { r: 1, c: 2 } },
    ]
    dates.forEach((_, i) => {
      const start = 3 + i * 3
      merges.push({ s: { r: 0, c: start }, e: { r: 0, c: start + 2 } })
    })
    ws["!merges"] = merges
    ws["!cols"] = [{ wch: 5 }, { wch: 30 }, { wch: 12 }, ...dates.flatMap(() => [{ wch: 8 }, { wch: 8 }, { wch: 10 }])]

    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "stok_opname")
    XLSX.writeFile(wb, `rekap_mutasi_${dateFrom}_${dateTo}.xlsx`)
  }

  const handleExport = () => {
    if (isKitchenPrintMode) {
      exportKitchenPrintableExcel(rows ?? [], dates, dateFrom, dateTo)
    } else {
      exportStandardExcel()
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Calendar}
        title="Rekap Mutasi Bahan"
        description="Matriks IN/OUT dan saldo bahan per tanggal (mendukung Format Cetak Kitchen 70 Porsi + 6 Utuh)"
      />

      {loadError && (
        <QueryErrorState title="Gagal memuat Rekap Mutasi" error={loadError} onRetry={() => refetch()} />
      )}

      <Card>
        <CardContent className="p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap gap-3 items-end">
            <div className="space-y-1.5">
              <Label className="text-xs">Dari</Label>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-10" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Sampai</Label>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-10" />
            </div>
            <div className="space-y-1.5 w-36">
              <Label className="text-xs">Divisi</Label>
              <Select
                value={division}
                onValueChange={(v) => {
                  setDivision(v)
                  if (v === "kitchen") setKitchenLayout("cetak")
                }}
              >
                <SelectTrigger className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua</SelectItem>
                  <SelectItem value="bar">Bar</SelectItem>
                  <SelectItem value="kitchen">Kitchen</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {!isKitchenPrintMode && (
              <div className="space-y-1.5 w-48">
                <Label className="text-xs">Kelompok Bahan</Label>
                <Select value={jenis} onValueChange={(v) => setJenis(v as any)}>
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
            )}

            <div className="space-y-1.5 flex-1 min-w-[180px]">
              <Label className="text-xs">Cari Bahan</Label>
              <div className="relative">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-3 pointer-events-none" aria-hidden="true" />
                <Input
                  type="search"
                  placeholder="Cari nama bahan..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-10 pl-9"
                />
              </div>
            </div>

            <Button
              onClick={handleExport}
              disabled={isKitchenPrintMode ? isLoading : filteredRows.length === 0}
              className="ml-auto gap-2 h-10 cursor-pointer"
            >
              {isKitchenPrintMode ? (
                <>
                  <Printer className="h-4 w-4" aria-hidden="true" /> Export Cetak Kitchen (.xlsx)
                </>
              ) : (
                <>
                  <FileDown className="h-4 w-4" aria-hidden="true" /> Export Excel (.xlsx)
                </>
              )}
            </Button>
          </div>

          {/* Toggle Format khusus Kitchen */}
          {division === "kitchen" && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-xs">
              <div className="inline-flex rounded-lg border bg-slate-100 p-0.5 gap-0.5">
                <button
                  type="button"
                  onClick={() => setKitchenLayout("cetak")}
                  className={cn(
                    "px-3 h-8 rounded-md font-semibold transition-colors cursor-pointer",
                    kitchenLayout === "cetak"
                      ? "bg-white text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  Format Cetak Kitchen (70 Porsi + 6 Utuh)
                </button>
                <button
                  type="button"
                  onClick={() => setKitchenLayout("standar")}
                  className={cn(
                    "px-3 h-8 rounded-md font-semibold transition-colors cursor-pointer",
                    kitchenLayout === "standar"
                      ? "bg-white text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  Daftar Standar (Semua / Bumbu Mentah)
                </button>
              </div>
              {isKitchenPrintMode && kitchenTemplateData && (
                <span className="text-muted-foreground">
                  Sheet 1 Excel: <strong>70 Porsi + 6 Utuh</strong> sesuai urutan cetak ·{" "}
                  {kitchenTemplateData.bumbuRows.length > 0 && (
                    <>Sheet tambahan: <strong>{kitchenTemplateData.bumbuRows.length} Mentah &amp; Bumbu</strong></>
                  )}
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Scrollbar horizontal di atas (desktop) */}
      <div
        className="hidden lg:block overflow-x-auto"
        ref={topScrollRef}
        onScroll={(e) => {
          if (bottomScrollRef.current) bottomScrollRef.current.scrollLeft = e.currentTarget.scrollLeft
        }}
        aria-hidden="true"
      >
        <div style={{ width: spacerW, height: 1 }} />
      </div>

      {/* DESKTOP TABLE */}
      <Card className="hidden lg:block">
        <CardContent className="p-0">
          <div
            ref={bottomScrollRef}
            className="overflow-x-auto"
            onScroll={(e) => {
              if (topScrollRef.current) topScrollRef.current.scrollLeft = e.currentTarget.scrollLeft
            }}
          >
            {isKitchenPrintMode && kitchenTemplateData ? (
              <table className="w-full text-sm">
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td className="text-center py-8 text-muted-foreground">Memuat data mutasi Kitchen...</td>
                    </tr>
                  ) : (
                    kitchenTemplateData.sections.map((section) => (
                      <Fragment key={section.key}>
                        {/* Header berulang per bagian (persis Excel cetak) */}
                        <tr className="border-y bg-slate-200/80">
                          <th rowSpan={2} className="p-2.5 text-center font-bold border-r w-12">
                            NO
                          </th>
                          <th rowSpan={2} className="p-2.5 text-left font-bold border-r whitespace-nowrap">
                            ITEM (PORSI) — <span className="font-normal text-xs text-slate-600">{section.title}</span>
                          </th>
                          {dates.map((d, di) => (
                            <th
                              key={`${section.key}-${d}`}
                              colSpan={di === 0 ? 4 : 3}
                              className="p-2 text-center font-bold border-r whitespace-nowrap"
                            >
                              {d}
                            </th>
                          ))}
                        </tr>
                        <tr className="border-b bg-slate-100">
                          {dates.map((d, di) => (
                            <Fragment key={`${section.key}-sub-${d}`}>
                              {di === 0 && (
                                <th className="p-2 text-center text-[10px] font-bold uppercase text-slate-700 border-r whitespace-nowrap">
                                  STOCK AWAL
                                </th>
                              )}
                              <th className="p-2 text-center text-[10px] font-bold uppercase text-slate-600">IN</th>
                              <th className="p-2 text-center text-[10px] font-bold uppercase text-slate-600">OUT</th>
                              <th className="p-2 text-center text-[10px] font-bold uppercase text-slate-700 border-r">
                                Balance
                              </th>
                            </Fragment>
                          ))}
                        </tr>

                        {section.slots.length === 0 ? (
                          <tr className="border-b">
                            <td
                              colSpan={2 + (dates.length > 0 ? 4 + Math.max(0, dates.length - 1) * 3 : 0)}
                              className="py-4 text-center text-xs text-muted-foreground"
                            >
                              Tidak ada item yang cocok di bagian ini.
                            </td>
                          </tr>
                        ) : (
                          section.slots.map((slot) => {
                            const r = slot.row
                            let running = r?.saldoAwal ?? 0
                            return (
                              <tr key={`${section.key}-${slot.no}`} className="border-b hover:bg-muted/30">
                                <td className="p-2.5 text-center text-muted-foreground border-r tabular-nums">
                                  {slot.no}
                                </td>
                                <td className="p-2.5 font-medium border-r whitespace-nowrap">
                                  <span>{r?.nama ?? slot.templateName}</span>
                                  {!r && (
                                    <Badge variant="outline" className="ml-2 text-[10px] text-muted-foreground">
                                      Belum di master
                                    </Badge>
                                  )}
                                </td>
                                {dates.map((d, di) => {
                                  if (!r) {
                                    return (
                                      <Fragment key={d}>
                                        {di === 0 && <td className="p-2 text-center text-muted-foreground border-r">-</td>}
                                        <td className="p-2 text-center text-muted-foreground">-</td>
                                        <td className="p-2 text-center text-muted-foreground">-</td>
                                        <td className="p-2 text-center text-muted-foreground border-r">-</td>
                                      </Fragment>
                                    )
                                  }
                                  const c = r.cells[d]
                                  const inn = c?.in ?? 0
                                  const out = c?.out ?? 0
                                  const saDay1 = running
                                  running = running + inn - out
                                  return (
                                    <Fragment key={d}>
                                      {di === 0 && (
                                        <td className="p-2 text-center tabular-nums text-muted-foreground border-r">
                                          {fmt(saDay1)}
                                        </td>
                                      )}
                                      <td className="p-2 text-center tabular-nums text-emerald-600">
                                        {inn > 0 ? fmt(inn) : ""}
                                      </td>
                                      <td className="p-2 text-center tabular-nums text-rose-600">
                                        {out > 0 ? fmt(out) : ""}
                                      </td>
                                      <td
                                        className={cn(
                                          "p-2 text-center tabular-nums font-semibold border-r bg-slate-50/50",
                                          running < 0 && "text-rose-700 bg-rose-50"
                                        )}
                                      >
                                        {fmt(running)}
                                      </td>
                                    </Fragment>
                                  )
                                })}
                              </tr>
                            )
                          })
                        )}
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th rowSpan={2} className="p-3 text-center font-medium border-r">NO</th>
                    <th rowSpan={2} className="p-3 text-left font-medium border-r">ITEM</th>
                    <th rowSpan={2} className="p-3 text-center font-medium border-r whitespace-nowrap">Stok Awal</th>
                    {dates.map((d) => (
                      <th key={d} colSpan={3} className="p-2 text-center font-medium border-r">
                        {fmtDate(d)}
                      </th>
                    ))}
                  </tr>
                  <tr className="border-b bg-muted/50">
                    {dates.map((d) => (
                      <Fragment key={d}>
                        <th className="p-2 text-center text-[10px] font-medium uppercase text-muted-foreground">Masuk</th>
                        <th className="p-2 text-center text-[10px] font-medium uppercase text-muted-foreground">Keluar</th>
                        <th className="p-2 text-center text-[10px] font-medium uppercase text-muted-foreground border-r">Saldo</th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={3 + dates.length * 3} className="text-center py-8 text-muted-foreground">
                        Memuat data...
                      </td>
                    </tr>
                  ) : !filteredRows.length ? (
                    <tr>
                      <td colSpan={3 + dates.length * 3} className="text-center py-8 text-muted-foreground">
                        Tidak ada bahan baku pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((r, idx) => {
                      let running = r.saldoAwal
                      return (
                        <tr key={r.id} className="border-b hover:bg-muted/30">
                          <td className="p-3 text-center text-muted-foreground border-r">{idx + 1}</td>
                          <td className="p-3 font-medium border-r whitespace-nowrap">
                            <span className="mr-2">{r.nama}</span>
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                              {r.division === "kitchen" ? "Kitchen" : "Bar"}
                            </Badge>
                          </td>
                          <td className="p-3 text-center tabular-nums text-muted-foreground border-r">
                            {fmt(r.saldoAwal)} <span className="text-[10px]">{r.satuan}</span>
                          </td>
                          {dates.map((d) => {
                            const c = r.cells[d]
                            const inn = c?.in ?? 0
                            const out = c?.out ?? 0
                            running = running + inn - out
                            return (
                              <Fragment key={d}>
                                <td className="p-2 text-center tabular-nums text-emerald-600">
                                  {inn > 0 ? `+${fmt(inn)}` : "-"}
                                </td>
                                <td className="p-2 text-center tabular-nums text-rose-600">
                                  {out > 0 ? `-${fmt(out)}` : "-"}
                                </td>
                                <td
                                  className={`p-2 text-center tabular-nums font-semibold border-r ${
                                    running < 0 ? "text-rose-700 bg-rose-50" : ""
                                  }`}
                                >
                                  {fmt(running)}
                                </td>
                              </Fragment>
                            )
                          })}
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        </CardContent>
      </Card>

      {/* MOBILE CARDS */}
      <div className="lg:hidden space-y-3">
        {isLoading && <p className="text-sm text-muted-foreground p-4">Memuat data...</p>}

        {isKitchenPrintMode && kitchenTemplateData ? (
          kitchenTemplateData.sections.map((section) => (
            <div key={section.key} className="space-y-2.5">
              <div className="px-1 pt-1 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  {section.title}
                </h3>
                <Badge variant="outline" className="text-[10px]">{section.slots.length} item</Badge>
              </div>
              {section.slots.map((slot) => {
                const r = slot.row
                let running = r?.saldoAwal ?? 0
                return (
                  <Card key={`${section.key}-${slot.no}`}>
                    <CardContent className="p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium text-sm">
                          <span className="text-muted-foreground mr-2">{slot.no}.</span>
                          {r?.nama ?? slot.templateName}
                        </p>
                        {!r && (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground shrink-0">
                            Belum di master
                          </Badge>
                        )}
                      </div>
                      {r && (
                        <>
                          <div className="space-y-1">
                            {dates.map((d) => {
                              const c = r.cells[d]
                              const inn = c?.in ?? 0
                              const out = c?.out ?? 0
                              running = running + inn - out
                              if (inn === 0 && out === 0) return null
                              return (
                                <div key={d} className="text-xs bg-muted/40 rounded-md px-2.5 py-1.5 flex justify-between tabular-nums">
                                  <span className="text-muted-foreground">{fmtDate(d)}</span>
                                  <span>
                                    <span className="text-emerald-600 mr-2">+{fmt(inn)}</span>
                                    <span className="text-rose-600 mr-2">-{fmt(out)}</span>
                                    <strong className={running < 0 ? "text-rose-700" : ""}>{fmt(running)}</strong>
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                          <div className="flex justify-between text-xs pt-1 border-t">
                            <span className="text-muted-foreground">
                              Stock Awal: <b className="text-foreground">{fmt(r.saldoAwal)}</b>
                            </span>
                            <span className="text-muted-foreground">
                              Balance: <b className={running < 0 ? "text-rose-700" : "text-foreground"}>{fmt(running)}</b>
                            </span>
                          </div>
                        </>
                      )}
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          ))
        ) : (
          <>
            {!isLoading && !filteredRows.length && (
              <p className="text-sm text-muted-foreground p-4">Tidak ada bahan baku pada filter ini.</p>
            )}
            {filteredRows.map((r, idx) => {
              let running = r.saldoAwal
              return (
                <Card key={r.id}>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium text-sm">
                        <span className="text-muted-foreground mr-2">{idx + 1}.</span>
                        {r.nama}
                      </p>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {r.division === "kitchen" ? "Kitchen" : "Bar"}
                      </Badge>
                    </div>
                    <div className="text-sm text-muted-foreground">
                      Stok Awal: <b className="text-foreground">{fmt(r.saldoAwal)}</b> {r.satuan}
                    </div>
                    <div className="space-y-1.5">
                      {dates.map((d) => {
                        const c = r.cells[d]
                        const inn = c?.in ?? 0
                        const out = c?.out ?? 0
                        running = running + inn - out
                        if (inn === 0 && out === 0) return null
                        return (
                          <div key={d} className="text-xs bg-muted/40 rounded-md px-3 py-2 space-y-1">
                            <div className="font-medium text-muted-foreground">{fmtDate(d)}</div>
                            <div className="flex justify-between tabular-nums">
                              <span className="text-emerald-600">IN +{fmt(inn)}</span>
                              <span className="text-rose-600">OUT -{fmt(out)}</span>
                              <span className="font-semibold">Bal {fmt(running)}</span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    <div className="flex justify-between text-sm pt-1 border-t">
                      <span className="text-muted-foreground">
                        Awal: <b>{fmt(r.saldoAwal)}</b>
                      </span>
                      <span className="text-muted-foreground">
                        Akhir: <b className={running < 0 ? "text-rose-700" : "text-foreground"}>{fmt(running)}</b> {r.satuan}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}
