const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode        = require('qrcode-terminal');
const QRCode        = require('qrcode');
const axios         = require('axios');
const http          = require('http');
const fs            = require('fs');
const path          = require('path');

const { registerListeners, markAiSend }     = require('./listener');
const { sendHumanlike, sendHumanlikeMedia } = require('./sender');

const DEVICE_ID        = process.env.DEVICE_ID        || 'device-01';

// Kill proses Chromium lama lalu hapus lock files agar tidak error "browser already running"
function clearChromiumLocks(deviceId) {
    const { execSync } = require('child_process');
    const sessionDir = path.join(__dirname, '.wwebjs_auth', `session-${deviceId}`);

    // 1. Baca PID dari SingletonLock — handle symlink (Linux default) dan regular file
    const singletonLock = path.join(sessionDir, 'SingletonLock');
    try {
        if (fs.existsSync(singletonLock)) {
            let pid = null;
            try {
                const linkTarget = fs.readlinkSync(singletonLock); // symlink: "hostname-PID"
                pid = linkTarget.split('-').pop();
            } catch (_) {
                // bukan symlink — baca sebagai file biasa
                try { pid = fs.readFileSync(singletonLock, 'utf8').trim().match(/(\d+)/)?.[1]; } catch (_) {}
            }
            if (pid && /^\d+$/.test(pid)) {
                try { execSync(`kill -9 ${pid}`, { stdio: 'ignore' }); } catch (_) {}
                console.log(`[${deviceId}] Kill Chrome PID dari SingletonLock: ${pid}`);
            }
        }
    } catch (_) {}

    // 2. fuser -k — lebih reliable dari lsof untuk kill semua proses yang hold direktori
    try { execSync(`fuser -k "${sessionDir}" 2>/dev/null`, { stdio: 'ignore' }); } catch (_) {}

    // 3. Kill via lsof — fallback
    try {
        const pids = execSync(
            `lsof +D "${sessionDir}" 2>/dev/null | awk 'NR>1 {print $2}' | sort -u`,
            { stdio: ['ignore', 'pipe', 'ignore'] }
        ).toString().trim();
        if (pids) {
            pids.split('\n').forEach(pid => {
                try { execSync(`kill -9 ${pid}`, { stdio: 'ignore' }); } catch (_) {}
            });
            console.log(`[${deviceId}] Kill PID via lsof: ${pids.replace(/\n/g, ' ')}`);
        }
    } catch (_) {}

    // 4. pkill by session path (lebih spesifik dari device name saja)
    try { execSync(`pkill -9 -f "session-${deviceId}"`, { stdio: 'ignore' }); } catch (_) {}
    try { execSync(`pkill -9 -f "${sessionDir}"`, { stdio: 'ignore' }); } catch (_) {}

    // Tunggu proses benar-benar mati
    try { execSync('sleep 3'); } catch (_) {}

    // Verifikasi — jika Chrome masih hidup, kill lagi sekali
    try {
        const stillAlive = execSync(
            `pgrep -f "session-${deviceId}" 2>/dev/null | head -1`,
            { stdio: ['ignore', 'pipe', 'ignore'] }
        ).toString().trim();
        if (stillAlive) {
            console.log(`[${deviceId}] Chrome masih hidup (PID ${stillAlive}), kill ulang...`);
            try { execSync(`pkill -9 -f "session-${deviceId}"`, { stdio: 'ignore' }); } catch (_) {}
            try { execSync('sleep 2'); } catch (_) {}
        }
    } catch (_) {}

    // Hapus lock files — force tanpa cek existsSync (hindari race condition)
    ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort'].forEach(f => {
        try {
            fs.rmSync(path.join(sessionDir, f), { force: true });
            console.log(`[${deviceId}] Lock file dihapus: ${f}`);
        } catch (_) {}
    });
}
clearChromiumLocks(DEVICE_ID);
const BACKEND_URL      = process.env.BACKEND_URL      || 'http://localhost:8000';
const AGENT_PORT       = process.env.WA_AGENT_PORT    || 3000;
const WEBHOOK_SECRET   = process.env.WEBHOOK_SECRET   || '';

const webhookHeaders = WEBHOOK_SECRET
    ? { 'X-Webhook-Secret': WEBHOOK_SECRET }
    : {};

const client = new Client({
    authStrategy: new LocalAuth({ clientId: DEVICE_ID }),
    puppeteer: {
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    },
});

