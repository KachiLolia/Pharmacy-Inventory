import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@/lib/auth/server'

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // 1. Check if user has a mock_role cookie
  const mockRole = request.cookies.get('mock_role')?.value
  const isAdminRoute = pathname.startsWith('/admin')
  const isStaffRoute = pathname.startsWith('/staff')
  const isAuthPage = pathname.startsWith('/login')

  if (mockRole) {
    if (isAuthPage) {
      return NextResponse.redirect(new URL(`/${mockRole}`, request.url))
    }
    if (mockRole === 'staff' && isAdminRoute) {
      return NextResponse.redirect(new URL('/staff', request.url))
    }
    if (mockRole === 'admin' && isStaffRoute) {
      return NextResponse.redirect(new URL('/admin', request.url))
    }
    return NextResponse.next()
  }

  // 2. Check Neon Auth session
  try {
    const { data: session } = await (auth as any).getSession({
      fetchOptions: {
        headers: Object.fromEntries(request.headers.entries())
      }
    })
    if (session?.user) {
      if (isAuthPage) {
        return NextResponse.redirect(new URL('/admin', request.url))
      }
      return NextResponse.next()
    }
  } catch {}

  // 3. Block unauthenticated access to protected routes
  if (isAdminRoute || isStaffRoute) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  return NextResponse.next()
}

export default proxy

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
