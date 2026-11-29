'use server'

import { createClient } from '@/lib/supabase/server'
import { setMockUser, clearMockUser } from '@/lib/mock-auth'
import { redirect } from 'next/navigation'

export async function login(formData: FormData): Promise<{ error?: string } | void> {
  const email = (formData.get('email') as string) || ''
  const password = (formData.get('password') as string) || ''

  try {
    const role = email.toLowerCase().includes('admin') ? 'admin' : 'staff'
    await setMockUser(role)

    const supabase = await createClient()
    const res = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    if ((res as any)?.error) {
      return { error: (res as any).error.message || 'Invalid email or password' }
    }

    redirect(`/${role}`)
  } catch (err: any) {
    if (err?.digest?.startsWith('NEXT_REDIRECT') || err?.message === 'NEXT_REDIRECT') {
      throw err
    }
    return { error: err?.message || 'Login failed' }
  }
}

export async function logout() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  await clearMockUser()
  redirect('/login')
}
