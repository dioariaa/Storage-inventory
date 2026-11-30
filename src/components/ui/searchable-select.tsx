import * as React from "react"
import { ChevronsUpDown, Check, Search, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export interface SelectOption {
  id: string
  label: string
  hint?: string
}

interface SearchableSelectProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  emptyText?: string
  className?: string
  disabled?: boolean
  allowClear?: boolean
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = "Pilih...",
  emptyText = "Tidak ada data",
  className,
  disabled,
  allowClear = false,
}: SearchableSelectProps) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [activeIdx, setActiveIdx] = React.useState(0)
  const listRef = React.useRef<HTMLDivElement>(null)

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.hint ?? "").toLowerCase().includes(q)
    )
  }, [options, query])

  const selected = options.find((o) => o.id === value)

  const selectOption = (id: string) => {
    onChange(id)
    setOpen(false)
    setQuery("")
    setActiveIdx(0)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIdx((prev) => Math.min(prev + 1, Math.max(0, filtered.length - 1)))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIdx((prev) => Math.max(prev - 1, 0))
    } else if (e.key === "Enter") {
      e.preventDefault()
      const picked = filtered[activeIdx]
      if (picked) selectOption(picked.id)
    } else if (e.key === "Escape") {
      setOpen(false)
    }
  }

  const clampedIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1))

  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        if (!v) {
          setQuery("")
          setActiveIdx(0)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-expanded={open}
          className={cn(
            "flex h-10 w-full items-center justify-between gap-1 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
            className
          )}
        >
          <span className={cn("truncate text-left flex-1", !selected && "text-muted-foreground")}>
            {selected?.label ?? placeholder}
          </span>
          {allowClear && selected && !disabled && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Hapus pilihan"
              onClick={(e) => {
                e.stopPropagation()
                onChange("")
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  e.stopPropagation()
                  onChange("")
                }
              }}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted shrink-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}
          <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[220px] p-0 max-w-sm" align="start">
        <div className="p-2 border-b border-border">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" aria-hidden="true" />
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActiveIdx(0)
              }}
              onKeyDown={handleKeyDown}
              placeholder="Ketik untuk mencari..."
              aria-label="Cari opsi"
              className="h-9 w-full rounded-md border border-input bg-transparent pl-8 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
        </div>
        <div ref={listRef} className="max-h-60 overflow-y-auto p-1" role="listbox">
          {filtered.length === 0 ? (
            <p className="px-2 py-4 text-sm text-muted-foreground text-center">{emptyText}</p>
          ) : (
            filtered.map((o, idx) => (
              <button
                key={o.id}
                type="button"
                role="option"
                aria-selected={value === o.id}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => selectOption(o.id)}
                className={cn(
                  "relative flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-2 text-sm outline-none transition-colors",
                  idx === clampedIdx && "bg-accent text-accent-foreground",
                  value === o.id && "font-semibold"
                )}
              >
                <span className="truncate text-left flex-1">{o.label}</span>
                {o.hint && (
                  <span className="text-xs text-muted-foreground ml-2 shrink-0">{o.hint}</span>
                )}
                {value === o.id && <Check className="h-4 w-4 ml-2 shrink-0 text-primary" aria-hidden="true" />}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