// ── WA events ──────────────────────────────────────────────────────────────
client.on('qr', async (qr) => {
    console.log(`[${DEVICE_ID}] QR diterima — kirim ke dashboard`);
    qrcode.generate(qr, { small: true });
    try {
        const qrBase64 = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
        await axios.post(`${BACKEND_URL}/webhook/device-qr`, {
            device_id: DEVICE_ID,
            qr_base64: qrBase64,
        }, { headers: webhookHeaders });
    } catch (err) {
        console.error(`[${DEVICE_ID}] Gagal kirim QR ke backend:`, err.message);
    }
});

let _connectedAt = null;

client.on('ready', async () => {
    _connectedAt = Date.now();
    console.log(`[${DEVICE_ID}] WhatsApp siap! Waktu: ${new Date().toISOString()}`);
    notifyBackend('device_ready', { device_id: DEVICE_ID });

    // Kirim nomor WA aktual ke backend untuk ditampilkan & deteksi konflik
    try {
        const waNumber = client.info?.wid?.user || client.info?.me?.user || '';
        if (waNumber) {
            await axios.post(`${BACKEND_URL}/webhook/device-number`, {
                device_id: DEVICE_ID,
                wa_number: waNumber,
            }, { headers: webhookHeaders });
            console.log(`[${DEVICE_ID}] Nomor WA: ${waNumber}`);
        }
    } catch (err) {
        console.error(`[${DEVICE_ID}] Gagal kirim nomor WA:`, err.message);
    }
});

// Alasan disconnect yang menandakan ban atau conflict multi-device
// UNPAIRED / UNPAIRED_IDLE = device dihapus dari HP → disconnect normal, bukan ban
const BAN_REASONS   = ['CONFLICT'];
// Gagal launch (bukan ban) → retry reinit otomatis
const RETRY_REASONS = ['UNLAUNCHED'];
// Auth failure dengan pesan tertentu = banned
const BAN_AUTH_MSGS = ['banned', 'locked', 'blocked'];

// Flag: sedang reinit disengaja — suppress disconnected handler & heartbeat
let _isReinitializing = false;

client.on('auth_failure', (msg) => {
    if (_isReinitializing) return;
    const msgStr = String(msg || '').toLowerCase();
    const isBan  = BAN_AUTH_MSGS.some(k => msgStr.includes(k));
    console.error(`[${DEVICE_ID}] Auth gagal${isBan ? ' (BANNED)' : ''}:`, msg);
    notifyBackend(isBan ? 'device_banned' : 'device_disconnected', {
        device_id: DEVICE_ID,
        reason: isBan ? `auth_failure_banned: ${msg}` : `auth_failure: ${msg}`,
    });
    // Jika banned, jangan destroy session — biarkan supervisor yang handle
    if (!isBan) client.destroy().catch(() => {});
});

client.on('disconnected', (reason) => {
    if (_isReinitializing) {
        console.log(`[${DEVICE_ID}] Disconnected saat reinit (${reason}) — diabaikan`);
        return;
    }
    const reasonStr = String(reason || '').toUpperCase();
    const isBan     = BAN_REASONS.includes(reasonStr);
    const isRetry   = RETRY_REASONS.includes(reasonStr);
    const duration  = _connectedAt
        ? `durasi sesi: ${Math.round((Date.now() - _connectedAt) / 1000)}s`
        : 'durasi sesi: tidak diketahui';
    _connectedAt = null;

    if (isBan) {
        // Nomor kena ban atau conflict — jangan auto-reinit, tunggu intervensi manual
        console.error(`[${DEVICE_ID}] Kemungkinan banned atau conflict. Hentikan reconnect otomatis.`);
        notifyBackend('device_banned', { device_id: DEVICE_ID, reason: String(reason) });
    } else if (isRetry) {
        // UNLAUNCHED = gagal launch (rate-limit WA, session corrupt) — bukan ban, auto-reinit
        console.warn(`[${DEVICE_ID}] UNLAUNCHED (${duration}) — bukan ban, auto-reinit ulang...`);
        notifyBackend('device_disconnected', { device_id: DEVICE_ID, reason: String(reason) });
        (async () => {
            _isReinitializing = true;
            try {
                await client.destroy().catch(() => {});
                clearChromiumLocks(DEVICE_ID);
                await new Promise(r => setTimeout(r, 5000));
                lastState = 'OPENING';
                await client.initialize();
            } catch (err) {
                console.error(`[${DEVICE_ID}] reinit error setelah UNLAUNCHED:`, err.message);
            } finally {
                _isReinitializing = false;
            }
        })();
    } else {
        console.warn(`[${DEVICE_ID}] Disconnected (normal): ${reason} | ${duration}`);
        notifyBackend('device_disconnected', { device_id: DEVICE_ID, reason: String(reason) });
        client.destroy().catch(() => {});
    }
});

