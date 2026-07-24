# Fitur & Klausul SMTA

Dokumen ini menjelaskan seluruh fitur platform beserta aturan (klausul) yang mengatur perilaku masing-masing.

---

## 1. AI Agent — Balas Otomatis

AI agent membalas pesan customer masuk secara otomatis menggunakan LangGraph dengan pilihan provider LLM: **Online LLM** (OpenAI, DeepSeek, Groq, OpenRouter, dan semua endpoint OpenAI-compatible — dikonfigurasi via Base URL + model di Pengaturan, key di `LLM_API_KEY`) atau **Local LLM** (Ollama).

### Alur kerja per pesan masuk

1. **Baca riwayat percakapan** — AI membaca histori chat dengan customer tersebut
2. **Ambil profil customer** — cek data customer di database
3. **Cari di Knowledge Base** — RAG search ke ChromaDB berdasarkan isi pesan
4. **Putuskan tindakan** — berdasarkan confidence score hasil KB search:
   - `confidence ≥ threshold auto-kirim` → AI balas langsung via WA
   - `confidence < threshold` atau KB kosong atau intent tidak jelas → tandai **⚠ AI** (tidak balas, admin handle manual)
5. **Catat log** — semua tindakan dicatat ke `agent_logs`

### Klausul AI Agent

| Klausul | Nilai default | Bisa diubah di |
|---|---|---|
| Threshold confidence | 0.85 | Pengaturan → tab Model & Threshold — AI balas jika ≥ nilai ini, unhandled jika di bawahnya |
| Threshold warn | 0.0 | Pengaturan → tab Model & Threshold — confidence antara warn dan auto_send → AI tanya klarifikasi dulu. Set 0 = nonaktif (langsung unhandled jika di bawah auto_send) |
| Jam operasional | 08:00–21:00 | Pengaturan → tab Operasional |
| Pesan callback di luar jam | OFF | Pengaturan → tab Operasional |
| Rate limit | 60 pesan/jam/nomor | Pengaturan → tab Pengiriman |
| AI global aktif | ON | Pengaturan → tab Umum → AI Global |
| AI per device | ON | Sidebar Pesan Masuk (toggle per device) |
| LLM Provider | online | Pengaturan → tab Umum → **Online LLM** (Base URL kosong=OpenAI, isi=provider lain) atau **Local LLM** (Ollama). API key di `LLM_API_KEY` di `.env` |

### Master switch hierarki

```
AI Global (ON/OFF)
  └── AI per Device (ON/OFF per nomor WA)
        └── Jam Operasional (aktif dalam rentang jam saja)
              └── Rate Limit (maks N pesan/jam ke satu nomor)
```

Semua kondisi harus terpenuhi agar AI membalas. Jika salah satu OFF/di luar jam, AI diam.

Jika pesan masuk di luar jam operasional dan fitur **Pesan Otomatis di Luar Jam** diaktifkan, sistem mengirim pesan callback yang dikonfigurasi admin — maksimal **1 kali per 6 jam per nomor** untuk menghindari spam.

---

## 2. Fluiditas Percakapan AI

Sekumpulan penyesuaian agar balasan AI terasa lebih natural/manusiawi (tidak template, paham bahasa informal, nyambung dengan konteks percakapan), tanpa mengubah arsitektur inti (LangGraph, KB pipeline, threshold confidence tetap berlaku).

### Selalu aktif (prompt-level, tidak ada toggle)

- **Variasi gaya respons** — AI tidak memakai sapaan/penutup template yang sama persis tiap kali; panjang balasan disesuaikan bobot pertanyaan (pertanyaan simpel → balasan singkat)
- **Memahami bahasa informal/typo** — AI mengerti singkatan umum WA Indonesia ("gmn", "kpn", "udh", "min", "gan") dan tetap balas natural mengikuti level formalitas customer, tanpa mengoreksi gaya bahasanya
- **Emoji & tanda baca proporsional** — emoji dipakai secukupnya (maks 1-2 per pesan) sesuai nada persona, tidak dipaksakan di pesan formal/komplain
- **Acknowledge dulu sebelum jawab panjang** — untuk pertanyaan yang butuh jawaban panjang/cek data, AI boleh mengirim respons pendek dulu ("Sebentar ya kak, saya cek dulu...") sebagai bagian dari jawaban; mekanisme split pesan (>350 karakter) di Humanlike Sender otomatis memecahnya jadi beberapa pesan dengan delay natural
- **Delay proporsional kompleksitas jawaban** — selain panjang teks, jumlah kalimat/tanda tanya pada balasan AI ikut menambah sedikit jeda pengiriman agar terasa seperti orang berpikir dulu
- **Conversation-aware KB retrieval dengan re-ranking** — pencarian KB menggunakan dua query sekaligus: query asli customer (sebagai anchor intent) dan query yang diperkaya konteks percakapan (untuk follow-up ambigu). Kandidat dari keduanya digabung, dideduplikasi, lalu di-re-rank berdasarkan cosine similarity terhadap query asli — memastikan dokumen paling relevan dengan pertanyaan aktual selalu muncul di atas, tidak tergeser oleh konteks percakapan sebelumnya. Pool pencarian 4× lebih lebar dari jumlah hasil akhir untuk safeguard KB besar.

