const axios = require('axios');

const BACKEND_URL    = process.env.BACKEND_URL    || 'http://localhost:8000';
const DEVICE_ID      = process.env.DEVICE_ID      || 'device-01';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
const webhookHeaders = WEBHOOK_SECRET ? { 'X-Webhook-Secret': WEBHOOK_SECRET } : {};

// Track nomor yang sedang dikirim oleh AI — TTL 60 detik
const _aiSends = new Map(); // phone → timeout handle
function markAiSend(phone) {
    if (_aiSends.has(phone)) clearTimeout(_aiSends.get(phone));
    _aiSends.set(phone, setTimeout(() => _aiSends.delete(phone), 60_000));
}
function isAiSend(phone) { return _aiSends.has(phone); }

// Cache LID → phone dengan TTL 6 jam
const lidCache = {};
const LID_TTL  = 6 * 60 * 60 * 1000;

function lidSet(key, value) {
    lidCache[key] = { value, ts: Date.now() };
}
function lidGet(key) {
    const entry = lidCache[key];
    if (!entry) return null;
    if (Date.now() - entry.ts > LID_TTL) { delete lidCache[key]; return null; }
    return entry.value;
}

async function resolvePhone(client, msg, field = 'from') {
    const raw = field === 'from' ? msg.from : msg.to;

    // Sudah @c.us — langsung strip
    if (raw && raw.includes('@c.us')) return raw.replace('@c.us', '');

    // Untuk pesan masuk: cek _data.from
    if (field === 'from') {
        try {
            const dataFrom = (msg._data?.from || '').toString();
            if (dataFrom.includes('@c.us')) return dataFrom.replace('@c.us', '');
        } catch (_) {}
    }

    // LID: coba lookup via client.getContactById
    if (raw && raw.includes('@lid')) {
        const cached = lidGet(raw);
        if (cached) return cached;
        try {
            const contact = await client.getContactById(raw);
            if (contact.id?.server === 'c.us' && contact.id?.user) {
                lidSet(raw, contact.id.user);
                return contact.id.user;
            }
            if (contact.number && !contact.number.includes('@')) {
                lidSet(raw, contact.number);
                return contact.number;
            }
        } catch (_) {}
    }

    // Fallback: strip suffix
    return raw ? raw.replace(/@.*$/, '') : raw;
}

function isGroupMessage(msg) {
    const from = msg.from || '';
    const to   = msg.to   || '';
    // Hanya cek @g.us — jangan pakai msg.author karena multi-device selalu set author
    return from.includes('@g.us') || to.includes('@g.us');
}

function isStatusMessage(msg) {
    const from = (msg.from || '').toString();
    return (
        msg.isStatus === true ||
        from === 'status@broadcast' ||
        from.endsWith('@broadcast')
    );
}

function registerListeners(client) {
    client.on('message', async (msg) => {
        if (msg.fromMe) return;
        if (isGroupMessage(msg)) return;
        if (isStatusMessage(msg)) return;

        const phone = await resolvePhone(client, msg, 'from');
        if (!phone || phone.length < 5) return; // skip jika nomor tidak valid
        const notifyName = msg._data?.notifyName || msg.notifyName || null;
        const payload = {
            device_id:    DEVICE_ID,
            phone_number: phone,
            message:      msg.body,
            timestamp:    new Date().toISOString(),
            type:         msg.type,
            media_url:    null,
            contact_name: notifyName,
        };

        try {
            await axios.post(`${BACKEND_URL}/webhook/message`, payload, { headers: webhookHeaders });
            console.log(`[${DEVICE_ID}] MSG_IN  ${phone} | ${(msg.body || '').slice(0, 60).replace(/\n/g, ' ')}`);
        } catch (err) {
            console.error(`[${DEVICE_ID}] Gagal kirim ke backend:`, err.message);
        }
    });

    // Pesan dihapus "untuk semua" oleh pengirim
    client.on('message_revoke_everyone', async (msg, revokedMsg) => {
        try {
            const target = revokedMsg || msg;
            const phone  = await resolvePhone(client, target, 'from').catch(() => null);
            if (!phone || phone.length < 5) return;
            await axios.post(`${BACKEND_URL}/webhook/message-revoke`, {
                device_id:    DEVICE_ID,
                phone_number: phone,
                message_body: target.body || '',
                timestamp:    target.timestamp
                    ? new Date(target.timestamp * 1000).toISOString()
                    : new Date().toISOString(),
            }, { headers: webhookHeaders }).catch(() => {});
        } catch (_) {}
    });

    client.on('message_create', async (msg) => {
        if (!msg.fromMe) return;
        if (isGroupMessage(msg)) return;

        const phone = await resolvePhone(client, msg, 'to');
        if (!phone || phone.length < 5) return;

        // AI/broadcast/bot sudah dihandle via /send handler — skip agar tidak double save
        if (isAiSend(phone)) {
            console.log(`[${DEVICE_ID}] MSG_OUT(ai_agent/skipped) ${phone} | ${(msg.body || '').slice(0, 60).replace(/\n/g, ' ')}`);
            return;
        }

        const payload = {
            device_id:    DEVICE_ID,
            phone_number: phone,
            message:      msg.body,
            timestamp:    new Date().toISOString(),
            direction:    'out',
            sender_type:  'human_cs',
        };

        await axios.post(`${BACKEND_URL}/webhook/message-out`, payload, { headers: webhookHeaders }).catch(() => {});
        console.log(`[${DEVICE_ID}] MSG_OUT(human_cs) ${phone} | ${(msg.body || '').slice(0, 60).replace(/\n/g, ' ')}`);
    });
}

module.exports = { registerListeners, markAiSend };