// Heartbeat — cek koneksi setiap 30 detik
// Jika state berubah jadi tidak terhubung, notify backend
let lastState = 'OPENING';
let _heartbeatCount = 0;
setInterval(async () => {
    if (_isReinitializing) return;
    _heartbeatCount++;
    try {
        const state = await client.getState();
        const mem   = process.memoryUsage();
        const memMB = Math.round(mem.rss / 1024 / 1024);
        // Log memory setiap 10 heartbeat (~5 menit)
        if (_heartbeatCount % 10 === 0) {
            console.log(`[${DEVICE_ID}] State: ${state} | RAM: ${memMB}MB | Uptime: ${Math.round(process.uptime() / 60)}m`);
        } else {
            console.log(`[${DEVICE_ID}] State: ${state}`);
        }
        if (lastState === 'CONNECTED' && state !== 'CONNECTED') {
            console.warn(`[${DEVICE_ID}] State drop: ${lastState} → ${state}`);
            notifyBackend('device_disconnected', { device_id: DEVICE_ID, reason: state });
        }
        if (lastState !== 'CONNECTED' && state === 'CONNECTED') {
            notifyBackend('device_ready', { device_id: DEVICE_ID });
        }
        lastState = state;
    } catch (e) {
        if (lastState === 'CONNECTED') {
            console.warn(`[${DEVICE_ID}] Heartbeat error — dianggap disconnect`);
            notifyBackend('device_disconnected', { device_id: DEVICE_ID, reason: 'heartbeat_error' });
            lastState = 'DISCONNECTED';
        }
    }
}, 30_000);

registerListeners(client);

const MAX_BODY = 20 * 1024 * 1024; // 20MB — support media (base64 ~1.37x ukuran asli)

function readBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        let size = 0;
        req.on('data', chunk => {
            size += chunk.length;
            if (size > MAX_BODY) {
                reject(new Error('Request body terlalu besar'));
                req.destroy();
                return;
            }
            body += chunk;
        });
        req.on('end', () => resolve(body));
        req.on('error', reject);
    });
}