### Toggle eksperimental — Pengaturan → tab Model & Threshold (default OFF)

| Toggle | Setting key | Perilaku saat ON |
|---|---|---|
| Ringkas Histori Panjang | `fluiditas_conversation_memory` | Kalau percakapan >20 pesan, AI meringkas histori lama jadi beberapa kalimat (1x panggilan LLM tambahan) lalu kirim "ringkasan + 10 pesan terakhir" ke agent — bukan histori mentah penuh. Mengurangi risiko AI "lupa" konteks di chat panjang, dengan trade-off sedikit tambahan latensi & token tiap pesan masuk pada chat panjang |
| Izinkan AI Bertanya Klarifikasi | `fluiditas_clarifying_question` | Kalau topik pertanyaan jelas tapi ada satu detail kurang (mis. "paket yang mana?"), AI boleh balas dengan pertanyaan klarifikasi singkat alih-alih langsung tandai ⚠ unhandled. Setiap kejadian dicatat ke `agent_logs` dengan `action_type = "clarify_asked"` agar supervisor bisa pantau seberapa sering & menilai apakah KB perlu dilengkapi. Ada batasan ketat di prompt: hanya untuk topik yang jelas ada di lingkup layanan — bukan pengganti eskalasi ke manusia |

### Klausul Fluiditas

- Fitur prompt-level di atas berlaku untuk **Persona CS** saja, tidak mempengaruhi Persona Analis
- Toggle eksperimental disarankan dinyalakan satu per satu dan diamati beberapa hari sebelum mengaktifkan yang lain
- Disarankan uji dulu lewat **Uji Coba Reply AI** sebelum mengandalkan di percakapan nyata

---

## 3. Label ⚠ AI (Unhandled)

Jika AI tidak bisa menangani pesan (confidence rendah / KB kosong / intent tidak jelas), percakapan **tidak dibalas** dan ditandai.

### Klausul label ⚠ AI

- Label **⚠** muncul di sidebar Pesan Masuk di samping nama customer
- Badge **"N pending"** muncul di header device jika ada beberapa customer unhandled
- Label **otomatis hilang** ketika admin membalas manual ke nomor tersebut
- AI **tidak pernah memberi tahu customer** bahwa pertanyaannya tidak bisa dijawab — customer tidak tahu ada AI di balik layar

---

## 4. Persona AI

Platform memiliki dua persona terpisah yang dapat dikonfigurasi secara mandiri di **Pengaturan → tab Persona**.

### Persona CS (balas pesan customer)

AI berperan sebagai staf CS manusia, bukan robot.

- AI **tidak pernah mengakui dirinya AI** kecuali ditanya secara eksplisit — jika ditanya, deflect secara natural
- Dikonfigurasi di **Pengaturan → Persona → Persona CS**: nama, jenis kelamin, nada bicara, deskripsi karakter, gaya bahasa
- Diterapkan ke setiap percakapan masuk secara real-time — perubahan langsung berlaku tanpa restart
- Reply selalu dalam Bahasa Indonesia kecuali customer menulis dalam bahasa lain

### Persona Analis (jawab admin di Tanya Analis AI)

AI berperan sebagai analis data percakapan untuk kebutuhan internal admin.

- Dikonfigurasi di **Pengaturan → Persona → Persona Analis**: nada bicara dan gaya bahasa
- Digunakan khusus di fitur Tanya Analis AI — tidak mempengaruhi balasan ke customer
- Tidak menggunakan nama/identitas CS karena ini fitur internal, bukan customer-facing

---

## 5. Knowledge Base (Basis Pengetahuan)

Dokumen referensi yang digunakan AI untuk menjawab. Menggunakan RAG (Retrieval-Augmented Generation) via ChromaDB.

### Format yang didukung

| Format | Keterangan |
|---|---|
| PDF | Teks diekstrak otomatis via pypdf |
| DOCX | Paragraf diekstrak via python-docx |
| TXT / MD / CSV | Dibaca langsung sebagai teks |

### Klausul Knowledge Base

- Ukuran maksimal file: **20MB** per upload
- Dokumen dipecah menjadi chunk 500 karakter (overlap 50) lalu di-embed ke ChromaDB menggunakan **cosine similarity** (metric: `hnsw:space: cosine`) — confidence score = `1 - cosine_distance`, valid range 0–1
- Nama dokumen unik — upload dokumen dengan nama yang sama **menimpa** versi lama
- Hapus dokumen lama sebelum upload versi baru agar AI tidak menggunakan informasi yang sudah tidak berlaku
- Semakin lengkap dan jelas isi dokumen, semakin akurat jawaban AI
- **Deteksi mismatch & Re-index**: config embedding (provider + model) disimpan di metadata ChromaDB. Jika provider diganti setelah dokumen diindex, halaman KB menampilkan **banner kuning** dengan tombol **↺ Re-index Sekarang** — re-embed semua dokumen dari PostgreSQL dengan config baru tanpa perlu upload ulang manual. Dokumen tidak hilang; PostgreSQL adalah source of truth
- **Embedding terpisah dari LLM chat**: model embedding dan URL provider dapat dikonfigurasi secara mandiri di **Pengaturan → tab Umum → Embedding (Knowledge Base)** — berguna jika ingin pakai endpoint embedding lokal sementara chat tetap ke cloud (atau sebaliknya). Kosongkan = ikut konfigurasi LLM global. API key embedding diisi di `EMBEDDING_API_KEY` di `.env` (kosong = fallback ke `LLM_API_KEY`)

