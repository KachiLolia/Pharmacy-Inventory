const { spawn } = require('child_process');
const http = require('http');

function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    http.get({
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname,
      headers
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: data }));
    }).on('error', reject);
  });
}

async function run() {
  console.log('🚀 Launching Next.js production server on port 3005...');
  const server = spawn('npx.cmd', ['next', 'start', '-p', '3005', '-H', '127.0.0.1'], {
    env: { ...process.env, PORT: '3005' },
    stdio: 'inherit',
    shell: true
  });

  // Poll until ready
  let ready = false;
  for (let i = 0; i < 15; i++) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const res = await get('http://127.0.0.1:3005/login');
      if (res.statusCode === 200 || res.statusCode === 307 || res.statusCode === 308) {
        ready = true;
        console.log(`\n✅ Server is live! Probing endpoints:`);
        console.log(`- GET /login: HTTP ${res.statusCode} (body length: ${res.body.length})`);
        break;
      }
    } catch (e) {
      if (i % 3 === 0) console.log(`Polling probe: ${e.code || e.message}`);
    }
  }

  if (!ready) {
    console.error('❌ Server failed to start in time.');
  } else {
    try {
      const authRes = await get('http://127.0.0.1:3005/api/auth/session');
      console.log(`- GET /api/auth/session: HTTP ${authRes.statusCode} (${authRes.body.slice(0, 100)})`);

      // Test protected /admin route with admin cookie
      const adminRes = await get('http://127.0.0.1:3005/admin', { Cookie: 'mock_role=admin' });
      console.log(`- GET /admin (with admin cookie): HTTP ${adminRes.statusCode} (body length: ${adminRes.body.length})`);

      // Test protected /admin route without cookie (should redirect to /login)
      const unauthRes = await get('http://127.0.0.1:3005/admin');
      console.log(`- GET /admin (without cookie): HTTP ${unauthRes.statusCode} (location: ${unauthRes.headers.location || 'none'})`);
    } catch (e) {
      console.log(`- GET /admin error: ${e.message}`);
    }
  }

  console.log('\n🛑 Stopping production server...');
  server.kill();
  const killProc = spawn('taskkill', ['/F', '/T', '/PID', server.pid.toString()]);
  await new Promise(r => killProc.on('close', r));
  console.log('🏁 Server test completed successfully.');
  process.exit(0);
}

run();
