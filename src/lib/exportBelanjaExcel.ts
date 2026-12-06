import * as XLSX from "xlsx-js-style"
import type { PoCategoryCode } from "@/lib/importBarangMasuk"
import { PO_CATEGORY_LABEL, isInventoryPoCategory } from "@/lib/importBarangMasuk"
import { sanitizeExcelCell } from "@/lib/utils"

export interface BelanjaHarianRow {
  id: string
  tgl_belanja: string
  nama_barang: string
  vendor: string | null
  harga_satuan: number
  po_to: PoCategoryCode
  qty_order: number
  satuan_order: string | null
  total_harga: number
  status_bayar: string
  tgl_payment: string | null
  bahan_baku_id: string | null
  qty_masuk_stok: number | null
  satuan_stok: string | null
  transaksi_id: string | null
  catatan: string | null
}

const BORDER_THIN = {
  top: { style: "thin", color: { rgb: "CBD5E1" } },
  bottom: { style: "thin", color: { rgb: "CBD5E1" } },
  left: { style: "thin", color: { rgb: "CBD5E1" } },
  right: { style: "thin", color: { rgb: "CBD5E1" } },
}

const HEADER_STYLE = {
  font: { bold: true, color: { rgb: "FFFFFF" }, sz: 10 },
  fill: { fgColor: { rgb: "0F766E" } },
  alignment: { horizontal: "center", vertical: "center" },
  border: BORDER_THIN,
}

const CELL_STYLE = {
  font: { sz: 10, color: { rgb: "0F172A" } },
  border: BORDER_THIN,
  alignment: { vertical: "center" },
}

const NUM_STYLE = {
  ...CELL_STYLE,
  numFmt: "#,##0",
  alignment: { horizontal: "right", vertical: "center" },
}

export function exportBelanjaToExcel(rows: BelanjaHarianRow[], dateLabel: string) {
  const wb = XLSX.utils.book_new()

  const summaryByCat: Record<PoCategoryCode, number> = {
    KITCHEN: 0,
    BAR: 0,
    STAFF_MEAL: 0,
    OPERASIONAL: 0,
  }
  for (const r of rows) {
    summaryByCat[r.po_to] = (summaryByCat[r.po_to] ?? 0) + Number(r.total_harga || 0)
  }
  const grandTotal = Object.values(summaryByCat).reduce((a, b) => a + b, 0)

  const headers = [
    "REQUEST ORDER",
    "NAMA BARANG",
    "VENDOR",
    "HARGA SATUAN",
    "PO TO",
    "QTY ORDER",
    "SATUAN",
    "TOTAL",
    "CHECKLIST",
    "TGL PAYMENT",
    "STATUS STOK",
    "",
    "REKAP DIVISI",
    "TOTAL (RP)",
  ]

  const summaryRows: [string, number][] = [
    ["KITCHEN", summaryByCat.KITCHEN],
    ["BAR", summaryByCat.BAR],
    ["STAFF MEAL (LAPORAN SAJA)", summaryByCat.STAFF_MEAL],
    ["OPERASIONAL LAINNYA", summaryByCat.OPERASIONAL],
    ["TOTAL BELANJA", grandTotal],
  ]

  const totalRows = Math.max(rows.length, summaryRows.length)
  const aoa: unknown[][] = [headers]

  for (let i = 0; i < totalRows; i++) {
    const r = rows[i]
    const s = summaryRows[i]
    const stokText = !r
      ? ""
      : isInventoryPoCategory(r.po_to)
        ? r.qty_masuk_stok
          ? `Masuk Stok (+${r.qty_masuk_stok} ${r.satuan_stok ?? ""})`
          : "Masuk Stok"
        : "Laporan Saja (Non-Stok)"

    aoa.push([
      r ? r.tgl_belanja : "",
      r ? sanitizeExcelCell(r.nama_barang) : "",
      r ? sanitizeExcelCell(r.vendor ?? "") : "",
      r ? Number(r.harga_satuan || 0) : "",
      r ? PO_CATEGORY_LABEL[r.po_to] ?? r.po_to : "",
      r ? Number(r.qty_order || 0) : "",
      r ? sanitizeExcelCell(r.satuan_order ?? "") : "",
      r ? Number(r.total_harga || 0) : "",
      r ? sanitizeExcelCell(r.status_bayar || "BELUM BAYAR") : "",
      r ? r.tgl_payment ?? "" : "",
      stokText,
      "",
      s ? s[0] : "",
      s ? s[1] : "",
    ])
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa)

  // Apply styles
  const range = XLSX.utils.decode_range(ws["!ref"] ?? "A1:N1")
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (let C = range.s.c; C <= range.e.c; C++) {
      if (C === 11) continue // spacer col
      const addr = XLSX.utils.encode_cell({ r: R, c: C })
      if (!ws[addr]) continue
      if (R === 0) {
        ws[addr].s = HEADER_STYLE
      } else if (C >= 12) {
        const isTotal = R === 5
        ws[addr].s = {
          ...(C === 13 ? NUM_STYLE : CELL_STYLE),
          font: { bold: isTotal || C === 12, sz: 10, color: { rgb: isTotal ? "0F766E" : "0F172A" } },
          fill: isTotal
            ? { fgColor: { rgb: "CCFBF1" } }
            : R === 3
              ? { fgColor: { rgb: "FEF3C7" } }
              : { fgColor: { rgb: "F8FAFC" } },
        }
      } else {
        const isNonStok = R > 0 && rows[R - 1] && !isInventoryPoCategory(rows[R - 1].po_to)
        const base = C === 3 || C === 5 || C === 7 ? NUM_STYLE : CELL_STYLE
        ws[addr].s = isNonStok
          ? { ...base, fill: { fgColor: { rgb: "FFFBEB" } } }
          : base
      }
    }
  }

  ws["!cols"] = [
    { wch: 13 }, // REQUEST ORDER
    { wch: 30 }, // NAMA BARANG
    { wch: 18 }, // VENDOR
    { wch: 14 }, // HARGA SATUAN
    { wch: 14 }, // PO TO
    { wch: 11 }, // QTY ORDER
    { wch: 10 }, // SATUAN
    { wch: 15 }, // TOTAL
    { wch: 14 }, // CHECKLIST
    { wch: 13 }, // TGL PAYMENT
    { wch: 24 }, // STATUS STOK
    { wch: 3 },  // spacer
    { wch: 26 }, // REKAP DIVISI
    { wch: 16 }, // TOTAL RP
  ]

  XLSX.utils.book_append_sheet(wb, ws, "GENERAL BELANJA")
  XLSX.writeFile(wb, `Rekap_Belanja_${dateLabel}.xlsx`)
}