---

## 6. Uji Coba Reply AI (Test AI Agent)

Halaman untuk menguji AI dengan kondisi nyata — pesan benar-benar dikirim ke nomor tujuan.

### Klausul Uji Coba Reply AI

- **Semua pengaturan berlaku**: persona CS, threshold, jam operasional, rate limit, humanlike delay
- **Toggle aktif/nonaktif AI dilewati** — AI selalu berjalan agar bisa diuji kapan saja
- Jika di luar jam operasional, endpoint mengembalikan error informatif (sesuai setting jam)
- Nomor tujuan **tidak boleh sama** dengan nomor device CS — tidak bisa mengirim ke diri sendiri
- Harus memilih device yang statusnya **Terhubung**
- Semua tool call dan hasil ditampilkan secara visual (expand/collapse per langkah)
- Jika AI memilih `mark_as_unhandled`, tidak ada pesan dikirim — perilaku sama seperti kondisi nyata

---

## 7. Whitelist Number

Daftar nomor yang selalu mendapat balasan AI terlepas dari toggle ON/OFF, jam operasional, atau status device. Dirancang untuk uji coba berkelanjutan tanpa perlu menyalakan AI secara global.

### Klausul Whitelist Number

- Nomor whitelist **bypass semua toggle**: AI global, AI per device, dan jam operasional diabaikan
- Setiap balasan AI menyimpan **debug info** ke kolom `debug_info` di tabel `conversations` — mencakup tool calls (nama, argumen, hasil), KB confidence score, dan action akhir (`sent` / `unhandled`)
- Debug info tampil sebagai panel **🔍 Debug** (expandable) di bawah setiap balasan AI di halaman Pesan Masuk
- Nomor whitelist ditandai badge **🧪** di sidebar Pesan Masuk
- Dikelola di menu **Uji Coba → Whitelist Number**: tambah/hapus nomor, format internasional tanpa `+`
- Jika AI memilih `mark_as_unhandled`, debug info tetap dicatat ke `agent_logs` (tidak ada percakapan yang diupdate karena tidak ada pesan terkirim)
- **Jangan masukkan nomor customer nyata** — nomor whitelist selalu dibalas AI meski toggle dimatikan

---

## 8. Humanlike Sender

Pesan dari AI dikirim dengan simulasi perilaku manusia nyata agar tidak terdeteksi sebagai bot.

### Urutan aksi per pesan

1. `sendSeen()` — tandai pesan customer sebagai sudah dibaca (centang biru)
2. Delay "baca dulu" (~1.2 detik, gaussian jitter)
3. `sendStateTyping()` — tampilkan indikator "mengetik..."
4. Delay mengetik proporsional panjang pesan (~35–45 kata/menit)
5. `clearState()` — hentikan indikator mengetik
6. `sendMessage()` — kirim pesan

### Klausul humanlike

- Pesan panjang (>350 karakter) dipecah per kalimat menjadi beberapa pesan terpisah
- Delay antar bagian pesan panjang ~1.8 detik
- Jika `getChatById` gagal (nomor baru / belum ada riwayat chat), langsung `sendMessage` tanpa typing indicator
- Setiap pesan yang terkirim langsung di-POST ke `/webhook/message-out` dari `/send` handler — tidak bergantung event `message_create` whatsapp-web.js yang tidak reliable. `listener.js` tetap menangani pesan CS manual (`human_cs`), tapi skip webhook untuk pesan AI/broadcast/bot agar tidak double save
- `sender_type` dikirim eksplisit dari pemanggil: `ai_agent` (tools.py), `broadcast` (routes.py broadcast), `outside_hours_bot` (routes.py jam operasional)
- Delay aktual dipilih secara acak dalam rentang **Delay Minimum – Delay Maksimum** dari Pengaturan, dibaca fresh setiap pengiriman (via settings cache)
- Jika pengiriman gagal (koneksi terputus, timeout), sistem **retry otomatis hingga 3 kali** dengan jeda 2–4 detik sebelum menyerah dan mencatat error

---

## 9. Approval Queue (Persetujuan Supervisor)

AI dapat meminta persetujuan supervisor sebelum mengirim balasan jika tingkat kepercayaan rendah atau situasi memerlukan konfirmasi manusia.

### Klausul Approval Queue

- Notifikasi muncul real-time di dashboard supervisor via WebSocket
- Supervisor bisa **setujui**, **edit lalu setujui**, atau **tolak** draft balasan AI
- Jika tidak ada respons dalam **1 jam**, request otomatis ditandai `timeout` dan AI berhenti menunggu
- Balasan yang ditolak tidak dikirim ke customer — percakapan tetap ditandai ⚠ untuk ditangani manual

---

## 10. Pesan Masuk (Conversations)

Dashboard real-time untuk memantau dan membalas percakapan customer.

### Klausul sidebar

- Percakapan dikelompokkan per **device** (nomor WA)
- Search by nama atau nomor telepon secara client-side (tidak perlu request ke server)
- Tombol blokir 🚫 **hanya muncul saat hover** pada nama kontak
- Klik nama device untuk collapse/expand daftar kontak di bawahnya

