import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { Eye, EyeOff } from "lucide-react"
import { useAuthStore } from "@/stores/authStore"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

function toFriendlyAuthError(raw: string): string {
  if (/invalid login credentials/i.test(raw)) {
    return "Email atau password salah. Periksa kembali lalu coba lagi."
  }
  if (/user already registered/i.test(raw)) {
    return "Email ini sudah terdaftar. Silakan langsung masuk."
  }
  if (/failed to fetch|network/i.test(raw)) {
    return "Tidak dapat terhubung ke server. Periksa koneksi internet Anda."
  }
  return raw
}

export function LoginPage() {
  const navigate = useNavigate()
  const { signIn, signUp } = useAuthStore()
  const [isRegister, setIsRegister] = useState(false)
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setSuccessMsg(null)

    const cleanEmail = email.trim()

    if (isRegister) {
      if (!fullName.trim()) {
        setError("Nama lengkap wajib diisi.")
        setLoading(false)
        return
      }
      const { error: signUpError } = await signUp(cleanEmail, password, fullName.trim(), "staff")
      if (signUpError) {
        setError(toFriendlyAuthError(signUpError))
      } else if (useAuthStore.getState().session) {
        navigate("/")
      } else {
        const { error: signInError } = await signIn(cleanEmail, password)
        if (signInError) {
          setSuccessMsg("Pendaftaran berhasil! Silakan masuk dengan akun Anda.")
          setIsRegister(false)
        } else {
          navigate("/")
        }
      }
    } else {
      const { error: signInError } = await signIn(cleanEmail, password)
      if (signInError) {
        setError(toFriendlyAuthError(signInError))
      } else {
        navigate("/")
      }
    }
    setLoading(false)
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-amber-50 to-orange-50 p-4">
      <Card className="w-full max-w-md shadow-lg">
        <CardHeader className="text-center">
          <div className="flex justify-center mb-3">
            <img src="/logo-square.jpg" alt="Logo Berlaris" className="h-20 w-20 rounded object-contain" />
          </div>
          <CardTitle className="text-2xl">Berlaris Kopi &amp; Resto</CardTitle>
          <CardDescription>
            {isRegister ? "Daftar Akun Pengguna Baru" : "Sistem Inventori Berlaris"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div role="alert" className="bg-destructive/10 text-destructive text-sm p-3 rounded-md">
                {error}
              </div>
            )}
            {successMsg && (
              <div role="status" className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded-md">
                {successMsg}
              </div>
            )}

            {isRegister && (
              <div className="space-y-2">
                <Label htmlFor="fullName">Nama Lengkap</Label>
                <Input
                  id="fullName"
                  type="text"
                  placeholder="Contoh: Barista Budi"
                  className="h-11"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  autoComplete="name"
                />
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="nama@berlaris.com"
                className="h-11"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder={isRegister ? "Minimal 6 karakter" : "Masukkan password Anda"}
                  className="h-11 pr-11"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Sembunyikan password" : "Lihat password"}
                  className="absolute right-1 top-1 h-9 w-9 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <Button type="submit" className="w-full h-11 font-semibold cursor-pointer" disabled={loading}>
              {loading
                ? isRegister
                  ? "Mendaftarkan akun..."
                  : "Memeriksa akun..."
                : isRegister
                  ? "Daftar Akun"
                  : "Masuk"}
            </Button>

            <div className="text-center pt-2">
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline py-1 cursor-pointer"
                onClick={() => {
                  setIsRegister((v) => !v)
                  setError(null)
                  setSuccessMsg(null)
                }}
              >
                {isRegister
                  ? "Sudah punya akun? Masuk di sini"
                  : "Belum punya akun? Daftar akun baru di sini"}
              </button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
