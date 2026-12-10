import assert from "node:assert/strict"
import { test } from "node:test"
import { createRequire } from "node:module"
import path from "node:path"

const require = createRequire(import.meta.url)
const jiti = require("jiti")(process.cwd(), {
  alias: { "@": path.join(process.cwd(), "src") },
})

if (!globalThis.localStorage) {
  globalThis.localStorage = {
    _data: {},
    getItem(k) {
      return this._data[k] ?? null
    },
    setItem(k, v) {
      this._data[k] = String(v)
    },
    removeItem(k) {
      delete this._data[k]
    },
  }
}

const variance = jiti("./src/lib/varianceCheck.ts")
const importPo = jiti("./src/lib/importBarangMasuk.ts")
const bomScaling = jiti("./src/lib/bomScaling.ts")
const priceTracker = jiti("./src/lib/priceTracker.ts")
const kitchenTpl = jiti("./src/lib/kitchenMutasiTemplate.ts")
const belanjaChart = jiti("./src/lib/belanjaChart.ts")
const utils = jiti("./src/lib/utils.ts")
const backup = jiti("./src/lib/databaseBackup.ts")

test("utils.parseLocaleNumber handles Indonesian thousands, decimals, and edge cases", () => {
  assert.equal(utils.parseLocaleNumber("Rp 8.500"), 8500)
  assert.equal(utils.parseLocaleNumber("1.250.000"), 1250000)
  assert.equal(utils.parseLocaleNumber("45.000"), 45000)
  assert.equal(utils.parseLocaleNumber("1.250,5"), 1250.5)
  assert.equal(utils.parseLocaleNumber("2,5"), 2.5)
  assert.equal(utils.parseLocaleNumber("0.500"), 0.5)
  assert.equal(utils.parseLocaleNumber("1,000"), 1000)
  assert.equal(utils.parseLocaleNumber(250), 250)
  assert.equal(utils.parseLocaleNumber(NaN), 0)
  assert.equal(utils.parseLocaleNumber(""), 0)
  assert.equal(utils.parseLocaleNumber(null), 0)
})