### Klausul real-time

- Koneksi WebSocket aktif selama halaman dibuka — indikator **● Live** / **○ Offline**
- Pesan baru dari customer otomatis muncul tanpa refresh jika percakapan sedang aktif dibuka
- Daftar kontak otomatis refresh saat ada pesan baru masuk

---

## 11. Filter Spam & Blokir

Perlindungan otomatis dari nomor spam/judi dan kemampuan blokir manual.

### Klausul filter spam otomatis

Nomor otomatis diblokir jika pesan mengandung pola:

- Kata judi + konteks: `slot online`, `togel terpercaya`, `judi gacor`
- Frasa pendaftaran situs: `daftar situs terpercaya`
- Pola situs judi: `situs slot`, `situs togel`
- Link alternatif: `link alternatif`, `link daftar`
- Bonus/jackpot judi: `bonus slot`, `free chip`, `maxwin`
- Pola transaksi judi: `wd cepat`, `withdraw mudah`
- URL pendek spam: `cerita.cc/xxx`, `s.cc/xxx`
- Pola promosi + pin + URL: `📌 KODE – domain.cc/xxx`

### Klausul blokir

- Nomor yang diblokir **tidak dibalas AI** dan **tidak muncul** di daftar percakapan
- Nomor yang diblokir **dikecualikan dari seluruh laporan dan analitik** — tidak dihitung di Ringkasan Harian, Performa, Peak Hours, maupun Analisis AI
- Blokir manual bisa dilakukan dari sidebar Pesan Masuk (hover → 🚫) atau dari halaman Daftar Blokir
- Buka blokir dari halaman Daftar Blokir → klik "Buka Blokir"
- Custom keyword tambahan bisa ditambahkan di halaman Daftar Blokir — keyword kustom bersifat case-insensitive

---

## 12. Analisis AI (Tanya Analis AI)

Tanya bebas kepada AI tentang isi percakapan yang tersimpan di database.

### Klausul Analisis AI

- AI **hanya menjawab berdasarkan data percakapan yang tersedia** dalam rentang tanggal dan device yang dipilih
- Pertanyaan di luar konteks data percakapan (pengetahuan umum, hal tidak berkaitan dengan platform) **ditolak** dengan pesan sopan
- AI tidak mengarang — jika data tidak cukup, AI menyatakan dengan jelas
- Nada bicara dan gaya bahasa jawaban mengikuti **Persona Analis** di Pengaturan → Persona
- Filter rentang tanggal default: 7 hari terakhir
- Batas pesan yang dianalisis: maksimal 1000 pesan per query (bisa diatur di request)
- Nomor yang diblokir tidak masuk data analisis
- Riwayat pertanyaan disimpan di `localStorage` browser (key `wa_analysis_history`, maks 50 item) — tidak hilang saat refresh, **terhapus otomatis saat Reset Data**

---

## 13. Laporan & Performa

Statistik dan ringkasan aktivitas dalam rentang waktu tertentu.

### Tab yang tersedia

| Tab | Isi |
|---|---|
| Ringkasan Harian | Jumlah pesan masuk/keluar, balasan AI vs CS per hari |
| Performa | Rata-rata response time, customer tanpa balasan, rasio AI vs CS |
| Percakapan | Isi lengkap percakapan per customer dalam periode |

### Klausul laporan

- Filter by: rentang tanggal (wajib) + device (opsional)
- Nomor yang diblokir **tidak dihitung** di semua tab laporan
- Metrik response time dihitung dari timestamp pesan masuk ke timestamp balasan pertama
- Data diambil langsung dari database — tidak ada estimasi atau perkiraan

---

## 14. Perangkat CS (Devices)

Manajemen nomor yang terhubung ke platform.

### Status device

| Status | Keterangan |
|---|---|
| ● Terhubung | WA aktif, siap kirim/terima |
| ○ Terputus | Agent tidak running, koneksi putus, atau device dihapus dari HP |
| ⏳ Menunggu Scan | QR Code ditampilkan, belum di-scan |
| 🚫 Banned/Conflict | Nomor kena ban WA atau conflict multi-device (CONFLICT) |

### Klausul device

- QR Code berlaku **~20 detik** — jika habis, klik "Minta QR Baru"
- Nomor WA aktual terdeteksi otomatis saat device pertama kali terhubung
- Jika nomor yang sama terhubung ke dua device berbeda → device lama otomatis di-set Terputus (conflict resolution)
- Menghapus device dari HP (Perangkat Tertaut → Hapus) → status otomatis berubah jadi **Terputus**, bukan Banned
- Klik **Stop** di dashboard → status langsung berubah jadi Terputus
- Status **Banned**: JANGAN klik Start berulang — tunggu 24–72 jam. Hanya terjadi jika WA mendeteksi penyalahgunaan (reason: CONFLICT)
- Hapus device hanya bisa dilakukan saat status Terputus
- **Riwayat percakapan tetap tersimpan** meski device dihapus
- Agent mendeteksi dan membersihkan proses Chromium yang tertinggal secara otomatis saat Start, Stop, atau Minta QR Baru. Urutan pembersihan: baca PID dari `SingletonLock` (handle symlink dan regular file) → `fuser -k` → `lsof` → `pkill` → hapus lock files dengan force — tidak perlu intervensi manual jika muncul error "browser already running"
- Tombol **↺ Rerun** — hanya tampil untuk akun owner (`VITE_OWNER_USERNAME`). Force start/restart PM2 tanpa cek status device. Gunakan jika status stuck "Terhubung" padahal agent tidak jalan (misal setelah mati lampu), karena tombol ▶ Start hanya muncul saat status Terputus
- Tombol **🔑 OTP** — hanya tampil untuk superadmin. Menandai device ini sebagai device OTP (pengirim khusus OTP). Hanya satu device bisa aktif sebagai OTP device sekaligus — saat device A aktif sebagai OTP, tombol `🔑` di device lain tersembunyi otomatis. Klik ulang di device OTP aktif untuk menonaktifkan
- Device OTP **tidak diproses AI**: pesan masuk tetap disimpan ke riwayat percakapan, tetapi tidak ada auto-reply AI. Device ini khusus melayani pengiriman OTP dari project lain via API, bukan CS reguler

