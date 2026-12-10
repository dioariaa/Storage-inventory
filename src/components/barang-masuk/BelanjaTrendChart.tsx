import { useMemo, useState } from "react"
import { BarChart3 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatNumber, formatRupiah } from "@/lib/utils"
import type { PoCategoryCode } from "@/lib/importBarangMasuk"
import type { BelanjaHarianRow } from "@/lib/exportBelanjaExcel"
import {
  buildBelanjaChartSeries,
  formatCompactAxis,
  type ChartGranularity,
  type ChartMetric,
} from "@/lib/belanjaChart"

const CAT_ORDER: { key: PoCategoryCode; label: string; color: string; dotClass: string }[] = [
  { key: "KITCHEN", label: "Kitchen", color: "#0d9488", dotClass: "bg-teal-600" },
  { key: "BAR", label: "Bar", color: "#0284c7", dotClass: "bg-sky-600" },
  { key: "STAFF_MEAL", label: "Staff Meal", color: "#f59e0b", dotClass: "bg-amber-500" },
  { key: "OPERASIONAL", label: "Operasional", color: "#64748b", dotClass: "bg-slate-500" },
]

interface Props {
  rows: BelanjaHarianRow[]
}

export function BelanjaTrendChart({ rows }: Props) {
  const [granularity, setGranularity] = useState<ChartGranularity>("daily")
  const [metric, setMetric] = useState<ChartMetric>("total")
  const [activeKey, setActiveKey] = useState<string | null>(null)

  const series = useMemo(
    () => buildBelanjaChartSeries(rows, granularity),
    [rows, granularity]
  )

  const { buckets, avgTotal, avgQty, maxTotal, maxQty } = series
  const maxVal = metric === "total" ? maxTotal : maxQty
  const avgVal = metric === "total" ? avgTotal : avgQty
  const safeMax = maxVal > 0 ? maxVal * 1.15 : 1

  const activeBucket =
    buckets.find((b) => b.key === activeKey) ??
    (buckets.length > 0 ? buckets[buckets.length - 1] : null)

  // Chart layout constants (responsive SVG viewBox)
  const plotHeight = 160
  const padTop = 14
  const padBottom = 26
  const padLeft = 56
  const padRight = 14
  const barSlot = Math.max(38, Math.min(64, Math.floor(640 / Math.max(buckets.length, 1))))
  const svgWidth = Math.max(520, padLeft + padRight + buckets.length * barSlot)
  const svgHeight = padTop + plotHeight + padBottom
  const barWidth = Math.min(34, Math.max(18, barSlot - 14))

  const yFor = (v: number) => padTop + plotHeight - (v / safeMax) * plotHeight
  const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    val: safeMax * ratio,
    y: padTop + plotHeight * (1 - ratio),
  }))

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <BarChart3 className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Grafik Tren Belanja &amp; Kewajaran
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {buckets.length > 0
              ? `Rata-rata per ${granularity === "daily" ? "hari" : "minggu"}: ${
                  metric === "total" ? formatRupiah(avgVal) : `${formatNumber(avgVal)} qty`
                } (${buckets.length} ${granularity === "daily" ? "hari" : "minggu"} tercatat)`
              : "Mengikuti filter tanggal, kategori, dan pencarian barang di atas."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={metric === "total" ? "default" : "ghost"}
              className="h-7 px-2.5 text-[11px] cursor-pointer"
              onClick={() => setMetric("total")}
            >
              Rupiah
            </Button>
            <Button
              type="button"
              size="sm"
              variant={metric === "qty" ? "default" : "ghost"}
              className="h-7 px-2.5 text-[11px] cursor-pointer"
              onClick={() => setMetric("qty")}
            >
              Qty
            </Button>
          </div>
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={granularity === "daily" ? "default" : "ghost"}
              className="h-7 px-2.5 text-[11px] cursor-pointer"
              onClick={() => {
                setGranularity("daily")
                setActiveKey(null)
              }}
            >
              Harian
            </Button>
            <Button
              type="button"
              size="sm"
              variant={granularity === "weekly" ? "default" : "ghost"}
              className="h-7 px-2.5 text-[11px] cursor-pointer"
              onClick={() => {
                setGranularity("weekly")
                setActiveKey(null)
              }}
            >
              Mingguan
            </Button>
          </div>
        </div>
      </div>

      {buckets.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 py-8 text-center text-xs text-slate-500">
          Grafik tren belanja akan tampil otomatis setelah ada data belanja pada rentang tanggal &amp; filter ini.
        </div>
      ) : (
        <>
          {/* Active Bucket Detail Strip */}
          {activeBucket && (
            <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-800">{activeBucket.fullLabel}</span>
                <span className="text-slate-400">·</span>
                <span className="font-bold text-teal-800 tabular-nums">{formatRupiah(activeBucket.total)}</span>
                <span className="text-slate-500 tabular-nums">
                  ({formatNumber(activeBucket.totalQty)} qty · {activeBucket.count} item)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-600">
                {CAT_ORDER.map((c) => {
                  const val =
                    metric === "total" ? activeBucket.byCatTotal[c.key] : activeBucket.byCatQty[c.key]
                  if (val <= 0) return null
                  return (
                    <span key={c.key} className="inline-flex items-center gap-1 tabular-nums">
                      <span className={`inline-block h-2 w-2 rounded-full ${c.dotClass}`} />
                      {c.label}:{" "}
                      <strong className="text-slate-800">
                        {metric === "total" ? formatRupiah(val) : formatNumber(val)}
                      </strong>
                    </span>
                  )
                })}
              </div>
            </div>
          )}

          {/* SVG Stacked Bar Chart */}
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="w-full min-w-[460px] h-auto select-none"
              role="img"
              aria-label="Grafik tren belanja harian dan mingguan"
            >
              {/* Horizontal gridlines & Y labels */}
              {gridTicks.map((t, idx) => (
                <g key={idx}>
                  <line
                    x1={padLeft}
                    x2={svgWidth - padRight}
                    y1={t.y}
                    y2={t.y}
                    stroke="#e2e8f0"
                    strokeWidth={1}
                  />
                  <text
                    x={padLeft - 6}
                    y={t.y + 3.5}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px]"
                  >
                    {formatCompactAxis(t.val, metric)}
                  </text>
                </g>
              ))}

              {/* Stacked Bars */}
              {buckets.map((b, i) => {
                const cx = padLeft + i * barSlot + barSlot / 2
                const x = cx - barWidth / 2
                const isSelected = activeBucket?.key === b.key
                let currentY = padTop + plotHeight

                return (
                  <g
                    key={b.key}
                    className="cursor-pointer"
                    onMouseEnter={() => setActiveKey(b.key)}
                    onClick={() => setActiveKey(b.key)}
                  >
                    {/* Invisible hover hit area */}
                    <rect
                      x={padLeft + i * barSlot}
                      y={padTop}
                      width={barSlot}
                      height={plotHeight + padBottom}
                      fill={isSelected ? "rgba(15, 118, 110, 0.05)" : "transparent"}
                    />
                    {CAT_ORDER.map((c) => {
                      const val = metric === "total" ? b.byCatTotal[c.key] : b.byCatQty[c.key]
                      if (val <= 0) return null
                      const h = Math.max(1.5, (val / safeMax) * plotHeight)
                      currentY -= h
                      return (
                        <rect
                          key={c.key}
                          x={x}
                          y={currentY}
                          width={barWidth}
                          height={h}
                          rx={1.5}
                          fill={c.color}
                          opacity={isSelected ? 1 : 0.85}
                        />
                      )
                    })}
                    <text
                      x={cx}
                      y={padTop + plotHeight + 16}
                      textAnchor="middle"
                      className={
                        isSelected
                          ? "fill-teal-800 text-[10px] font-bold"
                          : "fill-slate-500 text-[10px]"
                      }
                    >
                      {b.label}
                    </text>
                  </g>
                )
              })}

              {/* Average reference line */}
              {avgVal > 0 && (
                <g>
                  <line
                    x1={padLeft}
                    x2={svgWidth - padRight}
                    y1={yFor(avgVal)}
                    y2={yFor(avgVal)}
                    stroke="#d97706"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                  <text
                    x={svgWidth - padRight - 2}
                    y={yFor(avgVal) - 4}
                    textAnchor="end"
                    className="fill-amber-700 text-[9px] font-semibold"
                  >
                    Rata-rata
                  </text>
                </g>
              )}
            </svg>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100 text-[11px] text-slate-600">
            {CAT_ORDER.map((c) => (
              <span key={c.key} className="inline-flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${c.dotClass}`} />
                {c.label}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5 text-amber-700">
              <span className="inline-block w-4 border-t-2 border-dashed border-amber-600" />
              Rata-rata
            </span>
          </div>
        </>
      )}
    </div>
  )
}