// ── HTTP server — terima perintah dari backend ─────────────────────────────
const server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/send') {
        try {
            const body = await readBody(req);
            const { phone, message, delay_seconds, media_base64, mimetype, filename, caption, sender_type } = JSON.parse(body);
            if (!phone) throw new Error('phone wajib diisi');

            // Cek apakah nomor terdaftar di WhatsApp sebelum kirim.
            // Kirim ke nomor non-WA = "gagal" = spam signal ke WA.
            // Blast sender_type skip jika tidak terdaftar; AI reply selalu lanjut (pengirim pasti terdaftar).
            if (sender_type === 'broadcast') {
                const waId = phone.includes('@') ? phone : `${phone}@c.us`;
                let isRegistered = true;
                try {
                    isRegistered = await client.isRegisteredUser(waId);
                } catch (_) {
                    // Gagal cek → asumsi terdaftar, lanjut kirim
                }
                if (!isRegistered) {
                    console.log(`[${DEVICE_ID}] SKIP ${phone} — tidak terdaftar di WA`);
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ status: 'skipped', reason: 'not_on_wa' }));
                    return;
                }
            }

            // Tandai nomor ini sebagai AI send agar listener skip webhook (sudah dihandle di sini)
            markAiSend(phone);

            let result;
            if (media_base64) {
                const { MessageMedia } = require('whatsapp-web.js');
                const media = new MessageMedia(
                    mimetype || 'application/octet-stream',
                    media_base64,
                    filename || 'file'
                );
                result = await sendHumanlikeMedia(client, phone, media, caption || null, delay_seconds ?? null);
            } else {
                if (!message) throw new Error('message atau media_base64 wajib diisi');
                result = await sendHumanlike(client, phone, message, delay_seconds ?? null);
            }

            // POST webhook langsung — tidak bergantung message_create event yang tidak reliable
            const webhookMessage = message || caption || '[Media]';
            axios.post(`${BACKEND_URL}/webhook/message-out`, {
                device_id:    DEVICE_ID,
                phone_number: phone,
                message:      webhookMessage,
                timestamp:    new Date().toISOString(),
                direction:    'out',
                sender_type:  sender_type || 'ai_agent',
            }, { headers: webhookHeaders }).catch(e => console.error(`[${DEVICE_ID}] WEBHOOK_OUT_FAIL`, e.message));

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', device_id: DEVICE_ID }));
        return;
    }

    if (req.method === 'POST' && req.url === '/request-qr') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'reinitializing' }));
        (async () => {
            _isReinitializing = true;
            try {
                await client.destroy().catch(() => {});
                clearChromiumLocks(DEVICE_ID);  // kill + hapus lock
                await new Promise(r => setTimeout(r, 3000));
                lastState = 'OPENING';
                await client.initialize();
            } catch (err) {
                console.error(`[${DEVICE_ID}] reinit error:`, err.message);
            } finally {
                _isReinitializing = false;
            }
        })();
        return;
    }

    if (req.method === 'POST' && req.url === '/pair-phone') {
        try {
            const body = await readBody(req);
            const { phone_number } = JSON.parse(body);
            if (!phone_number) throw new Error('phone_number wajib diisi');

            const state = await client.getState().catch(() => null);
            if (state === 'CONNECTED') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Device sudah terhubung, tidak perlu pairing code' }));
                return;
            }

            // requestPairingCode HARUS dipanggil tepat setelah event 'qr' fired.
            // Event 'qr' = WA Web sudah load & frame Puppeteer stabil.
            // Jika kita panggil di luar window itu, dapat error "detached Frame".
            const waitForQr = () => new Promise((resolve, reject) => {
                const t = setTimeout(() =>
                    reject(new Error('Timeout — WhatsApp tidak kunjung siap (>35 detik). Coba lagi.')), 35_000);
                client.once('qr', () => {
                    clearTimeout(t);
                    // Jeda 300ms agar frame benar-benar stabil sebelum evaluasi JS
                    setTimeout(resolve, 300);
                });
            });

            if (state !== 'OPENING') {
                // Destroy session lama lalu reinit — event 'qr' akan fire saat siap
                _isReinitializing = true;
                await client.destroy().catch(() => {});
                clearChromiumLocks(DEVICE_ID);
                await new Promise(r => setTimeout(r, 1000));
                lastState = 'OPENING';
                await Promise.all([waitForQr(), client.initialize().catch(() => {})]);
                _isReinitializing = false;
            } else {
                // Sudah OPENING — tunggu qr event berikutnya (maks 35s)
                await waitForQr();
            }

            const raw = await client.requestPairingCode(phone_number);
            // Format: "ABCDEFGH" → "ABCD-EFGH"
            const code = raw && raw.length === 8 ? `${raw.slice(0,4)}-${raw.slice(4)}` : raw;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ code }));
        } catch (err) {
            console.error(`[${DEVICE_ID}] Pairing code error:`, err.message);
            const msg = err.message || '';
            let friendlyError;
            if (msg.includes('Timeout')) {
                friendlyError = msg;
            } else if (msg.includes('detached Frame') || msg.includes('Detached')) {
                friendlyError = 'Frame WhatsApp tidak stabil. Coba klik "Get Code" sekali lagi.';
            } else if (msg.includes('not registered') || msg.includes('invalid phone')) {
                friendlyError = 'Nomor tidak terdaftar di WhatsApp. Format: 6281234567890 (tanpa + atau 0 di depan).';
            } else if (msg.includes('null') || msg.includes('evaluate') || msg.includes('Session')) {
                friendlyError = 'Client belum siap. Tunggu sebentar lalu coba lagi.';
            } else {
                friendlyError = msg;
            }
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: friendlyError }));
        }
        return;
    }

    res.writeHead(404);
    res.end();
});

server.listen(AGENT_PORT, () => {
    console.log(`[${DEVICE_ID}] HTTP server aktif di port ${AGENT_PORT}`);
});

async function notifyBackend(event, data) {
    await axios
        .post(`${BACKEND_URL}/webhook/device-event`, { event, ...data }, { headers: webhookHeaders })
        .catch(() => {});
}

// Notify backend sebelum proses mati (pm2 stop / kill)
async function gracefulShutdown(signal) {
    console.log(`[${DEVICE_ID}] ${signal} diterima — notify backend lalu exit`);
    try {
        await client.destroy().catch(() => {});
        clearChromiumLocks(DEVICE_ID);  // pastikan lock bersih untuk restart berikutnya
    } catch (_) {}
    try {
        await axios.post(`${BACKEND_URL}/webhook/device-event`, {
            event: 'device_disconnected',
            device_id: DEVICE_ID,
            reason: `agent_stopped_${signal.toLowerCase()}`,
        }, { headers: webhookHeaders });
    } catch (_) {}
    process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));

client.initialize();