### Port assignment

Device port dihitung otomatis dari `WA_AGENT_BASE_PORT` (default 3000).

**Nama berakhiran angka** (suffix numerik setelah `-`):
- `device-1` → port 3000
- `device-2` → port 3001
- `device-3` → port 3002
- dst. (`base + suffix - 1`)

**Nama bebas / non-numerik** (mis. `cs-utama`, `marketing-bali`):
- Port = `base + 100 + (md5(device_id) % 900)` — slot deterministik di range 3100–3999
- Contoh: `cs-pertama` → port 3995 (hasil md5 hash)
- Nama yang sama selalu mendapat port yang sama, tidak berubah saat restart

Formula ini identik antara `routes.py` (PM2 spawn) dan `tools.py` (AI kirim pesan) — tidak ada mismatch.

---

## 15. Kustomisasi & Landing Page

### Nama Aplikasi

Nama yang tampil di navbar, halaman login, sidebar, dan tab browser dikontrol via environment variable:

```env
VITE_APP_NAME=SMTA
```

Ubah nilai ini untuk menyesuaikan nama per client tanpa perlu menyentuh kode.

### Landing Page (Subscription Mode)

Dikontrol via:

```env
VITE_SUBSCRIPTION_MODE=false   # langsung ke halaman login
VITE_SUBSCRIPTION_MODE=true    # tampilkan landing page sebelum login
```

#### Klausul landing page

- Landing page menampilkan: hero, 6 feature card, dan 1 pricing plan dengan dropdown pemilihan jumlah device
- Harga bersifat informatif — tombol CTA mengarah ke kontak WA (dikontrol via `VITE_SUPPORT_WA`)
- Toggle AI, threshold, dan fitur teknis tetap berjalan terlepas dari mode ini
- Saat `SUBSCRIPTION_MODE=true`, logout mengembalikan user ke landing page, bukan langsung ke login
- Halaman login menampilkan tombol "Beranda" untuk kembali ke landing page

### Lisensi & Limitasi Device

Dikontrol via `.env` — perubahan langsung efektif tanpa restart backend (dibaca ulang tiap request ke `/api/subscription`):

```env
MAX_DEVICES=5              # batas maksimal device yang bisa didaftarkan (0 = tidak terbatas)
SUBSCRIPTION_EXPIRY=2026-12-31   # tanggal kadaluarsa (YYYY-MM-DD). Kosong = tidak ada kadaluarsa
SUBSCRIPTION_WARNING_DAYS=14     # berapa hari sebelum kadaluarsa mulai tampil banner peringatan
```

#### Perilaku

| Kondisi | Tampilan |
|---|---|
| `device_count >= MAX_DEVICES` | Input & tombol Daftar di halaman Perangkat di-disable; counter merah |
| `days_remaining <= warning_days` | Banner kuning di halaman Perangkat |
| `days_remaining < 0` (H+1 setelah expiry) | Seluruh dashboard diblokir — redirect ke halaman **Langganan Berakhir** |

#### Klausul lisensi

- Halaman **Langganan Berakhir** menggantikan seluruh layout (sidebar + routes tidak dirender) — tidak ada menu yang bisa diakses
- Halaman menyediakan tombol "Hubungi Admin via WhatsApp" (pre-fill teks) jika `VITE_SUPPORT_WA` diisi
- Backend menolak registrasi device baru (HTTP 403) jika limit atau kadaluarsa tercapai — berlaku juga untuk direct API call
- Tanggal di UI ditampilkan format Indonesia (mis. "31 Desember 2026") meski `.env` tetap ISO (`YYYY-MM-DD`)

---

## 16. Autentikasi & Manajemen Admin  

### Peran (role)

| Peran | Akses default |
|---|---|
| `supervisor` | Semua menu kecuali Manajemen Admin, dan fitur-fitur yang di-default ke superadmin |
| `superadmin` | Semua menu dan semua fitur — tidak bisa dibatasi |

### Pengaturan Peran per User

Akses dikonfigurasi **eksplisit per user** via panel **🔐 Peran** di halaman Manajemen Admin. Sistem menyimpan daftar akses yang diberikan secara penuh — bukan diff dari default. User baru mulai dari blank slate (tidak ada akses) sampai superadmin mengatur secara manual.

**Dua level kontrol:**

