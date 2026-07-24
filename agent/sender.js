/**
 * Humanlike sender — simulate natural human behavior sebelum kirim pesan.
 *
 * Urutan aksi (sama seperti manusia nyata):
 *   1. sendSeen()          — tandai pesan sebagai sudah dibaca (centang biru)
 *   2. read delay          — jeda sebelum mulai mengetik (0.8–2.5s)
 *   3. sendStateTyping()   — tampilkan indikator "mengetik..."
 *   4. typing delay        — proporsional panjang pesan + gaussian jitter
 *   5. clearState()        — hentikan indikator mengetik
 *   6. sendMessage()       — kirim
 *
 * Pesan dikirim sebagai satu bubble (limit 4000 karakter = batas WA).
 */

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Jitter gaussian-like: rata-rata di tengah, tidak uniform
function gaussianJitter(base, spread) {
    // Box-Muller approximation
    const u = (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 2;
    return Math.max(0, base + u * spread);
}

// Estimasi "kompleksitas" teks — makin banyak kalimat/poin, makin lama jeda mikir sebelum ngetik
function complexityPause(text) {
    const sentences = (text.match(/[.!?\n]+/g) || []).length;
    // tiap kalimat ekstra di atas yang pertama nambah jeda kecil (manusia "mikir" sebentar)
    const extra = Math.max(0, sentences - 1);
    return Math.min(extra * 0.4, 2.5);
}

// Hitung delay mengetik berdasarkan panjang teks + kompleksitas (detik)
function typingDelay(text, overrideSec) {
    if (overrideSec != null) return overrideSec;
    const words = text.split(/\s+/).length;
    // ~35-45 kata per menit rata-rata mengetik di HP
    const base  = Math.max(1.5, Math.min((words / 40) * 60, 14));
    return base + complexityPause(text) + gaussianJitter(0, 1.2);
}

// Pecah pesan panjang: prioritas split di batas paragraf (\n\n), fallback per kalimat
function splitMessage(text, maxLen = 1000) {
    if (text.length <= maxLen) return [text];

    // Tahap 1: coba split di paragraph break (\n\n)
    const paragraphs = text.split(/\n\n+/);
    const chunks = [];
    let current = '';
    for (const para of paragraphs) {
        const sep = current ? '\n\n' : '';
        if ((current + sep + para).length > maxLen && current) {
            chunks.push(current.trim());
            current = para;
        } else {
            current += sep + para;
        }
    }
    if (current.trim()) chunks.push(current.trim());

    // Tahap 2: kalau ada chunk masih > maxLen, pecah per kalimat
    const result = [];
    for (const chunk of chunks) {
        if (chunk.length <= maxLen) { result.push(chunk); continue; }
        const sentences = chunk.match(/[^.!?]+[.!?]*/g) || [chunk];
        let cur = '';
        for (const s of sentences) {
            if ((cur + s).length > maxLen && cur) {
                result.push(cur.trim());
                cur = s;
            } else {
                cur += s;
            }
        }
        if (cur.trim()) result.push(cur.trim());
    }
    return result.length ? result : [text];
}

// Konversi markdown ke format WA (bold/italic/strikethrough)
function mdToWa(text) {
    return text
        .replace(/\*\*(.+?)\*\*/g, '*$1*')   // **bold** → *bold*
        .replace(/__(.+?)__/g, '_$1_')         // __italic__ → _italic_
        .replace(/~~(.+?)~~/g, '~$1~')         // ~~strike~~ → ~strike~
        .replace(/^#{1,6}\s+/gm, '')           // hapus # heading
        .replace(/`{3}[\s\S]*?`{3}/g, '')      // hapus fenced code block
        .replace(/`(.+?)`/g, '$1');             // `inline code` → plain
}

async function sendHumanlike(client, phone, text, delaySec = null) {
    text = mdToWa(text);
    const waId = phone.includes('@') ? phone : `${phone}@c.us`;
    const parts = splitMessage(text);
    let totalDelay = 0;

    // Coba get chat untuk humanlike features — fallback ke direct send jika gagal
    let chat = null;
    try {
        chat = await client.getChatById(waId);
    } catch (_) {
        // Nomor belum ada di chat list — kirim langsung tanpa typing indicator
    }

    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];

        if (chat) {
            // 1. Tandai sudah dibaca (hanya part pertama)
            if (i === 0) {
                await chat.sendSeen().catch(() => {});
                const readDelay = gaussianJitter(1.2, 0.6);
                await sleep(readDelay * 1000);
                totalDelay += readDelay;
            } else {
                const betweenDelay = gaussianJitter(1.8, 0.7);
                await sleep(betweenDelay * 1000);
                totalDelay += betweenDelay;
            }

            // 2. Tampilkan "mengetik..."
            await chat.sendStateTyping().catch(() => {});

            // 3. Delay mengetik
            const tDelay = typingDelay(part, i === 0 ? delaySec : null);
            await sleep(tDelay * 1000);
            totalDelay += tDelay;

            // 4. Hentikan indikator mengetik
            await chat.clearState().catch(() => {});
        } else {
            // Fallback: delay minimal agar tidak terasa robotic
            if (i > 0) await sleep(gaussianJitter(1.5, 0.5) * 1000);
        }

        // Kirim dengan retry maksimal 2x jika gagal
        let sent = false;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                await client.sendMessage(waId, part);
                sent = true;
                break;
            } catch (err) {
                if (attempt < 2) {
                    console.warn(`[sender] Retry part ${i + 1}/${parts.length} attempt ${attempt + 1}: ${err.message}`);
                    await sleep(2000 * (attempt + 1));
                } else {
                    throw new Error(`Gagal kirim part ${i + 1}/${parts.length} setelah 3 percobaan: ${err.message}`);
                }
            }
        }
        if (!sent) break;
    }

    console.log(`[sender] SENT ${phone} | parts=${parts.length} delay=${totalDelay.toFixed(1)}s`);
    return { status: 'sent', parts: parts.length, delay_used: +totalDelay.toFixed(2) };
}

async function sendHumanlikeMedia(client, phone, media, caption, delaySec = null) {
    const waId = phone.includes('@') ? phone : `${phone}@c.us`;

    let chat = null;
    try { chat = await client.getChatById(waId); } catch (_) {}

    if (chat) {
        await chat.sendSeen().catch(() => {});
        const readDelay = gaussianJitter(1.2, 0.6);
        await sleep(readDelay * 1000);
        await chat.sendStateTyping().catch(() => {});
        const tDelay = caption ? typingDelay(caption, delaySec) : gaussianJitter(2, 0.8);
        await sleep(tDelay * 1000);
        await chat.clearState().catch(() => {});
    }

    const opts = {};
    if (caption) opts.caption = caption;

    // Retry maksimal 3x untuk media
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            await client.sendMessage(waId, media, opts);
            console.log(`[sender] SENT_MEDIA ${phone} | type=${media.mimetype}`);
            return { status: 'sent', parts: 1 };
        } catch (err) {
            if (attempt < 2) {
                console.warn(`[sender] Retry media attempt ${attempt + 1}: ${err.message}`);
                await sleep(2000 * (attempt + 1));
            } else {
                throw new Error(`Gagal kirim media setelah 3 percobaan: ${err.message}`);
            }
        }
    }
}

module.exports = { sendHumanlike, sendHumanlikeMedia };
