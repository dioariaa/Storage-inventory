import { lazy, Suspense } from "react"
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { queryClient } from "@/lib/queryClient"
import { AuthProvider } from "@/providers/AuthProvider"
import { ErrorBoundary } from "@/components/common/ErrorBoundary"
import { ToastViewport } from "@/components/common/ToastViewport"
import { PrivateRoute, AdminRoute } from "@/components/auth/PrivateRoute"
import { AppLayout } from "@/components/layout/AppLayout"
import { LoginPage } from "@/pages/LoginPage"

const DashboardPage = lazy(() => import("@/pages/DashboardPage").then((m) => ({ default: m.DashboardPage })))
const BarangMasukPage = lazy(() => import("@/pages/BarangMasukPage").then((m) => ({ default: m.BarangMasukPage })))
const BarangKeluarPage = lazy(() => import("@/pages/BarangKeluarPage").then((m) => ({ default: m.BarangKeluarPage })))
const ProduksiPage = lazy(() => import("@/pages/ProduksiPage").then((m) => ({ default: m.ProduksiPage })))
const BomPage = lazy(() => import("@/pages/BomPage").then((m) => ({ default: m.BomPage })))
const BahanBakuPage = lazy(() => import("@/pages/BahanBakuPage").then((m) => ({ default: m.BahanBakuPage })))
const MenuPage = lazy(() => import("@/pages/MenuPage").then((m) => ({ default: m.MenuPage })))
const RecipePage = lazy(() => import("@/pages/RecipePage").then((m) => ({ default: m.RecipePage })))
const RiwayatPage = lazy(() => import("@/pages/RiwayatPage").then((m) => ({ default: m.RiwayatPage })))
const RekapMutasiPage = lazy(() => import("@/pages/RekapMutasiPage").then((m) => ({ default: m.RekapMutasiPage })))
const VariancePage = lazy(() => import("@/pages/VariancePage").then((m) => ({ default: m.VariancePage })))
const BackupDatabasePage = lazy(() => import("@/pages/BackupDatabasePage").then((m) => ({ default: m.BackupDatabasePage })))

function PageFallback() {
  return (
    <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
      Memuat halaman...
    </div>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            <Suspense fallback={<PageFallback />}>
              <Routes>
                {/* Public */}
                <Route path="/login" element={<LoginPage />} />

                {/* Protected */}
                <Route element={<PrivateRoute />}>
                  <Route element={<AppLayout />}>
                    <Route index element={<DashboardPage />} />
                    <Route path="barang-masuk" element={<BarangMasukPage />} />
                    <Route path="barang-keluar" element={<BarangKeluarPage />} />
                    <Route path="produksi" element={<ProduksiPage />} />
                    <Route path="riwayat" element={<RiwayatPage />} />

                    {/* Admin-only routes */}
                    <Route element={<AdminRoute />}>
                      <Route path="bahan-baku" element={<BahanBakuPage />} />
                      <Route path="bom" element={<BomPage />} />
                      <Route path="menu" element={<MenuPage />} />
                      <Route path="recipe" element={<RecipePage />} />
                      <Route path="rekap-mutasi" element={<RekapMutasiPage />} />
                      <Route path="variance" element={<VariancePage />} />
                      <Route path="backup" element={<BackupDatabasePage />} />
                    </Route>
                  </Route>
                </Route>

                {/* Catch-all */}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
          <ToastViewport />
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  )
}