| Level | Contoh | Efek |
|---|---|---|
| Menu / Halaman | `Broadcast`, `Pengaturan`, `Laporan` | Tampil/hilang di sidebar |
| Fitur dalam Halaman | `Toggle AI per Device`, `Buat Broadcast`, `Pengaturan — Persona AI` | Elemen dalam halaman ditampilkan atau disembunyikan |

**Klausul permission:**

- Akses baru = semua OFF sampai superadmin centang dan simpan
- Jika akses halaman (parent) OFF → semua fitur di dalam halaman (child) otomatis OFF, terlepas apa yang dicentang
- Akun `superadmin` selalu mendapat semua akses — tidak bisa dibatasi
- Fitur dihapus dari registry (`permissions.py`) → key lama di overrides diabaikan otomatis (zero migration)
- Fitur baru ditambah ke registry → semua user tidak otomatis mendapat akses — harus diset manual
- Permissions di-refresh otomatis ketika user kembali ke tab browser (tanpa perlu logout)
- User tanpa akses apapun → layar 🔒 Tidak Ada Akses ditampilkan

**Rekomendasi akses per peran** (referensi, bukan otomatis):

| Fitur | supervisor | superadmin |
|---|---|---|
| Pesan Masuk, Broadcast, Laporan, Tanya Analis AI | ✅ | ✅ |
| Basis Pengetahuan, Perangkat CS, Daftar Blokir | ✅ | ✅ |
| Toggle AI per Device | ✅ | ✅ |
| Buat Broadcast / Riwayat Broadcast | ✅ | ✅ |
| Pengaturan (semua tab) | ❌ | ✅ |
| Uji Coba Reply AI / Broadcast | ❌ | ✅ |
| Whitelist Number | ❌ | ✅ |

### Klausul auth

- JWT token disimpan di `localStorage` browser
- Token expired → otomatis redirect ke halaman login
- **Logout** mencabut token di server (token blacklist di DB) — token tidak bisa dipakai lagi meski belum expired
- Login dibatasi **10 percobaan per menit per IP** — brute force dicegah otomatis
- Reset password supervisor bisa dilakukan oleh superadmin dari halaman Manajemen Admin
- Akun superadmin tidak bisa dihapus
- **Reset Data total**: hanya bisa dilakukan oleh superadmin, menghapus semua data kecuali akun superadmin yang menjalankan reset. Yang dihapus: semua tabel operasional, ChromaDB, settings cache (in-memory), dan riwayat Analisis AI di localStorage browser

### reCAPTCHA

- `ENVIRONMENT=local` → reCAPTCHA **dilewati** otomatis (tidak perlu key)
- `ENVIRONMENT=production` → reCAPTCHA v2 **wajib** diisi (`RECAPTCHA_SECRET_KEY` + `VITE_RECAPTCHA_SITE_KEY`)

---

## 17. WebSocket Real-time

Platform menggunakan WebSocket untuk update live tanpa polling.

### Event yang dikirim server ke dashboard

| Event | Trigger | Efek di dashboard |
|---|---|---|
| `new_message` | Pesan masuk/keluar | Refresh daftar kontak (debounce 300ms) + tampilkan pesan jika chat aktif |
| `device_qr` | Agent kirim QR baru | Tampilkan QR di kartu device |
| `device_status` | Device connect/disconnect | Update status kartu device |
| `broadcast_progress` | Setiap penerima diproses | Update progress bar dan hitungan di halaman Broadcast |

---

## 18. Broadcast

Kirim pesan (teks, file, atau teks+file) ke banyak nomor sekaligus. Mendukung pengiriman langsung maupun terjadwal.

### Tipe konten

| Tipe | Keterangan |
|---|---|
| Teks | Pesan teks biasa |
| File | PDF, DOCX, gambar (JPG/PNG/GIF/WebP), video MP4, audio MP3/OGG |
| Teks + File | Teks dikirim sebagai caption di bawah file |

### Sumber penerima

| Mode | Cara | Keterangan |
|---|---|---|
| Dari Percakapan | Pilih dari daftar kontak | Hanya kontak yang pernah berinteraksi via WA |
| Dari Excel/CSV | Upload file | Kolom `phone` (wajib) + `name` (opsional); download template tersedia; duplikat & nomor invalid dibuang otomatis; preview tabel sebelum kirim; bisa hapus per baris |

### Penjadwalan

Broadcast bisa dijadwalkan untuk dikirim di waktu tertentu (tidak harus sekarang):
- Pilih "Jadwalkan pengiriman" → isi tanggal & jam
- Waktu jadwal **harus dalam jam operasional** (jika jam operasional aktif di Pengaturan)
- Job tersimpan dengan status `scheduled` — bisa dibatalkan sebelum waktunya
- Scheduler berjalan setiap 1 jam; pengiriman bisa mundur hingga ~1 jam dari waktu yang dipilih

### Klausul Broadcast