test("utils.sanitizeExcelCell neutralizes formula injection prefixes", () => {
  assert.equal(utils.sanitizeExcelCell("=SUM(A1:A2)"), "'=SUM(A1:A2)")
  assert.equal(utils.sanitizeExcelCell("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0")
  assert.equal(utils.sanitizeExcelCell("-1+1"), "'-1+1")
  assert.equal(utils.sanitizeExcelCell("@SUM(1,2)"), "'@SUM(1,2)")
  assert.equal(utils.sanitizeExcelCell("\t=1"), "'\t=1")
  assert.equal(utils.sanitizeExcelCell("VENDOR JAYA"), "VENDOR JAYA")
  assert.equal(utils.sanitizeExcelCell(15000), 15000)
})

test("varianceCheck.toISO handles valid, serial, and invalid calendar dates", () => {
  assert.equal(variance.toISO("2026-12-06"), "2026-12-06")
  assert.equal(variance.toISO("06/12/2026"), "2026-12-06")
  assert.equal(variance.toISO("6-12-26"), "2026-12-06")
  assert.equal(variance.toISO("2026-02-31"), null)
  assert.equal(variance.toISO("31/02/2026"), null)
  assert.equal(variance.toISO("1999-01-01"), null)
  const serialIso = variance.toISO(46362)
  assert.match(serialIso, /^2026-12-0[567]$/)
})

test("varianceCheck.parseOpnameRows parses rekap_mutasi and computes variance", () => {
  const rows = [
    ["NO", "ITEM (PORSI)", "STOC", "2026-12-01", "", "", "2026-12-02", "", ""],
    ["", "", "", "IN", "OUT", "Balance", "IN", "OUT", "Balance"],
    [1, "SUSU FULL CREAM", 1000, 500, 200, 1300, 0, 400, 850],
  ]
  const parsed = variance.parseOpnameRows(rows)
  assert.equal(parsed.error, null)
  assert.equal(parsed.format, "rekap_mutasi")
  assert.equal(parsed.groups.length, 2)
  assert.equal(parsed.rows.length, 1)

  const sys = {
    stokAwal: 1000,
    flows: new Map([
      ["2026-12-01", { in: 500, out: 200 }],
      ["2026-12-02", { in: 0, out: 400 }],
    ]),
  }
  const calc = variance.computeVariance(parsed.rows[0], ["2026-12-01", "2026-12-02"], sys, "2026-12-02")
  assert.equal(calc.manualBal, 850)
  assert.equal(calc.sistemBal, 900)
  assert.equal(calc.variance, -50)
  assert.equal(calc.firstDiv, "2026-12-02")
})

test("varianceCheck.parseOpnameRows merges ARABICA rows in opname_bar format", () => {
  const rows = [
    ["ITEM", "SATUAN", "28/11/2026", "", "", ""],
    ["BEANS", "SATUAN PRT", "S-A", "IN", "OUT", "BLC"],
    ["ARABICA GAYO", "GR", 100, 50, 20, 130],
    ["ARABICA BALI", "GR", 200, 0, 50, 150],
    ["ROBUSTA", "GR", 300, 0, 0, 300],
  ]
  const parsed = variance.parseOpnameRows(rows)
  assert.equal(parsed.error, null)
  assert.equal(parsed.format, "opname_bar")
  const arabica = parsed.rows.find((r) => r.nama === "BEANS ARABICA (ALL ORIGIN)")
  assert.ok(arabica)
  assert.equal(arabica.stoc, 300)
  assert.equal(arabica.cells[0].mIn, 50)
  assert.equal(arabica.cells[0].mOut, 70)
  assert.equal(arabica.cells[0].mBal, 280)
})

test("varianceCheck.findBahanMatch matches aliases and avoids false single-word containment", () => {
  const list = [
    { nama: "DIAMOND FRESHMILK @946GR" },
    { nama: "DENALI SIRUP BUTTERSCHOTCH @750ML" },
    { nama: "MINERAL WATER" },
    { nama: "AIR" },
  ]
  assert.equal(variance.findBahanMatch("Fresh Milk Diamond", list)?.nama, "DIAMOND FRESHMILK @946GR")
  assert.equal(variance.findBahanMatch("Denali Syrup Butterscotch", list)?.nama, "DENALI SIRUP BUTTERSCHOTCH @750ML")
  assert.equal(variance.findBahanMatch("AIR", list)?.nama, "AIR")
  assert.equal(variance.findBahanMatch("AIR MINERAL", list)?.nama, "MINERAL WATER")
  assert.equal(variance.findBahanMatch("AIR KELAPA", [{ nama: "AIR" }]), undefined)
  assert.equal(variance.findBahanMatch("Kopi Luwak Spesial", list), undefined)
})

test("importBarangMasuk parses Rupiah thousands accurately and converts units", () => {
  const poRows = [
    ["REQUEST ORDER", "NAMA BARANG", "VENDOR", "HARGA", "PO TO", "QTY ORDER", "SATUAN", "TOTAL", "CHECKLIST"],
    ["2026-12-06", "HYDRO COCO 500ML", "LOTTE GROSIR", "Rp 8.500", "BAR", 2, "PCS", "17.000", "OK"],
    ["2026-12-06", "DADA FILLET", "SAYURANZ", "1.250.000", "KITCHEN", "2,5", "KG", "3.125.000", "TEMPO"],
    ["2026-12-06", "MAKAN SIANG STAFF", "WARUNG", "15000", "STAFF MEAL", 5, "PORSI", "75000", "BELUM BAYAR"],
    ["2026-12-06", "BARANG QTY NOL", "VENDOR X", "1000", "BAR", 0, "PCS", "0", ""],
  ]
  const parsed = importPo.parsePoExcelRows(poRows)
  assert.equal(parsed.error, null)
  assert.equal(parsed.rows.length, 3)
  assert.equal(parsed.rows[0].hargaSatuan, 8500)
  assert.equal(parsed.rows[0].totalHarga, 17000)
  assert.equal(parsed.rows[1].hargaSatuan, 1250000)
  assert.equal(parsed.rows[1].qtyOrder, 2.5)
  assert.equal(parsed.rows[2].division, "staff_meal")

  const conv1 = importPo.convertPoQty(2, "PCS", "HYDRO COCO 500ML", "ML")
  assert.equal(conv1.qtyConverted, 1000)
  assert.equal(conv1.needsReview, false)

  const conv2 = importPo.convertPoQty(2.5, "KG", "DADA FILLET", "GR")
  assert.equal(conv2.qtyConverted, 2500)
  assert.equal(conv2.needsReview, false)

  const conv3 = importPo.convertPoQty(1, "DUS", "AIR MINERAL", "BOTOL")
  assert.equal(conv3.qtyConverted, 24)
  assert.equal(conv3.needsReview, true)
})

test("bomScaling scales proportionally and handles edge cases", () => {
  assert.equal(bomScaling.computeScaleFactor([{ bomQty: 2000, qty: 4000 }]), 2)
  assert.equal(bomScaling.computeScaleFactor([{ bomQty: 100, qty: 150 }, { bomQty: 200, qty: 300 }]), 1.5)
  assert.equal(bomScaling.computeScaleFactor([{ bomQty: 0, qty: 100 }]), 1)
  assert.equal(bomScaling.roundQty(-5), 0)
  assert.equal(bomScaling.roundQty(Infinity), 0)
  assert.equal(bomScaling.roundQty(1.23456), 1.235)

  const items = [
    { bahan_asal_id: "a", qty_asal: 2000, is_utama: false },
    { bahan_asal_id: "b", qty_asal: 50, is_utama: false },
  ]
  assert.equal(bomScaling.resolveUtamaIds(items, new Map(), true).size, 0)
})

test("priceTracker detects price spikes >= 10% and extreme >= 100%", () => {
  const rows = [
    {
      id: "1", tgl_belanja: "2026-11-01", nama_barang: "DADA FILLET", vendor: "V1",
      harga_satuan: 40000, po_to: "KITCHEN", qty_order: 1, satuan_order: "KG",
      total_harga: 40000, status_bayar: "OK", tgl_payment: "2026-11-01",
      bahan_baku_id: "b1", qty_masuk_stok: 1000, satuan_stok: "GR", transaksi_id: "t1", catatan: null,
    },
    {
      id: "2", tgl_belanja: "2026-12-01", nama_barang: "DADA FILLET", vendor: "V1",
      harga_satuan: 48000, po_to: "KITCHEN", qty_order: 1, satuan_order: "KG",
      total_harga: 48000, status_bayar: "OK", tgl_payment: "2026-12-01",
      bahan_baku_id: "b1", qty_masuk_stok: 1000, satuan_stok: "GR", transaksi_id: "t2", catatan: null,
    },
  ]
  const trends = priceTracker.buildPriceTrends(rows)
  assert.equal(trends.length, 1)
  assert.equal(trends[0].direction, "up")
  assert.equal(Math.round(trends[0].diffPercent), 20)
  assert.equal(trends[0].isSignificantRise, true)

  const lookup = priceTracker.buildTrendLookup(trends)
  const cmp = priceTracker.compareDraftRowPrice({
    bahanBakuId: "b1", namaBarang: "DADA FILLET",
    hargaSatuan: "100000", qtyOrder: "1", satuanOrder: "KG", qtyMasuk: "1000",
  }, lookup)
  assert.equal(cmp.isSpike, true)
  assert.equal(cmp.isExtreme, true)
})

test("databaseBackup.parseAndValidateBackupJson rejects malformed or empty backups", async () => {
  const fakeFile = (text) => ({ text: async () => text, size: text.length, lastModified: Date.now() })
  await assert.rejects(() => backup.parseAndValidateBackupJson(fakeFile("{not json")), /JSON yang valid/)
  await assert.rejects(() => backup.parseAndValidateBackupJson(fakeFile('{"tables":{"bahan_baku":[],"menu":[],"transaksi":[]}}')), /tampak kosong/)
  const valid = await backup.parseAndValidateBackupJson(fakeFile(JSON.stringify({
    schema_version: 2,
    tables: { bahan_baku: [{ id: "1", nama: "Test" }], menu: [], transaksi: [] },
  })))
  assert.equal(valid.totalRows, 1)
  assert.equal(valid.counts.bahan_baku, 1)
})

test("kitchenMutasiTemplate maps template items and separates extra porsi vs bumbu", () => {
  const rows = [
    { id: "1", nama: "BUNTUT SAPI @150GR", satuan: "GR", division: "kitchen", jenis: "BAHAN_PRODUKSI", saldoAwal: 10, saldoAkhir: 10, cells: {} },
    { id: "2", nama: "ITEM BARU PORSI", satuan: "GR", division: "kitchen", jenis: "BAHAN_PRODUKSI", saldoAwal: 5, saldoAkhir: 5, cells: {} },
    { id: "3", nama: "GARAM", satuan: "GR", division: "kitchen", jenis: "BAHAN_BAKU", saldoAwal: 100, saldoAkhir: 100, cells: {} },
  ]
  const res = kitchenTpl.buildKitchenTemplateSections(rows)
  assert.equal(res.sections[0].slots[0].row.id, "1")
  assert.equal(res.extraPorsiRows.length, 1)
  assert.equal(res.bumbuRows.length, 1)
})

test("utils formatters handle null, NaN, and invalid dates safely", () => {
  assert.equal(utils.formatDate(""), "-")
  assert.equal(utils.formatDate("invalid-date"), "-")
  assert.equal(utils.formatNumber(NaN), "-")
  assert.equal(utils.formatRupiah(null), "-")
  assert.equal(utils.getErrorMessage({ message: "DB error" }), "DB error")
})

test("TC-RPT-02: bounded range + precomputed opening saldo equals full-history computeVariance", () => {
  const rows = [
    ["NO", "ITEM (PORSI)", "STOC", "2026-12-05", "", "", "2026-12-06", "", ""],
    ["", "", "", "IN", "OUT", "Balance", "IN", "OUT", "Balance"],
    [1, "KOPI BEANS", 500, 100, 50, 550, 0, 100, 450],
  ]
  const parsed = variance.parseOpnameRows(rows)
  const dates = ["2026-12-05", "2026-12-06"]

  // Full history: stok_awal=200 + pre-range (2026-12-01 +400 -100 = +300) => opening 500
  const sysFull = {
    stokAwal: 200,
    flows: new Map([
      ["2026-12-01", { in: 400, out: 100 }],
      ["2026-12-05", { in: 100, out: 50 }],
      ["2026-12-06", { in: 0, out: 100 }],
    ]),
  }
  const fullCalc = variance.computeVariance(parsed.rows[0], dates, sysFull, "2026-12-06")

  // Bounded query (RPC get_saldo_bahan_before_date('2026-12-05') => 500, plus [2026-12-05..2026-12-06])
  const sysBounded = {
    stokAwal: 500,
    flows: new Map([
      ["2026-12-05", { in: 100, out: 50 }],
      ["2026-12-06", { in: 0, out: 100 }],
    ]),
  }
  const boundedCalc = variance.computeVariance(parsed.rows[0], dates, sysBounded, "2026-12-06")

  assert.equal(boundedCalc.manualBal, fullCalc.manualBal)
  assert.equal(boundedCalc.sistemBal, fullCalc.sistemBal)
  assert.equal(boundedCalc.variance, fullCalc.variance)
  assert.equal(boundedCalc.firstDiv, fullCalc.firstDiv)
})

test("belanjaChart.buildBelanjaChartSeries groups daily and weekly buckets accurately", () => {
  const sample = [
    { tgl_belanja: "2026-12-07", po_to: "KITCHEN", qty_order: 5, total_harga: 100000 },
    { tgl_belanja: "2026-12-07", po_to: "BAR", qty_order: 2, total_harga: 50000 },
    { tgl_belanja: "2026-12-09", po_to: "KITCHEN", qty_order: 3, total_harga: 90000 },
    { tgl_belanja: "2026-12-14", po_to: "OPERASIONAL", qty_order: 1, total_harga: 60000 },
  ]
  const daily = belanjaChart.buildBelanjaChartSeries(sample, "daily")
  assert.equal(daily.buckets.length, 3)
  assert.equal(daily.buckets[0].total, 150000)
  assert.equal(daily.buckets[0].byCatTotal.KITCHEN, 100000)
  assert.equal(daily.buckets[0].byCatTotal.BAR, 50000)
  assert.equal(daily.avgTotal, 100000)
  assert.equal(daily.maxTotal, 150000)

  const weekly = belanjaChart.buildBelanjaChartSeries(sample, "weekly")
  assert.equal(weekly.buckets.length, 2)
  assert.equal(weekly.buckets[0].key, "2026-12-07")
  assert.equal(weekly.buckets[0].total, 240000)
  assert.equal(weekly.buckets[0].totalQty, 10)
  assert.equal(weekly.buckets[1].key, "2026-12-14")
  assert.equal(weekly.buckets[1].total, 60000)

  assert.equal(belanjaChart.formatCompactAxis(1500000, "total"), "Rp1.5jt")
  assert.equal(belanjaChart.formatCompactAxis(250000, "total"), "Rp250rb")
})
