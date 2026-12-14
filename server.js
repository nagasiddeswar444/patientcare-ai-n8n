const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8080);
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook/patientcare-ai';
const N8N_TEST_WEBHOOK_URL = process.env.N8N_TEST_WEBHOOK_URL || 'http://localhost:5678/webhook-test/patientcare-ai';
const FRONTEND_INDEX = path.join(__dirname, 'frontend', 'index.html');

function proxyToN8n(req, res, targetUrl) {
  const target = new URL(targetUrl);
  const headers = { ...req.headers, host: target.host };
  delete headers['content-length'];
  delete headers['accept-encoding'];
  // Preserve content-length if present for multipart boundaries
  if (req.headers['content-length']) {
    headers['content-length'] = req.headers['content-length'];
  }

  const proxyReq = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      path: target.pathname + target.search,
      method: 'POST',
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 200, {
        'Content-Type': proxyRes.headers['content-type'] || 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        status: 'error',
        language: 'English',
        diagnosis: {},
        simple_explanation: '',
        medications: [],
        medication_schedule: { morning: [], afternoon: [], evening: [], night: [] },
        dietary_guidelines: { dos: [], donts: [], allergy_warnings: [] },
        recovery_instructions: [],
        red_flag_symptoms: [],
        follow_up: {},
        whatsapp_reminder: '',
        sms_reminder: '',
        uncertainties: [`Unable to reach n8n webhook at ${targetUrl}: ${err.message}`],
        safety_warnings: [
          'The n8n workflow backend is currently unreachable. Please check that n8n is running and active, or consult your original hospital discharge sheet.'
        ],
      })
    );
  });

  req.pipe(proxyReq);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    fs.readFile(FRONTEND_INDEX, (err, html) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Failed to load frontend/index.html');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, target: N8N_WEBHOOK_URL, testTarget: N8N_TEST_WEBHOOK_URL }));
    return;
  }

  if (req.method === 'POST' && req.url === '/api/care-plan') {
    proxyToN8n(req, res, N8N_WEBHOOK_URL);
    return;
  }

  if (req.method === 'POST' && req.url === '/api/care-plan-test') {
    proxyToN8n(req, res, N8N_TEST_WEBHOOK_URL);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`PatientCare AI demo proxy listening on http://localhost:${PORT} -> ${N8N_WEBHOOK_URL}`);
});
