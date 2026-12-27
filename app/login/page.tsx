'use client'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { useState } from 'react'
import { login } from './actions'
import { Eye, EyeOff, ShieldCheck, UserCheck, Loader2 } from 'lucide-react'

const QUICK_ACCOUNTS = {
  admin: {
    label: 'Admin Portal',
    email: 'admin@pharmly.demo',
    password: 'password123',
  },
  staff: {
    label: 'Staff Portal',
    email: 'staff@pharmly.demo',
    password: 'password123',
  },
} as const

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [loadingRole, setLoadingRole] = useState<'admin' | 'staff' | 'form' | null>(null)

  const handleSubmit = async (formData: FormData) => {
    setError(null)
    setLoadingRole('form')
    const result = await login(formData)
    if (result?.error) {
      setError(result.error)
      setLoadingRole(null)
    }
  }

  const handleQuickLogin = async (role: 'admin' | 'staff') => {
    const account = QUICK_ACCOUNTS[role]
    setEmail(account.email)
    setPassword(account.password)
    setError(null)
    setLoadingRole(role)

    const formData = new FormData()
    formData.set('email', account.email)
    formData.set('password', account.password)

    const result = await login(formData)
    if (result?.error) {
      setError(result.error)
      setLoadingRole(null)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl font-bold">Pharmly</CardTitle>
          <CardDescription>Sign in to your account or use quick access below</CardDescription>
        </CardHeader>
        <form action={handleSubmit}>
          <CardContent className="space-y-4">
            {error && (
              <div className="bg-red-50 text-red-500 p-3 rounded-md text-sm">
                {error}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                required
                placeholder="admin@pharmly.demo"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input 
                  id="password" 
                  name="password" 
                  type={showPassword ? "text" : "password"} 
                  required 
                  className="pr-10"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700 focus:outline-none"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <Button type="submit" className="w-full" disabled={loadingRole !== null}>
              {loadingRole === 'form' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Sign In
            </Button>
            
            <div className="space-y-2.5 pt-2 border-t">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Quick Login (Demo Access)
              </p>

              <div className="grid grid-cols-1 gap-2">
                <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 p-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium">
                      <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                      <span>{QUICK_ACCOUNTS.admin.label}</span>
                    </div>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {QUICK_ACCOUNTS.admin.email} • {QUICK_ACCOUNTS.admin.password}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={loadingRole !== null}
                    onClick={() => handleQuickLogin('admin')}
                  >
                    {loadingRole === 'admin' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Login as Admin
                  </Button>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 p-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium">
                      <UserCheck className="h-4 w-4 text-primary shrink-0" />
                      <span>{QUICK_ACCOUNTS.staff.label}</span>
                    </div>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {QUICK_ACCOUNTS.staff.email} • {QUICK_ACCOUNTS.staff.password}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingRole !== null}
                    onClick={() => handleQuickLogin('staff')}
                  >
                    {loadingRole === 'staff' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Login as Staff
                  </Button>
                </div>
              </div>
            </div>
          </CardContent>
          <CardFooter className="pt-0">
            <p className="text-xs text-muted-foreground text-center w-full">
              Or enter any email with &quot;admin&quot; for Admin, or any other email for Staff (any password).
            </p>
          </CardFooter>
        </form>
      </Card>
    </div>
  )
}