- Ukuran file maksimal dikonfigurasi di **Pengaturan → tab Pengiriman → Ukuran File Broadcast** (default 10MB)
- Nomor yang diblokir **dilewati otomatis** (status: `skipped`)
- Tidak bisa menjalankan dua broadcast sekaligus pada device yang sama
- **Batas harian per device** (`broadcast_max_per_day`, default 200) — jika tercapai, broadcast berhenti dan sisa penerima ditandai `skipped`. Reset otomatis setiap tengah malam
- Delay antar pengiriman diambil acak dari **broadcast_delay_min – broadcast_delay_max** (default 5–15 detik) di Pengaturan → tab Pengiriman
- Pesan yang terkirim **langsung tersimpan ke riwayat percakapan** — kontak dari Excel/CSV langsung muncul di Pesan Masuk tanpa perlu membalas
- Progress real-time via WebSocket
- Broadcast bisa **dibatalkan** di tengah jalan; penerima yang belum diproses ditandai `skipped`
- Riwayat job tersimpan di database, bisa dilihat dan dihapus dari tab Riwayat (tidak bisa hapus job yang sedang berjalan)

### Status job & penerima

| Status | Keterangan |
|---|---|
| `scheduled` | Menunggu waktu jadwal |
| `pending` | Antri diproses |
| `running` | Sedang berjalan |
| `completed` | Selesai |
| `cancelled` | Dibatalkan (manual atau batas harian tercapai) |
| `failed` | Gagal — semua penerima gagal terkirim |

| Status penerima | Keterangan |
|---|---|
| `pending` | Belum diproses |
| `sent` | Berhasil dikirim |
| `failed` | Gagal kirim (error tercatat) |
| `skipped` | Dilewati — nomor diblokir, broadcast dibatalkan, atau batas harian tercapai |

### Uji Coba Broadcast

Menu terpisah untuk mengirim ke **1 nomor** guna memverifikasi tampilan pesan dan file sebelum broadcast massal. Pesan benar-benar dikirim (bukan simulasi), semua pengaturan dan klausul berlaku sama.

- Mendukung teks, file, atau teks+file
- Mendukung penjadwalan — jika dijadwalkan, tampil info waktu kirim dan link ke Riwayat
- Error kirim ditampilkan langsung di halaman
- Device harus berstatus **Terhubung**

---

## 19. Performa & Optimasi

Optimasi built-in yang berjalan otomatis — tidak perlu konfigurasi tambahan.

### Settings cache

Semua pengaturan dari tabel `global_settings` di-cache di memory selama **60 detik**. Sebelumnya setiap pesan masuk memicu 7–10 query DB untuk membaca settings; sekarang hanya 1 query per menit. Cache otomatis di-invalidate saat admin menyimpan perubahan di halaman Pengaturan **dan saat Reset Data dijalankan**.

### Connection pool database

Engine PostgreSQL dikonfigurasi dengan pool 10 koneksi + 20 overflow, `pool_pre_ping` aktif (test koneksi sebelum pakai), dan `pool_recycle` 1 jam. Mencegah koneksi stale dan antrean request saat load tinggi.

### Composite indexes

Tabel `conversations` memiliki tiga index:
- `phone_number` — query per kontak
- `(device_id, timestamp)` — query laporan per device
- `(phone_number, direction, sender_type, timestamp)` — rate limit check saat kirim

Tabel `agent_logs` memiliki index pada `action_type` dan `phone_number`.

### WebSocket debounce

Saat banyak pesan masuk bersamaan, frontend tidak reload daftar kontak setiap pesan — event `new_message` di-debounce 300ms sehingga puluhan pesan cepat hanya memicu satu fetch.

### Singleton KB embeddings

Object `OpenAIEmbeddings` dibuat sekali saat pertama digunakan, lalu di-reuse untuk semua pencarian. Hanya di-rebuild jika provider AI diganti (OpenAI ↔ Ollama).

### WebSocket ping cleanup

Interval keep-alive ping dikelola via satu `pingRef` — tidak menumpuk saat koneksi terputus dan reconnect berulang.

---

## 20. Keamanan Nomor

Tips agar nomor tidak terkena ban:

- Gunakan nomor yang sudah aktif **minimal 6 bulan**
- Pastikan ada riwayat percakapan normal sebelum dihubungkan ke platform
- Pasang foto profil dan nama di aplikasi
- Gunakan SIM fisik, bukan nomor VoIP
- Mulai dengan volume rendah (10–20 pesan/hari) lalu naikkan bertahap
- Platform sudah otomatis blokir spam — jangan balas manual nomor spam
- Distribusikan beban ke beberapa device jika volume tinggi

---

## 21. Integrasi OTP

Endpoint untuk project lain mengirim OTP via WhatsApp atau Email — platform ini hanya bertugas sebagai **pengirim**. Tabel OTP, logika generate kode, dan validasi token ada di project pemanggil.

### Autentikasi

Semua endpoint OTP menggunakan **API Key statis** di header `X-API-Key`. Nilai key dikonfigurasi di `.env` server (`OTP_API_KEY`). Generate dengan:

```bash
openssl rand -hex 32
```

### Endpoint

| Method | Path | Keterangan |
|---|---|---|
| `POST` | `/api/otp/send-wa` | Kirim pesan OTP via WhatsApp menggunakan device OTP |
| `POST` | `/api/otp/send-email` | Kirim email HTML dengan kode OTP dan tombol verifikasi |
| `GET` | `/api/otp/spec` | Dokumentasi API (hanya superadmin, autentikasi JWT) |

Dokumentasi lengkap beserta contoh curl tersedia di dashboard → **Sistem → Integrasi API** (akses superadmin).

