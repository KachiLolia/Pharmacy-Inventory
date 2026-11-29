import { AppSidebar } from '@/components/layout/app-sidebar'
import { createClient, requireAuth } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { getMockUser } from '@/lib/mock-auth'
import { AgentCopilot } from '@/components/agent-copilot'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  try {
    const mockUser = await getMockUser()
    if (mockUser && mockUser.role === 'staff') {
      redirect('/staff')
    }

    const { role } = await requireAuth(['admin'])
    if (role !== 'admin') {
      redirect('/staff')
    }
  } catch (err: any) {
    if (err?.digest?.startsWith('NEXT_REDIRECT') || err?.message === 'NEXT_REDIRECT') {
      throw err
    }
    redirect('/login')
  }

  return (
    <div className="flex flex-col md:flex-row h-screen overflow-hidden bg-background">
      <AppSidebar role="admin" />
      <main className="flex-1 overflow-y-auto p-4 md:p-8 relative">
        <div className="mx-auto w-full max-w-7xl">
          {children}
        </div>
        <AgentCopilot />
      </main>
    </div>
  )
}
