import XLSX from "xlsx-js-style"
import { sanitizeExcelCell } from "@/lib/utils"

export interface KitchenMutasiRowData {
  id: string
  nama: string
  satuan: string
  division: string
  jenis: "BAHAN_BAKU" | "BAHAN_PRODUKSI"
  saldoAwal: number
  saldoAkhir: number
  cells: Record<string, { in: number; out: number }>
}

export interface KitchenTemplateSlot {
  no: number
  templateName: string
  row: KitchenMutasiRowData | null
}

export interface KitchenTemplateSection {
  key: "porsi_1" | "porsi_2" | "utuh"
  title: string
  slots: KitchenTemplateSlot[]
}

// Urutan cetak resmi Kitchen Berlaris — persis seperti form cetak harian
export const KITCHEN_PRINT_PART_1: readonly string[] = [
  "BUNTUT SAPI @150GR",
  "NASGOR BUNTUT @30GR",
  "IGA SUIR KWETIAU @30GR",
  "IGA SAPI @150GR",
  "DAGING SAPI SOTO BETAWI @40GR",
  "SATE SAPI MARANGGI @200GR/(10 TSK)",
  "MOZARELLA FINGER",
  "SATE AYAM @200gr (10 TUSUK)",
  "DAGING KAMBING @50GR",
  "BEEF PATTY BURGER @50GR",
  "BEEF PATTY SLDER @20GR/PCS (3prs)",
  "BEEF BOLOGNAISE @80GR",
  "AYAM BERLARIS",
  "AYAM DADU @20GR",
  "AYAM DADA SLICE @100gr",
  "MIX SEAFOOD @30GR",
  "FISH' N CHIPS @100GR",
  "MUSHROOM SOUP",
  "SINGKONG @200GR",
  "FRENCH FRIES @200GR",
  "FRENCH FRIES @100GR",
  "POTATO WADGES",
  "KOREAN SPICY WING @200GR",
  "KETUPAT",
  "ROTI TAWAR @1PACK (8PCS)",
  "ROTI BURGER",
  "ROTI SLIDER @1PACK (3PCS)",
  "ROTI BAGUETTE",
  "ROTI HOTDOG",
  "KUAH SOTO MIE",
  "RISOL SOTO",
  "MIE SOTO BOGOR",
  "FETTUCINI @130GR",
  "SPAGHETTI @130GR",
  "MACARONI ELBOW @130GR",
  "KWETIAW @130GR",
  "BIHUN @130GR",
  "MIE NYEMEK @100GR",
  "MIE GORENG @130GR",
  "KUAH SOTO @200ML",
  "SOSIS BRATWURSE (HANZEL) 5PCS/PACK",
  "TAHU SUTRA @10PCS/PACK",
  "JAMUR ENOKI@100GR (30GR/PORSI)",
  "PISANG TANDUK",
  "SPRINGROLL @5PCS/PORSI",
  "SMOKE BEEF @20GR",
  "SAUCE CREAM 150ML",
]

export const KITCHEN_PRINT_PART_2: readonly string[] = [
  "KULIT CORN TORTILA",
  "AYAM SUIR @20GR",
  "PAHA DUNGDUNG",
  "TUNA CHUNK @30GR",
  "TEMPE MENDOAN @3PCS",
  "TAHU ISI @4PCS",
  "TAPE GORENG @150GR 4PCS",
  "IGA NASI GORENG",
  "RATATOUILLE",
  "JAGUNG CARNEL",
  "SAMBAL BAWANG",
  "BUMBU KACANG",
  "SAMBAL EMPAL",
  "SAMOSA",
  "DAGING SAPI TONGSENG",
  "DOUGH PIZZA",
  "SOSIS 40GR",
  "BEBEK",
  "BUMBU BEBEK",
  "SINGKONG 100GR",
  "MOZARELLA PIZZA",
  "TELUR AYAM",
  "RUMPI",
]

export const KITCHEN_PRINT_UTUH: readonly string[] = [
  "DAGING KAMBING UTUH",
  "SMOKED BEEF UTUH",
  "KULIT CORN TORTILA UTUH",
  "UDANG KUPAS",
  "KULIT SPRINGROLL",
  "KECOMBRANG",
]

