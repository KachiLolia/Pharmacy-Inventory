import { auth } from '@/lib/auth/server'

export default auth.middleware({
  loginUrl: '/login',
  publicRoutes: [
    '/',
    '/login',
    '/api/auth',
    '/api/cron/process-alerts',
    '/api/otc/upload',
    '/api/chat'
  ],
})

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
