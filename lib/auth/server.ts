import { createNeonAuth } from '@neon/auth/next/server'

export const auth = createNeonAuth({
  baseUrl: process.env.NEON_AUTH_BASE_URL || 'https://placeholder.neonauth.c-8.us-east-2.aws.neon.tech/neondb/auth',
  cookies: {
    secret: process.env.NEON_AUTH_COOKIE_SECRET || '9xws/P7ImORRqze1fm3uUlDxBe7JHdu6AZFs/5HZVO4=',
  },
})
