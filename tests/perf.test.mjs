import assert from "node:assert/strict"
import { test } from "node:test"
import { createRequire } from "node:module"
import path from "node:path"
import { performance } from "node:perf_hooks"

const require = createRequire(import.meta.url)
const jiti = require("jiti")(process.cwd(), {
  alias: { "@": path.join(process.cwd(), "src") },
})

const variance = jiti("./src/lib/varianceCheck.ts")
const importPo = jiti("./src/lib/importBarangMasuk.ts")
const priceTracker = jiti("./src/lib/priceTracker.ts")
const kitchenTpl = jiti("./src/lib/kitchenMutasiTemplate.ts")

test("PERF-01: Variance parsing & computation on 200 items x 31 days stays under 1500ms", () => {
  const bahanList = Array.from({ length: 200 }, (_, i) => ({
    id: `b-${i}`,
    nama: `BAHAN SYNTHETIC ${i} @1000GR`,
    satuan: "GR",
    division: i % 2 === 0 ? "bar" : "kitchen",
    jenis: i % 3 === 0 ? "BAHAN_PRODUKSI" : "BAHAN_BAKU",
    is_active: true,
    stok_awal: 5000,
  }))

  const dates = Array.from({ length: 31 }, (_, d) => `2026-11-${String(d + 1).padStart(2, "0")}`)
  const h1 = ["NO", "ITEM (PORSI)", "STOC", ...dates.flatMap((d) => [d, "", ""])]
  const h2 = ["", "", "", ...dates.flatMap(() => ["IN", "OUT", "Balance"])]
  const dataRows = bahanList.map((b, idx) => {
    let bal = 5000
    const cells = dates.flatMap((_d, di) => {
      const inn = di % 3 === 0 ? 100 : 0
      const out = 50 + (idx % 10)
      bal += inn - out
      return [inn, out, bal]
    })
    return [idx + 1, b.nama, 5000, ...cells]
  })

  const heapBefore = process.memoryUsage().heapUsed
  const t0 = performance.now()

  const parsed = variance.parseOpnameRows([h1, h2, ...dataRows])
  assert.equal(parsed.error, null)
  assert.equal(parsed.rows.length, 200)

  for (let i = 0; i < parsed.rows.length; i++) {
    const matched = variance.findBahanMatch(parsed.rows[i].nama, bahanList)
    assert.ok(matched)
    const sys = {
      stokAwal: 5000,
      flows: new Map(dates.map((d, di) => [d, { in: di % 3 === 0 ? 100 : 0, out: 50 + (i % 10) }])),
    }
    const calc = variance.computeVariance(parsed.rows[i], dates, sys, dates[dates.length - 1])
    assert.equal(calc.variance, 0)
  }

  const elapsedMs = performance.now() - t0
  const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024)
  console.log(`PERF-01 (200x31 variance): ${elapsedMs.toFixed(1)} ms, heap delta: ${heapDeltaMb.toFixed(2)} MB`)
  assert.ok(elapsedMs < 1500, `Expected < 1500ms, got ${elapsedMs.toFixed(1)}ms`)
})

test("PERF-02: Price tracker buildPriceTrends on 10,000 belanja_harian rows stays under 1500ms", () => {
  const rows = Array.from({ length: 10000 }, (_, i) => {
    const itemIdx = i % 250
    const day = (i % 28) + 1
    const month = ((Math.floor(i / 250)) % 12) + 1
    return {
      id: `row-${i}`,
      tgl_belanja: `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      nama_barang: `ITEM BELANJA ${itemIdx}`,
      vendor: `VENDOR ${i % 15}`,
      harga_satuan: 10000 + (i % 5) * 500,
      po_to: itemIdx % 2 === 0 ? "BAR" : "KITCHEN",
      qty_order: 2,
      satuan_order: "KG",
      total_harga: (10000 + (i % 5) * 500) * 2,
      status_bayar: "OK",
      tgl_payment: "2026-12-01",
      bahan_baku_id: `b-${itemIdx}`,
      qty_masuk_stok: 2000,
      satuan_stok: "GR",
      transaksi_id: `trx-${i}`,
      catatan: null,
    }
  })

  const t0 = performance.now()
  const trends = priceTracker.buildPriceTrends(rows)
  const elapsedMs = performance.now() - t0
  console.log(`PERF-02 (10k price trends): ${elapsedMs.toFixed(1)} ms, items: ${trends.length}`)
  assert.equal(trends.length, 250)
  assert.ok(elapsedMs < 1500, `Expected < 1500ms, got ${elapsedMs.toFixed(1)}ms`)
})

test("PERF-03: PO Excel parse & matching on 500 rows x 200 master items stays under 1500ms", () => {
  const master = Array.from({ length: 200 }, (_, i) => ({
    id: `b-${i}`,
    nama: `BAHAN MASTER ${i} @1000GR`,
    satuan: "GR",
    division: i % 2 === 0 ? "bar" : "kitchen",
    jenis: "BAHAN_BAKU",
    is_active: true,
    stok_awal: 0,
    minimum_stok: null,
    created_at: "",
    updated_at: "",
    created_by: null,
  }))

  const poRows = [
    ["REQUEST ORDER", "NAMA BARANG", "VENDOR", "HARGA", "PO TO", "QTY ORDER", "SATUAN", "TOTAL", "CHECKLIST"],
    ...Array.from({ length: 500 }, (_, i) => {
      const mIdx = i % 200
      return [
        "2026-12-06",
        `BAHAN MASTER ${mIdx}`,
        "VENDOR A",
        "Rp 25.000",
        mIdx % 2 === 0 ? "BAR" : "KITCHEN",
        2,
        "KG",
        "50.000",
        "OK",
      ]
    }),
  ]

  const t0 = performance.now()
  const parsed = importPo.parsePoExcelRows(poRows)
  assert.equal(parsed.error, null)
  assert.equal(parsed.rows.length, 500)
  for (const r of parsed.rows) {
    const m = importPo.matchPoItemToBahan(r.rawNama, r.division, master)
    assert.ok(m)
    const c = importPo.convertPoQty(r.qtyOrder, r.satuanOrder, r.rawNama, m.satuan)
    assert.equal(c.qtyConverted, 2000)
  }
  const elapsedMs = performance.now() - t0
  console.log(`PERF-03 (500 PO rows x 200 master): ${elapsedMs.toFixed(1)} ms`)
  assert.ok(elapsedMs < 1500, `Expected < 1500ms, got ${elapsedMs.toFixed(1)}ms`)
})

test("PERF-04: Kitchen mutasi template builder on 300 items stays under 200ms", () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({
    id: `k-${i}`,
    nama: i === 0 ? "BUNTUT SAPI @150GR" : `KITCHEN ITEM ${i}`,
    satuan: "GR",
    division: "kitchen",
    jenis: i % 2 === 0 ? "BAHAN_PRODUKSI" : "BAHAN_BAKU",
    saldoAwal: 100,
    saldoAkhir: 90,
    cells: { "2026-12-06": { in: 10, out: 20 } },
  }))
  const t0 = performance.now()
  const res = kitchenTpl.buildKitchenTemplateSections(rows)
  const elapsedMs = performance.now() - t0
  console.log(`PERF-04 (300 kitchen template items): ${elapsedMs.toFixed(1)} ms`)
  assert.ok(res.sections.length === 3)
  assert.ok(elapsedMs < 200, `Expected < 200ms, got ${elapsedMs.toFixed(1)}ms`)
})
