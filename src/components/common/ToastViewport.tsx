import { CheckCircle2, AlertTriangle, Info, X } from "lucide-react"
import { useToastStore } from "@/stores/toastStore"
import { cn } from "@/lib/utils"

export function ToastViewport() {
  const { toasts, dismissToast } = useToastStore()
  if (toasts.length === 0) return null

  return (
    <div
      aria-live="polite"
      className="fixed top-16 right-3 left-3 sm:left-auto sm:top-auto sm:bottom-5 sm:right-5 z-[60] flex flex-col gap-2 sm:max-w-sm pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.variant === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto rounded-xl border shadow-lg px-3.5 py-3 text-sm flex items-start gap-2.5 animate-in fade-in slide-in-from-top-2 sm:slide-in-from-bottom-2 duration-200",
            t.variant === "success" && "bg-emerald-950 text-white border-emerald-800",
            t.variant === "error" && "bg-red-950 text-white border-red-800",
            t.variant === "info" && "bg-slate-900 text-white border-slate-700"
          )}
        >
          {t.variant === "success" ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          ) : t.variant === "error" ? (
            <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <Info className="h-4 w-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <span className="flex-1 text-xs sm:text-sm leading-snug">{t.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Tutup notifikasi"
            className="text-white/70 hover:text-white p-0.5 rounded cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}
