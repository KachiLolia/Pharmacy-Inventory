import { query, pool } from './db'
import { auth } from './auth/server'
import { createRealtime, rawSql } from '@neon/realtime/server'

// Neon Realtime instance
export const realtime = process.env.NEON_REALTIME_SECRET
  ? createRealtime({ secret: process.env.NEON_REALTIME_SECRET, db: 'neondb' })
  : null

export { query, pool, auth, rawSql }

/**
 * Call Neon AI Gateway
 */
export async function callNeonAIGateway(prompt: string, model: string = 'gpt-4o-mini') {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL
  const token = process.env.NEON_AI_GATEWAY_TOKEN

  if (!baseUrl || !token) {
    throw new Error('Neon AI Gateway credentials are not configured')
  }

  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }]
    })
  })

  return res.json()
}

/**
 * Call deployed Neon Function
 */
export async function callNeonFunction(functionName: string, path: string = '', options: RequestInit = {}) {
  const branchId = process.env.NEON_BRANCH_ID
  const hostSuffix = process.env.NEON_FUNCTION_HOST_SUFFIX

  if (!branchId || !hostSuffix) {
    throw new Error('Neon Function environment variables are not configured')
  }

  const url = `https://${branchId}-${functionName}${hostSuffix}${path}`
  return fetch(url, options)
}
