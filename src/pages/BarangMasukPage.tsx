import { useSearchParams } from "react-router-dom"
import { PackagePlus, FileSpreadsheet, ClipboardList, TrendingUp } from "lucide-react"
import { PageHeader } from "@/components/common/PageHeader"
import { Button } from "@/components/ui/button"
import { BarangMasukExcelGrid } from "@/components/barang-masuk/BarangMasukExcelGrid"
import { BarangMasukRekap } from "@/components/barang-masuk/BarangMasukRekap"
import { BarangMasukPantauHarga } from "@/components/barang-masuk/BarangMasukPantauHarga"

type BarangMasukTab = "sheet" | "rekap" | "harga"

export function BarangMasukPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const paramTab = searchParams.get("tab")
  const tab: BarangMasukTab =
    paramTab === "rekap" || paramTab === "harga" ? paramTab : "sheet"

  const selectTab = (next: BarangMasukTab) => {
    if (next === "sheet") {
      setSearchParams({}, { replace: true })
    } else {
      setSearchParams({ tab: next }, { replace: true })
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        icon={PackagePlus}
        title="Barang Masuk & Belanja Harian"
        description="Input & import PO ala Excel, rekap pengeluaran, dan deteksi otomatis kenaikan/penurunan harga."
      >
        <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1" role="tablist">
          <Button
            type="button"
            role="tab"
            aria-selected={tab === "sheet"}
            size="sm"
            variant={tab === "sheet" ? "default" : "ghost"}
            className="h-9 gap-1.5 cursor-pointer"
            onClick={() => selectTab("sheet")}
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Lembar Input (Excel)</span>
            <span className="sm:hidden">Input</span>
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={tab === "rekap"}
            size="sm"
            variant={tab === "rekap" ? "default" : "ghost"}
            className="h-9 gap-1.5 cursor-pointer"
            onClick={() => selectTab("rekap")}
          >
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Rekap Belanja</span>
            <span className="sm:hidden">Rekap</span>
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={tab === "harga"}
            size="sm"
            variant={tab === "harga" ? "default" : "ghost"}
            className="h-9 gap-1.5 cursor-pointer"
            onClick={() => selectTab("harga")}
          >
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
            Pantau Harga
          </Button>
        </div>
      </PageHeader>

      <div className={tab === "sheet" ? "block" : "hidden"}>
        <BarangMasukExcelGrid />
      </div>
      {tab === "rekap" && <BarangMasukRekap />}
      {tab === "harga" && <BarangMasukPantauHarga />}
    </div>
  )
}
