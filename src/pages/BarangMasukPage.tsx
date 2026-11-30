import { useState } from "react"
import { PackagePlus, FileSpreadsheet, ClipboardList } from "lucide-react"
import { PageHeader } from "@/components/common/PageHeader"
import { Button } from "@/components/ui/button"
import { BarangMasukExcelGrid } from "@/components/barang-masuk/BarangMasukExcelGrid"
import { BarangMasukRekap } from "@/components/barang-masuk/BarangMasukRekap"

export function BarangMasukPage() {
  const [tab, setTab] = useState<"sheet" | "rekap">("sheet")

  return (
    <div className="space-y-5">
      <PageHeader
        icon={PackagePlus}
        title="Barang Masuk & Belanja Harian"
        description="Input & import PO ala Excel. Item BAR & KITCHEN otomatis masuk stok; STAFF MEAL & OPERASIONAL dicatat sebagai laporan saja."
      >
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1" role="tablist">
          <Button
            type="button"
            role="tab"
            aria-selected={tab === "sheet"}
            size="sm"
            variant={tab === "sheet" ? "default" : "ghost"}
            className="h-9 gap-1.5 cursor-pointer"
            onClick={() => setTab("sheet")}
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            Lembar Input (Excel)
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={tab === "rekap"}
            size="sm"
            variant={tab === "rekap" ? "default" : "ghost"}
            className="h-9 gap-1.5 cursor-pointer"
            onClick={() => setTab("rekap")}
          >
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            Rekap Belanja
          </Button>
        </div>
      </PageHeader>

      <div className={tab === "sheet" ? "block" : "hidden"}>
        <BarangMasukExcelGrid />
      </div>
      {tab === "rekap" && <BarangMasukRekap />}
    </div>
  )
}