function normalizeKey(s: string): string {
  return s
    .trim()
    .toUpperCase()
    .replace(/[)'’`"]/g, "")
    .replace(/\s+/g, " ")
}

function normalizeCompact(s: string): string {
  return normalizeKey(s).replace(/[^A-Z0-9@]/g, "")
}

export function buildKitchenTemplateSections(allKitchenRows: KitchenMutasiRowData[]): {
  sections: KitchenTemplateSection[]
  matchedIds: Set<string>
  extraPorsiRows: KitchenMutasiRowData[]
  bumbuRows: KitchenMutasiRowData[]
} {
  const byExact = new Map<string, KitchenMutasiRowData>()
  const byNorm = new Map<string, KitchenMutasiRowData>()
  const byCompact = new Map<string, KitchenMutasiRowData>()

  for (const r of allKitchenRows) {
    byExact.set(r.nama.trim().toUpperCase(), r)
    byNorm.set(normalizeKey(r.nama), r)
    byCompact.set(normalizeCompact(r.nama), r)
  }

  const matchedIds = new Set<string>()

  const findRow = (templateName: string): KitchenMutasiRowData | null => {
    const exact = byExact.get(templateName.trim().toUpperCase())
    if (exact) {
      matchedIds.add(exact.id)
      return exact
    }
    const norm = byNorm.get(normalizeKey(templateName))
    if (norm) {
      matchedIds.add(norm.id)
      return norm
    }
    const compact = byCompact.get(normalizeCompact(templateName))
    if (compact) {
      matchedIds.add(compact.id)
      return compact
    }
    return null
  }

  const sections: KitchenTemplateSection[] = [
    {
      key: "porsi_1",
      title: "Item Porsi (No. 1 – 47)",
      slots: KITCHEN_PRINT_PART_1.map((name, idx) => ({
        no: idx + 1,
        templateName: name,
        row: findRow(name),
      })),
    },
    {
      key: "porsi_2",
      title: "Item Porsi Lanjutan (No. 48 – 70)",
      slots: KITCHEN_PRINT_PART_2.map((name, idx) => ({
        no: 48 + idx,
        templateName: name,
        row: findRow(name),
      })),
    },
    {
      key: "utuh",
      title: "Item Utuh / Buffer (No. 1 – 6)",
      slots: KITCHEN_PRINT_UTUH.map((name, idx) => ({
        no: idx + 1,
        templateName: name,
        row: findRow(name),
      })),
    },
  ]

  const unmatched = allKitchenRows.filter((r) => !matchedIds.has(r.id))
  const extraPorsiRows = unmatched.filter((r) => r.jenis === "BAHAN_PRODUKSI")
  const bumbuRows = unmatched.filter((r) => r.jenis === "BAHAN_BAKU")

  return { sections, matchedIds, extraPorsiRows, bumbuRows }
}

const THIN_BORDER = {
  top: { style: "thin", color: { rgb: "94A3B8" } },
  bottom: { style: "thin", color: { rgb: "94A3B8" } },
  left: { style: "thin", color: { rgb: "94A3B8" } },
  right: { style: "thin", color: { rgb: "94A3B8" } },
}

const HEADER_TOP_STYLE = {
  font: { bold: true, sz: 10, color: { rgb: "0F172A" } },
  fill: { fgColor: { rgb: "E2E8F0" } },
  alignment: { horizontal: "center", vertical: "center" },
  border: THIN_BORDER,
}

const HEADER_SUB_STYLE = {
  font: { bold: true, sz: 9, color: { rgb: "1E293B" } },
  fill: { fgColor: { rgb: "F1F5F9" } },
  alignment: { horizontal: "center", vertical: "center" },
  border: THIN_BORDER,
}

const CELL_NO_STYLE = {
  font: { sz: 9, color: { rgb: "334155" } },
  alignment: { horizontal: "center", vertical: "center" },
  border: THIN_BORDER,
}

const CELL_NAME_STYLE = {
  font: { sz: 9, bold: false, color: { rgb: "0F172A" } },
  alignment: { horizontal: "left", vertical: "center" },
  border: THIN_BORDER,
}

const CELL_NUM_STYLE = {
  font: { sz: 9, color: { rgb: "0F172A" } },
  alignment: { horizontal: "center", vertical: "center" },
  border: THIN_BORDER,
}

const CELL_BAL_STYLE = {
  font: { sz: 9, bold: true, color: { rgb: "0F172A" } },
  fill: { fgColor: { rgb: "F8FAFC" } },
  alignment: { horizontal: "center", vertical: "center" },
  border: THIN_BORDER,
}

const CELL_BAL_NEG_STYLE = {
  font: { sz: 9, bold: true, color: { rgb: "9C0006" } },
  fill: { fgColor: { rgb: "FFC7CE" } },
  alignment: { horizontal: "center", vertical: "center" },
  border: THIN_BORDER,
}

const fmtNumCell = (n: number): number =>
  Number.isInteger(n) ? n : Number(n.toFixed(2))

export function exportKitchenPrintableExcel(
  allKitchenRows: KitchenMutasiRowData[],
  dates: string[],
  dateFrom: string,
  dateTo: string
) {
  const { sections, extraPorsiRows, bumbuRows } = buildKitchenTemplateSections(allKitchenRows)

  const aoa: (string | number)[][] = []
  const merges: XLSX.Range[] = []
  const headerTopRowIndices: number[] = []
  const headerSubRowIndices: number[] = []
  const dataRowMeta: { r: number; balCols: { c: number; val: number }[] }[] = []

  // Tanggal 1: 4 kolom (STOCK AWAL, IN, OUT, Balance); Tanggal 2+: 3 kolom (IN, OUT, Balance)
  const totalCols = dates.length > 0 ? 2 + 4 + Math.max(0, dates.length - 1) * 3 : 6

  const pushHeaderBlock = () => {
    const rTop = aoa.length
    const rSub = rTop + 1
    headerTopRowIndices.push(rTop)
    headerSubRowIndices.push(rSub)

    const topRow: (string | number)[] = ["NO", "ITEM (PORSI)"]
    const subRow: (string | number)[] = ["", ""]

    if (dates.length === 0) {
      topRow.push(dateFrom, "", "", "")
      subRow.push("STOCK AWAL", "IN", "OUT", "Balance")
      merges.push({ s: { r: rTop, c: 2 }, e: { r: rTop, c: 5 } })
    } else {
      dates.forEach((d, idx) => {
        if (idx === 0) {
          topRow.push(d, "", "", "")
          subRow.push("STOCK AWAL", "IN", "OUT", "Balance")
          merges.push({ s: { r: rTop, c: 2 }, e: { r: rTop, c: 5 } })
        } else {
          const startCol = 6 + (idx - 1) * 3
          topRow.push(d, "", "")
          subRow.push("IN", "OUT", "Balance")
          merges.push({ s: { r: rTop, c: startCol }, e: { r: rTop, c: startCol + 2 } })
        }
      })
    }

    merges.push(
      { s: { r: rTop, c: 0 }, e: { r: rSub, c: 0 } },
      { s: { r: rTop, c: 1 }, e: { r: rSub, c: 1 } }
    )
    aoa.push(topRow, subRow)
  }

  const pushSlotRows = (slots: KitchenTemplateSlot[]) => {
    for (const slot of slots) {
      const rIdx = aoa.length
      const balCols: { c: number; val: number }[] = []
      const rowData: (string | number)[] = [slot.no, sanitizeExcelCell(slot.row?.nama ?? slot.templateName)]

      if (!slot.row) {
        for (let c = 2; c < totalCols; c++) rowData.push("")
      } else {
        let running = slot.row.saldoAwal
        if (dates.length === 0) {
          rowData.push(fmtNumCell(running), "", "", fmtNumCell(running))
          balCols.push({ c: 5, val: running })
        } else {
          dates.forEach((d, idx) => {
            const cell = slot.row!.cells[d]
            const inn = cell?.in ?? 0
            const out = cell?.out ?? 0
            if (idx === 0) {
              rowData.push(fmtNumCell(running))
            }
            running = running + inn - out
            rowData.push(inn > 0 ? fmtNumCell(inn) : "", out > 0 ? fmtNumCell(out) : "", fmtNumCell(running))
            const balCol = idx === 0 ? 5 : 6 + (idx - 1) * 3 + 2
            balCols.push({ c: balCol, val: running })
          })
        }
      }

      aoa.push(rowData)
      dataRowMeta.push({ r: rIdx, balCols })
    }
  }

  // Bagian 1 (#1 - #47)
  pushHeaderBlock()
  pushSlotRows(sections[0].slots)

  // Baris pemisah 1 baris (sesuai format cetak)
  aoa.push(Array(totalCols).fill(""))

  // Bagian 2 (#48 - #70)
  pushHeaderBlock()
  pushSlotRows(sections[1].slots)

  // Bagian 3 (Item Utuh #1 - #6)
  pushHeaderBlock()
  pushSlotRows(sections[2].slots)

  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws["!merges"] = merges

  // Terapkan style header & data
  for (const r of headerTopRowIndices) {
    for (let c = 0; c < totalCols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c })
      if (!ws[addr]) ws[addr] = { t: "s", v: "" }
      ws[addr].s = HEADER_TOP_STYLE
    }
  }
  for (const r of headerSubRowIndices) {
    for (let c = 0; c < totalCols; c++) {
      const addr = XLSX.utils.encode_cell({ r, c })
      if (!ws[addr]) ws[addr] = { t: "s", v: "" }
      ws[addr].s = HEADER_SUB_STYLE
    }
  }
  for (const meta of dataRowMeta) {
    const balSet = new Map(meta.balCols.map((b) => [b.c, b.val]))
    for (let c = 0; c < totalCols; c++) {
      const addr = XLSX.utils.encode_cell({ r: meta.r, c })
      if (!ws[addr]) ws[addr] = { t: "s", v: "" }
      if (c === 0) ws[addr].s = CELL_NO_STYLE
      else if (c === 1) ws[addr].s = CELL_NAME_STYLE
      else if (balSet.has(c)) {
        const v = balSet.get(c) ?? 0
        ws[addr].s = v < 0 ? CELL_BAL_NEG_STYLE : CELL_BAL_STYLE
      } else {
        ws[addr].s = CELL_NUM_STYLE
      }
    }
  }

  // Lebar kolom rapi untuk cetak
  const cols: { wch: number }[] = [{ wch: 5 }, { wch: 36 }]
  if (dates.length === 0) {
    cols.push({ wch: 11 }, { wch: 8 }, { wch: 8 }, { wch: 10 })
  } else {
    dates.forEach((_, idx) => {
      if (idx === 0) cols.push({ wch: 11 }, { wch: 8 }, { wch: 8 }, { wch: 10 })
      else cols.push({ wch: 8 }, { wch: 8 }, { wch: 10 })
    })
  }
  ws["!cols"] = cols

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, "Mutasi Kitchen")

  // Helper untuk sheet tambahan (Item Kitchen Lainnya & Bumbu Mentah) agar tidak hilang
  const appendExtraSheet = (sheetTitle: string, list: KitchenMutasiRowData[]) => {
    if (list.length === 0) return
    const extraAoa: (string | number)[][] = []
    const extraMerges: XLSX.Range[] = [
      { s: { r: 0, c: 0 }, e: { r: 1, c: 0 } },
      { s: { r: 0, c: 1 }, e: { r: 1, c: 1 } },
    ]
    const top: (string | number)[] = ["NO", "ITEM (SATUAN)"]
    const sub: (string | number)[] = ["", ""]
    dates.forEach((d, idx) => {
      if (idx === 0) {
        top.push(d, "", "", "")
        sub.push("STOCK AWAL", "IN", "OUT", "Balance")
        extraMerges.push({ s: { r: 0, c: 2 }, e: { r: 0, c: 5 } })
      } else {
        const sc = 6 + (idx - 1) * 3
        top.push(d, "", "")
        sub.push("IN", "OUT", "Balance")
        extraMerges.push({ s: { r: 0, c: sc }, e: { r: 0, c: sc + 2 } })
      }
    })
    extraAoa.push(top, sub)
    list.forEach((r, idx) => {
      let running = r.saldoAwal
      const dr: (string | number)[] = [idx + 1, sanitizeExcelCell(`${r.nama} (${r.satuan})`)]
      dates.forEach((d, di) => {
        const c = r.cells[d]
        const inn = c?.in ?? 0
        const out = c?.out ?? 0
        if (di === 0) dr.push(fmtNumCell(running))
        running = running + inn - out
        dr.push(inn > 0 ? fmtNumCell(inn) : "", out > 0 ? fmtNumCell(out) : "", fmtNumCell(running))
      })
      extraAoa.push(dr)
    })
    const wsExtra = XLSX.utils.aoa_to_sheet(extraAoa)
    wsExtra["!merges"] = extraMerges
    wsExtra["!cols"] = cols
    for (let c = 0; c < totalCols; c++) {
      const a0 = XLSX.utils.encode_cell({ r: 0, c })
      const a1 = XLSX.utils.encode_cell({ r: 1, c })
      if (wsExtra[a0]) wsExtra[a0].s = HEADER_TOP_STYLE
      if (wsExtra[a1]) wsExtra[a1].s = HEADER_SUB_STYLE
    }
    XLSX.utils.book_append_sheet(wb, wsExtra, sheetTitle)
  }

  appendExtraSheet("Porsi Lainnya", extraPorsiRows)
  appendExtraSheet("Mentah & Bumbu", bumbuRows)

  XLSX.writeFile(wb, `mutasi_kitchen_cetak_${dateFrom}_${dateTo}.xlsx`)
}
