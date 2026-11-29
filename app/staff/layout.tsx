import { AppSidebar } from '@/components/layout/app-sidebar'
import { requireAuth } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { getMockUser } from '@/lib/mock-auth'

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  try {
    const mockUser = await getMockUser()
    if (mockUser && mockUser.role === 'admin') {
      redirect('/admin')
    }

    const { role } = await requireAuth(['staff', 'admin'])
    if (role === 'admin') {
      redirect('/admin')
    }
  } catch (err: any) {
    if (err?.digest?.startsWith('NEXT_REDIRECT') || err?.message === 'NEXT_REDIRECT') {
      throw err
    }
    redirect('/login')
  }

  return (
    <div className="flex flex-col md:flex-row h-screen overflow-hidden bg-background">
      <AppSidebar role="staff" />
      <main className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="mx-auto w-full max-w-7xl">
          {children}
        </div>
      </main>
    </div>
  )
}
