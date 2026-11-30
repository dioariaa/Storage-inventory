import { WifiOff, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getErrorMessage } from "@/lib/utils"

interface QueryErrorStateProps {
  title?: string
  error?: unknown
  onRetry?: () => void
  className?: string
}

export function QueryErrorState({
  title = "Gagal memuat data",
  error,
  onRetry,
  className = "",
}: QueryErrorStateProps) {
  const raw = error ? getErrorMessage(error) : ""
  const isNetwork =
    /failed to fetch|network|timeout|load failed|fetch/i.test(raw)
  const friendlyDesc = isNetwork
    ? "Koneksi internet sedang tidak stabil atau terputus. Pastikan Wi-Fi/data aktif lalu coba lagi."
    : raw || "Terjadi kendala saat mengambil data dari server."

  return (
    <div
      role="alert"
      className={`rounded-xl border border-red-200 bg-red-50/90 p-4 sm:p-5 text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${className}`}
    >
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 rounded-lg bg-red-100 text-red-700 flex items-center justify-center shrink-0 mt-0.5">
          <WifiOff className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-0.5">
          <p className="text-sm font-bold">{title}</p>
          <p className="text-xs text-red-800/90 leading-relaxed">{friendlyDesc}</p>
        </div>
      </div>
      {onRetry && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-10 shrink-0 gap-1.5 border-red-300 bg-white text-red-800 hover:bg-red-100 cursor-pointer"
          onClick={onRetry}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Coba Lagi
        </Button>
      )}
    </div>
  )
}