### Kirim OTP via WhatsApp

```json
POST /api/otp/send-wa
X-API-Key: <OTP_API_KEY>

{
  "phone_number": "6281234567890",
  "message": "Kode OTP kamu adalah *123456*. Berlaku 5 menit."
}
```

- Platform memilih device yang ditandai `is_otp_device = TRUE` dan statusnya `connected`
- Jika tidak ada device OTP yang terhubung → HTTP 503
- Pesan dikirim via Humanlike Sender (delay, typing indicator)

### Kirim OTP via Email

```json
POST /api/otp/send-email
X-API-Key: <OTP_API_KEY>

{
  "to": "user@example.com",
  "subject": "Kode OTP Pendaftaran",
  "otp_code": "123456",
  "verify_url": "https://app.lain.com/verify?token=abc123",
  "expires_minutes": 5,
  "app_name": "MyApp"
}
```

- `verify_url` opsional — jika diisi, tombol "Verifikasi Sekarang" muncul di email
- URL verifikasi lengkap **dibuat oleh project pemanggil** — platform ini hanya menyisipkannya ke template
- `app_name` opsional — default ke nilai `VITE_APP_NAME` di `.env` server
- Email dikirim via SMTP yang dikonfigurasi di `.env` (`SMTP_HOST`, `SMTP_PORT`, dll)
- Dev: gunakan **Mailpit** (`docker compose up -d mailpit`) untuk tangkap email tanpa kirim ke inbox asli — web UI di `http://localhost:8025`

### Klausul OTP

- Hanya **satu device** bisa aktif sebagai OTP device sekaligus
- Device OTP tetap menyimpan pesan masuk ke database tapi **tidak diproses AI**
- Template email HTML — tidak bisa dikustomisasi per-request; sesuaikan lewat kode jika perlu branding berbeda
- Tidak ada rate limiting bawaan pada endpoint OTP — implementasikan di project pemanggil jika diperlukan
- `OTP_API_KEY` kosong di `.env` → endpoint mengembalikan HTTP 503 dengan pesan informatif

---

## Developer Guide: Menambah / Mengurangi Fitur Permission

Registry permission ada di satu file: **`backend/permissions.py`** (FEATURES list). Frontend membaca via `/api/auth/features`. Tidak ada migrasi DB — overrides disimpan sebagai JSONB, key yang tidak dikenal diabaikan otomatis.

### Menambah fitur baru (halaman / menu sidebar)

**1. `backend/permissions.py`** — tambah entry di FEATURES sesuai posisi urutan sidebar:
```python
{"key": "nama_key",  "label": "Label di Panel",  "default_roles": ["superadmin"],  "group": "menu"},
```

**2. `dashboard/src/App.jsx`** — tiga tempat:

a. Sidebar — tambah di section yang sesuai (Menu Utama / Uji Coba / Kelola / Sistem):
```jsx
{can('nama_key') && (
  <NavLink to="/path-baru" className="sidebar-link">
    <span className="sidebar-icon">🆕</span> Label Menu
  </NavLink>
)}
```
Jika section baru, tambah juga ke conditional wrapper section header.

b. Route — tambah sebelum `<Route path="*" ...>`:
```jsx
<Route path="/path-baru" element={can('nama_key') ? <HalamanBaru /> : <Navigate to={defaultPath() ?? '/'} replace />} />
```

c. `defaultPath()` — tambah di urutan yang sesuai:
```jsx
if (can('nama_key')) return '/path-baru'
```

**3. Buat halaman** di `dashboard/src/pages/HalamanBaru.jsx`.

**4. Import** halaman di `App.jsx`.

---

### Menambah fitur dalam halaman (in-page)

**1. `backend/permissions.py`** — tambah entry di FEATURES setelah parent-nya:
```python
{"key": "halaman_fitur",  "label": "Label di Panel",  "default_roles": ["superadmin"],  "group": "feature",  "parent": "halaman"},
```

**2. Di halaman terkait** — import `hasPermission` lalu guard elemen:
```jsx
import { apiFetch, hasPermission } from '../utils/api.js'
// ...
{hasPermission('halaman_fitur') && <TombolAtauSection />}
```

---

### Menghapus fitur

1. Hapus entry dari `FEATURES` di `permissions.py`
2. Hapus `can()` / `hasPermission()` dari frontend
3. Hapus `<Route>` dari `App.jsx`
4. Hapus dari `defaultPath()` di `App.jsx`
5. Hapus dari sidebar di `App.jsx`

**Tidak perlu:** migrasi DB. Key yang dihapus dari FEATURES diabaikan otomatis di overrides JSONB semua user.

---

### Checklist saat menambah fitur

- [ ] Entry di `FEATURES` dengan key unik, label Indonesia, group, parent (jika in-page)
- [ ] Urutan di FEATURES sesuai urutan sidebar (penting untuk tampilan panel 🔐 Peran)
- [ ] Guard `can()` di sidebar + route di `App.jsx` (jika menu)
- [ ] Guard `hasPermission()` di halaman (jika in-page)
- [ ] `defaultPath()` diupdate (jika menu baru)
- [ ] Modal Guide (`GUIDE_SECTIONS` di `App.jsx`) diupdate jika perlu
- [ ] `FEATURES.md` diupdate
