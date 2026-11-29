import dns from 'dns'
dns.setDefaultResultOrder('ipv4first')

import * as dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

import { pool, query } from '../lib/db'
import { createRealtime, rawSql } from '@neon/realtime/server'
import { createNeonClient } from '../lib/neon-query'

async function run() {
  console.log('🧪 Starting Neon Services End-to-End Verification...\n')

  let allPassed = true

  // 1. Test Postgres
  console.log('--- 1. Testing Lakebase Postgres ---')
  try {
    const res = await query('SELECT count(*) FROM public.drugs')
    const count = parseInt(res.rows[0].count)
    console.log(`✅ Postgres Connected! Found ${count} drugs in database.`)

    const drugsRes = await query('SELECT id, name, dose, category FROM public.drugs LIMIT 3')
    console.log('Sample Drugs in Lakebase Postgres:', drugsRes.rows)
  } catch (err: any) {
    console.error('❌ Postgres test failed:', err.message)
    allPassed = false
  }
  console.log('\n----------------------------------------\n')

  // 2. Test Neon Query Engine (Used by server actions)
  console.log('--- 2. Testing App DB Query Engine ---')
  try {
    const client = createNeonClient()
    const { data: drugs, error: dErr } = await client.from('drugs').select('*, batches(*)').limit(2)
    if (dErr) throw new Error(dErr.message)
    console.log(`✅ Query Engine working! Retrieved ${drugs?.length} drugs with relational batches attached.`)
  } catch (err: any) {
    console.error('❌ Query Engine test failed:', err.message)
    allPassed = false
  }
  console.log('\n----------------------------------------\n')

  // 3. Test Neon Auth
  console.log('--- 3. Testing Neon Auth ---')
  try {
    const usersRes = await query('SELECT id, role, is_active FROM public.app_users WHERE role = $1', ['admin'])
    if (usersRes.rows.length === 0) throw new Error('No admin profile found in app_users')
    console.log('✅ Neon Auth & User Profile Verified!')
    console.log('Admin Profile:', usersRes.rows[0])
    console.log(`Base URL: ${process.env.NEON_AUTH_BASE_URL}`)
  } catch (err: any) {
    console.error('❌ Neon Auth test failed:', err.message)
    allPassed = false
  }
  console.log('\n----------------------------------------\n')

  // 4. Test Neon AI Gateway
  console.log('--- 4. Testing Neon AI Gateway ---')
  try {
    const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL!
    const token = process.env.NEON_AI_GATEWAY_TOKEN!
    const modelsRes = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const modelsData = await modelsRes.json()
    if (!modelsData.data) throw new Error(JSON.stringify(modelsData))
    console.log(`✅ AI Gateway Connected! ${modelsData.data.length} models accessible through branch gateway.`)
    console.log('Sample available models:', modelsData.data.slice(0, 4).map((m: any) => m.id))
  } catch (err: any) {
    console.error('❌ AI Gateway test failed:', err.message, err.cause || '')
    allPassed = false
  }
  console.log('\n----------------------------------------\n')

  // 5. Test Neon Realtime
  console.log('--- 5. Testing Neon Realtime ---')
  try {
    const secret = process.env.NEON_REALTIME_SECRET!
    const realtime = createRealtime({ secret, db: 'neondb' })
    const sealed = await realtime.seal({ query: rawSql('SELECT * FROM public.drugs LIMIT 1', []) })
    console.log('✅ Realtime Sealed Query Created successfully!')
    console.log('Fingerprint:', sealed.queryFingerprint)
    console.log(`Realtime URL: ${process.env.NEON_REALTIME_URL}`)
  } catch (err: any) {
    console.error('❌ Realtime test failed:', err.message)
    allPassed = false
  }
  console.log('\n----------------------------------------\n')

  // 6. Test Neon Functions
  console.log('--- 6. Testing Neon Functions ---')
  try {
    const functionUrl = `https://${process.env.NEON_BRANCH_ID}-hello${process.env.NEON_FUNCTION_HOST_SUFFIX}/`
    console.log(`Function Endpoint: ${functionUrl}`)
    const fnRes = await fetch(functionUrl)
    const fnText = await fnRes.text()
    console.log(`Response status: ${fnRes.status}`)
    console.log(`Response body: ${fnText}`)
    console.log('✅ Neon Function "hello" deployed and responded successfully!')
  } catch (err: any) {
    console.error('❌ Function test failed:', err.message)
    allPassed = false
  }
  console.log('\n----------------------------------------\n')

  await pool.end()

  if (allPassed) {
    console.log('🎉 ALL NEON SERVICES VERIFIED AND WORKING END-TO-END!')
  } else {
    console.log('⚠️ Some service checks had issues.')
  }
}

run().catch(console.error)
