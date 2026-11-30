import { useState } from "react"
import { Outlet, NavLink } from "react-router-dom"
import { Menu, LayoutDashboard, PackagePlus, PackageMinus, CookingPot } from "lucide-react"
import { Sidebar } from "./Sidebar"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

const mobileNavItems = [
  { to: "/", icon: LayoutDashboard, label: "Beranda", end: true },
  { to: "/barang-masuk", icon: PackagePlus, label: "Masuk", end: false },
  { to: "/barang-keluar", icon: PackageMinus, label: "Keluar", end: false },
  { to: "/produksi", icon: CookingPot, label: "Masak", end: false },
]

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar mobile (tanpa tombol Logout rawan kepencet — Logout aman di dalam drawer) */}
        <header className="lg:hidden flex items-center gap-2 h-14 px-3 bg-white border-b border-border sticky top-0 z-30">
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 -ml-1 cursor-pointer"
            onClick={() => setSidebarOpen(true)}
            aria-label="Buka menu navigasi"
          >
            <Menu className="h-6 w-6" aria-hidden="true" />
          </Button>
          <img src="/logo-square.jpg" alt="Logo Berlaris" className="h-7 w-7 rounded object-contain shrink-0" />
          <span className="text-sm font-bold text-primary truncate flex-1">Inventori Berlaris</span>
        </header>

        <main className="flex-1 overflow-y-auto overflow-x-hidden">
          <div className="p-3 sm:p-4 md:p-6 w-full pb-24 lg:pb-6">
            <Outlet />
          </div>
        </main>

        {/* Bottom Navigation Bar untuk HP (< lg) */}
        <nav
          aria-label="Navigasi cepat mobile"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-border shadow-[0_-2px_10px_rgba(0,0,0,0.06)] grid grid-cols-5 h-16"
        >
          {mobileNavItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
                  isActive ? "text-primary font-bold" : "text-muted-foreground hover:text-foreground"
                )
              }
            >
              <item.icon className="h-5 w-5" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            aria-label="Buka semua menu"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
            <span>Lainnya</span>
          </button>
        </nav>
      </div>
    </div>
  )
}
