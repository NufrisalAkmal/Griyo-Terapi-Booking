# SMTA — Social Media Tracking Assistant

Platform customer service berbasis AI dengan auto-reply, knowledge base RAG, dan dashboard supervisor real-time.

---

## Tech Stack

| Layer | Teknologi |
|---|---|
| Backend | Python 3.11, FastAPI, SQLAlchemy (async), LangGraph |
| Database | PostgreSQL 15 |
| Vector DB | ChromaDB |
| AI | OpenAI API / Compatible (DeepSeek, Groq, OpenRouter, dll) / Ollama (local LLM) |
| WA Agent | Node.js 20, whatsapp-web.js, Puppeteer |
| Dashboard | React 18, Vite, WebSocket |
| Process Manager | PM2 |
| Reverse Proxy | Nginx (production) |

---

## Requirements

| Software | Versi | Keterangan |
|---|---|---|
| Node.js | 18+ (rekomendasi 20) | WA agent + dashboard |
| Python | 3.11+ | Backend |
| uv | terbaru | Package & venv manager Python (rekomendasi — pengganti pip/venv, jauh lebih cepat). Opsional, pip tetap bisa dipakai |
| Docker + Compose | 24+ / 2.x | PostgreSQL, ChromaDB |
| PM2 | terbaru | Process manager WA agent |
| Chromium/Chrome | terbaru | Dipakai Puppeteer (otomatis) |

OpenAI API key wajib jika menggunakan provider OpenAI. Jika pakai Ollama, tidak perlu.

---

## Struktur Project

```
wa-cs-platform/
├── backend/                 # FastAPI — API, webhook, AI agent
│   ├── agent/               # LangGraph agent, tools, system prompt
│   ├── api/                 # Routes, auth routes, WebSocket
│   ├── db/                  # Models SQLAlchemy, query helpers
│   ├── kb/                  # Knowledge base loader & retriever (RAG)
│   ├── main.py              # Entry point FastAPI
│   ├── auth.py              # JWT auth, seed admin
│   ├── requirements.txt
│   └── Dockerfile
├── agent/                   # Node.js WA client
│   ├── index.js             # Entry point, HTTP server, WA events
│   ├── listener.js          # Handler pesan masuk/keluar WA
│   ├── sender.js            # Humanlike sender (delay, typing)
│   └── package.json
├── dashboard/               # React frontend
│   ├── src/
│   │   ├── pages/           # Halaman: Conversations, Reports, Broadcast, Settings, dll
│   │   ├── components/      # ChatWindow, AISuggest, ToggleControl
│   │   └── utils/api.js     # apiFetch helper
│   └── vite.config.js
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## Menjalankan di Local (Mac / Linux)

### 1. Install dependencies sistem

```bash
# Mac — Homebrew
brew install node@20 python@3.11
echo 'export PATH="/opt/homebrew/opt/node@20/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc

# Docker Desktop: https://www.docker.com/products/docker-desktop/
# atau Colima:
brew install colima docker docker-compose
colima start --cpu 2 --memory 4

# PM2
npm install -g pm2

# uv — package & venv manager Python (rekomendasi)
curl -LsSf https://astral.sh/uv/install.sh | sh
# atau via Homebrew: brew install uv

# Verifikasi
node --version    # v20.x.x
python3 --version # Python 3.11.x
docker --version  # Docker 24.x.x
pm2 --version
uv --version
```

### 2. Clone & konfigurasi

```bash
git clone <repo-url> wa-cs-platform
cd wa-cs-platform

cp .env.example .env
```

Edit `.env` — isi minimal:

```env
# API key untuk Online LLM (OpenAI, DeepSeek, Groq, OpenRouter, dll)
# Kosongkan jika pakai Ollama. Base URL dan model diatur di Pengaturan dashboard.
LLM_API_KEY=sk-...

# API key khusus embedding KB (opsional). Kosongkan = pakai LLM_API_KEY.
# EMBEDDING_API_KEY=

# Timezone — pastikan sesuai dengan jam operasional yang dikonfigurasi
TZ=Asia/Jakarta

# Database
DATABASE_URL=postgresql+asyncpg://user:password@localhost:5432/wa_cs_db

# Auth & keamanan — generate keduanya dengan: openssl rand -hex 32
SECRET_KEY=
WEBHOOK_SECRET=        # shared antara backend dan semua agent Node.js — wajib diisi

# API Key untuk integrasi OTP dari project lain — generate: openssl rand -hex 32
# Kosongkan jika fitur OTP tidak digunakan
OTP_API_KEY=

# ChromaDB
CHROMA_HOST=localhost
CHROMA_PORT=8001

# Runtime
ENVIRONMENT=local
BACKEND_PORT=8000
WA_AGENT_BASE_PORT=3000

# Redis (opsional) — untuk shared state jika menjalankan uvicorn multi-worker
# REDIS_URL=redis://localhost:6379/0

# Nama aplikasi (tampil di navbar, login, tab browser)
VITE_APP_NAME=SMTA

# Landing page: true = tampilkan sebelum login, false = langsung login
VITE_SUBSCRIPTION_MODE=false

# Lisensi & limitasi device (opsional)
MAX_DEVICES=5                  # 0 = tidak terbatas
SUBSCRIPTION_EXPIRY=2026-12-31 # kosong = tidak ada kadaluarsa
SUBSCRIPTION_WARNING_DAYS=14   # hari sebelum kadaluarsa mulai tampil banner

# Email (SMTP) — untuk fitur OTP dan broadcast email
# Dev: pakai Mailpit (tangkap email tanpa kirim ke inbox asli)
# Prod: ganti ke Gmail / Brevo / SendGrid
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@smta.local
```

Generate `SECRET_KEY` dan `WEBHOOK_SECRET`:
```bash
openssl rand -hex 32   # salin hasilnya ke SECRET_KEY
openssl rand -hex 32   # salin hasilnya ke WEBHOOK_SECRET
```

> `WEBHOOK_SECRET` harus **sama persis** antara nilai di `.env` backend dan nilai yang dikirim ke setiap agent Node.js saat startup.

### 3. Jalankan database & ChromaDB

```bash
docker compose up -d postgres chromadb

# Opsional: Mailpit untuk testing email (web UI di http://localhost:8025)
docker compose up -d mailpit

# Verifikasi
docker compose ps
# postgres dan chromadb harus "running"
```

### 4. Setup & jalankan backend

**Dengan uv (rekomendasi):**

```bash
cd backend

# Buat virtual environment + install dependencies (baca requirements.txt apa adanya)
uv venv
uv pip install -r requirements.txt

# Jalankan backend (init DB dan seed admin otomatis saat startup)
uv run uvicorn main:app --reload --port 8000
```

<details>
<summary>Alternatif dengan pip/venv klasik</summary>

```bash
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```
</details>

Backend tersedia di: `http://localhost:8000`  
API docs: `http://localhost:8000/docs`

> Akun default dibuat otomatis: **username:** `admin` **password:** `admin123`  
> Ganti password segera setelah login pertama.

Biarkan terminal ini berjalan. Buka terminal baru untuk langkah berikutnya.

### 5. Jalankan WA Agent

```bash
cd agent
npm install   # hanya pertama kali

# Device pertama — port 3000
DEVICE_ID=device-01 BACKEND_URL=http://localhost:8000 WEBHOOK_SECRET=<isi_dari_.env> node index.js

# Device kedua (terminal baru) — port 3001
DEVICE_ID=device-02 WA_AGENT_PORT=3001 BACKEND_URL=http://localhost:8000 WEBHOOK_SECRET=<isi_dari_.env> node index.js
```

Atau via PM2 agar berjalan di background:

```bash
cd agent
# Ganti <secret> dengan nilai WEBHOOK_SECRET yang sama di .env backend
DEVICE_ID=device-01 BACKEND_URL=http://localhost:8000 WA_AGENT_PORT=3000 WEBHOOK_SECRET=<secret> \
  pm2 start index.js --name device-01

DEVICE_ID=device-02 BACKEND_URL=http://localhost:8000 WA_AGENT_PORT=3001 WEBHOOK_SECRET=<secret> \
  pm2 start index.js --name device-02

pm2 save       # simpan agar auto-start setelah reboot
pm2 list       # cek status
pm2 logs device-01   # lihat log
```

> **Nama device bebas** — tidak harus `device-01`/`device-02`. Nama seperti `cs-utama` atau `marketing-bali` juga didukung; port dihitung otomatis via md5 hash ke slot 3100–3999. Port harus konsisten antara `WA_AGENT_PORT` di PM2 dan `DEVICE_ID` yang sama dipakai di dashboard — tidak boleh bentrok antar device.

> **Penting:** `WEBHOOK_SECRET` wajib sama antara backend (`.env`) dan agent. Jika berbeda atau kosong, backend akan menolak semua webhook dari agent (HTTP 401).

**Setelah agent running:**
1. QR muncul di terminal — scan via WA HP: **⋮ → Perangkat Tertaut → Tautkan Perangkat**
2. Status berubah **● Terhubung** di dashboard
3. Nomor WA aktual terdeteksi otomatis

Session tersimpan di `agent/.wwebjs_auth/` — tidak perlu scan ulang setelah restart.

### 6. Jalankan Dashboard

```bash
cd dashboard
npm install   # hanya pertama kali
npm run dev
```

Dashboard: `http://localhost:5173`

---

## Menjalankan di Windows

### 1. Install dependencies

- **Node.js 20**: [nodejs.org](https://nodejs.org) → LTS, centang "Automatically install necessary tools"
- **Python 3.11**: [python.org](https://www.python.org/downloads/) → centang **"Add Python to PATH"**
- **Docker Desktop**: [docker.com](https://www.docker.com/products/docker-desktop/) → aktifkan WSL2 backend

```powershell
npm install -g pm2

# uv — package & venv manager Python (rekomendasi)
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

### 2. Clone & konfigurasi

```powershell
git clone <repo-url> wa-cs-platform
cd wa-cs-platform
copy .env.example .env
notepad .env   # isi sesuai panduan Mac di atas
```

### 3. Jalankan database

```powershell
docker compose up -d postgres chromadb
docker compose ps
```

### 4. Backend

**Dengan uv (rekomendasi):**

```powershell
cd backend
uv venv
uv pip install -r requirements.txt
uv run uvicorn main:app --reload --port 8000
```

<details>
<summary>Alternatif dengan pip/venv klasik</summary>

```powershell
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```
</details>

### 5. WA Agent

```powershell
cd agent
npm install
$env:DEVICE_ID="device-01"; $env:BACKEND_URL="http://localhost:8000"; node index.js

# Device kedua
$env:DEVICE_ID="device-02"; $env:WA_AGENT_PORT="3001"; $env:BACKEND_URL="http://localhost:8000"; node index.js
```

> Jika Puppeteer gagal launch Chromium:
> ```powershell
> npx puppeteer browsers install chrome
> ```

### 6. Dashboard

```powershell
cd dashboard
npm install
npm run dev
```

---

## Rekomendasi Server VPS (Biznet Gio NEO)

Komponen terberat adalah Puppeteer/Chromium — setiap device WA menjalankan satu instance Chromium (~350–500 MB RAM). Pilih spesifikasi berdasarkan jumlah device yang direncanakan.

| Jumlah Device WA | Spesifikasi Minimum | Keterangan |
|---|---|---|
| 1–2 device | 2 vCPU, 4 GB RAM, 60 GB SSD | Bisnis kecil, 1–2 nomor aktif |
| 3–5 device | 4 vCPU, 8 GB RAM, 80 GB SSD | **Rekomendasi utama** — headroom cukup untuk spike |
| 6+ device | 8 vCPU, 16 GB RAM, 100 GB SSD | Volume tinggi, banyak nomor paralel |

Estimasi pemakaian RAM per komponen:

| Komponen | RAM |
|---|---|
| Chromium per device (Puppeteer) | ~350–500 MB |
| PostgreSQL | ~256 MB |
| ChromaDB | ~200 MB |
| FastAPI (2 workers) | ~200 MB |
| Node.js PM2 + OS overhead | ~300 MB |

**Catatan saat order VPS:**
- Gunakan OS **Ubuntu 22.04** — semua dependency sudah diuji di versi ini
- Minta **dedicated IP** agar port WA agent (3000–300x) tidak konflik
- Pilih paket dengan opsi **resize volume** — ChromaDB dan session WA bisa tumbuh seiring pemakaian
- Chromium berjalan headless, tidak butuh konfigurasi tambahan di VPS standar

Cek katalog dan harga terbaru: `biznetgio.com/product/neo-virtual-machine`

---

## Deploy ke VPS (Ubuntu 22.04)

### 1. Persiapan server

```bash
ssh root@<VPS_IP>
apt update && apt upgrade -y
apt install -y git curl nginx certbot python3-certbot-nginx ufw

# Docker
curl -fsSL https://get.docker.com | sh
systemctl enable docker && systemctl start docker

# Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs

# Python 3.11
apt install -y python3.11 python3.11-venv python3-pip

# PM2
npm install -g pm2

# Chromium system dependencies — wajib agar Puppeteer bisa launch browser
apt-get install -y \
  libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
  libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 \
  libasound2 libpango-1.0-0 libcairo2 libnspr4 libnss3

# User deploy (jangan pakai root)
useradd -m -s /bin/bash deploy
usermod -aG docker deploy
```

> **uv (rekomendasi)** dipasang per-user `deploy` agar binary ada di `~/.local/bin`:
> ```bash
> su - deploy
> curl -LsSf https://astral.sh/uv/install.sh | sh
> source ~/.bashrc   # muat PATH ~/.local/bin
> uv --version
> exit
> ```

### 2. Clone & konfigurasi

```bash
su - deploy
cd /home/deploy
git clone <repo-url> wa-cs-platform
cd wa-cs-platform
cp .env.example .env
nano .env
```

`.env` untuk production:

Generate dua secret key terlebih dahulu:
```bash
openssl rand -hex 32   # → SECRET_KEY
openssl rand -hex 32   # → WEBHOOK_SECRET
```

```env
# API key untuk Online LLM (OpenAI, DeepSeek, Groq, OpenRouter, dll)
LLM_API_KEY=sk-...

# API key khusus embedding KB (opsional). Kosongkan = pakai LLM_API_KEY.
# EMBEDDING_API_KEY=

# Timezone server — sesuaikan dengan jam operasional yang dikonfigurasi
TZ=Asia/Jakarta

DATABASE_URL=postgresql+asyncpg://user:GANTI_PASSWORD@localhost:5432/wa_cs_db
SECRET_KEY=<hasil_openssl_1>
WEBHOOK_SECRET=<hasil_openssl_2>

# OTP integration — generate: openssl rand -hex 32
# Kosongkan jika fitur OTP tidak digunakan
OTP_API_KEY=<hasil_openssl_3>

CHROMA_HOST=localhost
CHROMA_PORT=8001
ENVIRONMENT=production
BACKEND_PORT=8000
WA_AGENT_BASE_PORT=3000

# Redis — aktifkan untuk deployment multi-worker (uvicorn --workers N)
REDIS_URL=redis://localhost:6379/0

# reCAPTCHA v2 — wajib untuk production
RECAPTCHA_SECRET_KEY=6Le...
VITE_RECAPTCHA_SITE_KEY=6Le...

# Nama aplikasi (tampil di navbar, login, tab browser)
VITE_APP_NAME=SMTA

# Landing page: true = tampilkan sebelum login, false = langsung login
VITE_SUBSCRIPTION_MODE=true

# Email (SMTP) — ganti sesuai provider
# Gmail: SMTP_HOST=smtp.gmail.com SMTP_PORT=587 + App Password
# Brevo/SendGrid: sesuaikan host dan port provider
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=emailkamu@gmail.com
SMTP_PASS=app-password-16-digit
SMTP_FROM=noreply@yourdomain.com
```

> `VITE_RECAPTCHA_SITE_KEY` harus diisi **sebelum** build dashboard.  
> Daftar di [google.com/recaptcha/admin](https://www.google.com/recaptcha/admin) → reCAPTCHA v2 → masukkan domain.

### 3. Jalankan infrastruktur

```bash
docker compose up -d postgres chromadb redis
docker compose ps   # semua harus "running"
```

### 4. Setup backend

**Dengan uv (rekomendasi):**

```bash
cd /home/deploy/wa-cs-platform/backend
uv venv
uv pip install -r requirements.txt
```

<details>
<summary>Alternatif dengan pip/venv klasik</summary>

```bash
cd /home/deploy/wa-cs-platform/backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```
</details>

> Kedua cara sama-sama menghasilkan `.venv/` di folder `backend/`, jadi `ExecStart` systemd di bawah (`.venv/bin/uvicorn`) tetap valid tanpa perubahan.

### 5. Systemd service — Backend

```bash
sudo nano /etc/systemd/system/wa-backend.service
```

```ini
[Unit]
Description=SMTA Backend
After=network.target docker.service
Requires=docker.service

[Service]
Type=simple
User=deploy
WorkingDirectory=/home/deploy/wa-cs-platform/backend
EnvironmentFile=/home/deploy/wa-cs-platform/.env
ExecStart=/home/deploy/wa-cs-platform/backend/.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000 --workers 2
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable wa-backend
sudo systemctl start wa-backend
sudo systemctl status wa-backend   # harus "active (running)"
```

### 6. Install & setup WA Agent

```bash
cd /home/deploy/wa-cs-platform/agent
npm install

# Agar PM2 auto-start setelah reboot
pm2 startup
# Jalankan command yang muncul (copy-paste), lalu:
pm2 save

# Log rotation — cegah log file membengkak dan memenuhi disk
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M
pm2 set pm2-logrotate:retain 7
pm2 set pm2-logrotate:compress true

# Lihat log aktif
pm2 logs <device-id>

# Baca log lama yang sudah di-compress
zcat ~/.pm2/logs/<device-id>-out-YYYY-MM-DD.log.gz
```

Agent distart via dashboard (Perangkat CS → Start), atau manual:

```bash
# Ambil WEBHOOK_SECRET dari .env backend
WEBHOOK_SECRET=$(grep WEBHOOK_SECRET /home/deploy/wa-cs-platform/.env | cut -d= -f2)

DEVICE_ID=device-01 BACKEND_URL=http://localhost:8000 WA_AGENT_PORT=3000 \
  WEBHOOK_SECRET=$WEBHOOK_SECRET \
  pm2 start index.js --name device-01 --no-autorestart
pm2 save
```

### 7. Build Dashboard

```bash
cd /home/deploy/wa-cs-platform/dashboard
npm install
npm run build
# Output: dashboard/dist/
```

### 8. Konfigurasi Nginx

```bash
sudo nano /etc/nginx/sites-available/wa-cs
```

```nginx
server {
    server_name yourdomain.com;

    # Dashboard (React SPA)
    location / {
        root /home/deploy/wa-cs-platform/dashboard/dist;
        try_files $uri $uri/ /index.html;
    }

    # Backend API
    location /api/ {
        proxy_pass http://127.0.0.1:8000/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        client_max_body_size 25M;
    }

    # Webhook (tanpa prefix /api/)
    location /webhook/ {
        proxy_pass http://127.0.0.1:8000/webhook/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    # WebSocket real-time
    location /ws {
        proxy_pass http://127.0.0.1:8000/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 86400;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/wa-cs /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

### 9. SSL

```bash
# Pastikan A record domain sudah pointing ke IP VPS
sudo certbot --nginx -d yourdomain.com
sudo systemctl status certbot.timer   # verifikasi auto-renew aktif
```

### 10. Firewall

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

### Jika pakai Ollama

```bash
curl -fsSL https://ollama.com/install.sh | sh
systemctl enable ollama && systemctl start ollama
ollama pull llama3
# Verifikasi: ollama list
```

Di dashboard → Pengaturan → LLM Provider → Ollama → isi URL `http://localhost:11434/v1` dan nama model.

---

## Maintenance

### Cek status semua service

```bash
sudo systemctl status wa-backend nginx
pm2 list
docker compose ps
```

### Lihat log

```bash
# Backend
sudo journalctl -u wa-backend -f

# WA Agent
pm2 logs device-01
pm2 logs device-01 --lines 100 --nostream

# Nginx
sudo tail -f /var/log/nginx/error.log
```

### Restart service

```bash
sudo systemctl restart wa-backend
pm2 restart device-01
sudo systemctl reload nginx
```

### Update aplikasi

```bash
cd /home/deploy/wa-cs-platform
git pull origin main

# Backend — install dependency baru jika ada
cd backend
uv pip install -r requirements.txt -q   # uv (rekomendasi)
# atau pip klasik: source .venv/bin/activate && pip install -r requirements.txt -q
sudo systemctl restart wa-backend

# Agent — restart agar kode terbaru aktif
pm2 restart device-01 device-02

# Dashboard
cd ../dashboard
npm install
npm run build
sudo systemctl reload nginx
```

### Backup database

```bash
# Manual
docker exec $(docker compose ps -q postgres) \
  pg_dump -U user wa_cs_db > backup_$(date +%Y%m%d_%H%M).sql

# Otomatis harian jam 02:00 — tambahkan ke crontab (crontab -e):
0 2 * * * docker exec $(docker compose -f /home/deploy/wa-cs-platform/docker-compose.yml ps -q postgres) \
  pg_dump -U user wa_cs_db > /home/deploy/backups/backup_$(date +\%Y\%m\%d).sql
```

---

## CI/CD dengan GitHub Actions

Workflow tersedia di `.github/workflows/`:

| File | Trigger | Fungsi |
|---|---|---|
| `test.yml` | Push ke `main`/`develop`, PR | Test backend + build check dashboard |
| `deploy.yml` | Push ke `main` | Build → upload → restart backend + nginx |

### GitHub Secrets yang dibutuhkan

| Secret | Nilai |
|---|---|
| `VPS_HOST` | IP atau domain VPS |
| `VPS_USER` | `deploy` |
| `VPS_SSH_KEY` | Private key SSH |
| `LLM_API_KEY` | API key Online LLM (OpenAI atau provider compatible lainnya) |
| `VITE_RECAPTCHA_SITE_KEY` | reCAPTCHA site key |

```bash
# Generate SSH key deploy
ssh-keygen -t ed25519 -C "github-deploy" -f ~/.ssh/deploy_key -N ""
ssh-copy-id -i ~/.ssh/deploy_key.pub deploy@<VPS_IP>
cat ~/.ssh/deploy_key   # isi ini ke secret VPS_SSH_KEY
```

```bash
# sudo visudo — izin restart tanpa password prompt:
deploy ALL=(ALL) NOPASSWD: /bin/systemctl restart wa-backend, /bin/systemctl reload nginx, /bin/systemctl is-active wa-backend, /bin/journalctl
```

---

## Checklist Pre-launch

- [ ] `.env` terisi lengkap: `SECRET_KEY`, `DATABASE_URL`, `LLM_API_KEY` (jika pakai Online LLM)
- [ ] `WEBHOOK_SECRET` diisi dan sama antara backend dan semua agent Node.js
- [ ] `OTP_API_KEY` diisi jika menggunakan fitur integrasi OTP
- [ ] `docker compose ps` — postgres dan chromadb running
- [ ] `curl http://localhost:8000/health` → `{"status":"ok"}`
- [ ] Minimal 1 dokumen di Basis Pengetahuan
- [ ] Minimal 1 device WA terhubung (status ● Terhubung)
- [ ] Test kirim pesan via Uji Coba Reply AI berhasil sampai ke WA tujuan
- [ ] Test Uji Coba Broadcast berhasil — coba kirim pesan + file ke nomor tujuan
- [ ] SSL aktif (HTTPS green lock)
- [ ] Firewall aktif (`sudo ufw status`)
- [ ] PM2 startup dikonfigurasi (`pm2 startup && pm2 save`)
- [ ] GitHub Secrets diisi semua
- [ ] reCAPTCHA site key diisi sebelum build dashboard (production)

---

## Troubleshooting

### Device zombie — QR tidak muncul setelah device lain berhasil connect

**Gejala:** PM2 `online`, tapi QR tidak generate. Klik "Request QR" di dashboard tidak berhasil. Device lain yang baru saja connect tidak terpengaruh.

**Penyebab:** WhatsApp server mengirim disconnect reason `UNLAUNCHED` ke device yang gagal launch (bisa karena rate-limit saat 5 Chrome instance start bersamaan, atau session corrupt). Agent mendeteksi ini sebagai "banned" → tidak auto-reinit → proses hidup tapi WA client mati (zombie).

**Fix — restart PM2 device yang zombie:**

```bash
pm2 restart <device-id>
# Contoh:
pm2 restart device-edu
```

Setelah restart, QR akan generate ulang dari nol.

**Jika setelah restart masih error (`The browser is already running` di log)** — Chrome dari sesi sebelumnya masih hidup. Kill manual dulu:

```bash
# Cek PID Chrome untuk device tersebut
ps aux | grep "session-<device-id>" | grep -v grep

# Kill Chrome (ganti <device-id> dengan nama device aktual)
pkill -9 -f "session-<device-id>"

# Tunggu 2 detik, lalu restart
sleep 2 && pm2 restart <device-id>
```

**Jika masih gagal (session corrupt / LOGOUT dari HP)** — hapus session lama:

```bash
pkill -9 -f "session-<device-id>"
rm -rf agent/.wwebjs_auth/session-<device-id>
pm2 restart <device-id>
```

Setelah ini QR muncul fresh — scan ulang via HP.

---

**Tips untuk setup multi-device (3+ device sekaligus):**

Jangan start semua device dalam hitungan detik bersamaan. Start satu per satu dengan jeda ~10 detik antar device agar WA server tidak rate-limit:

```bash
pm2 start index.js --name device-01 ... && sleep 10
pm2 start index.js --name device-02 ... && sleep 10
pm2 start index.js --name device-03 ...
```

---

### Cek PID Chrome per device

```bash
# Semua Chrome yang sedang berjalan, dikelompokkan per device
ps aux | grep -i "wwebjs_auth" | grep -v grep | awk '{print $2, $11, $NF}' | grep "session-"
```

---

### Log agent tidak muncul di PM2

```bash
pm2 logs <device-id> --lines 200
# Atau filter error saja:
pm2 logs <device-id> --lines 200 --nostream | grep -i "error\|UNLAUNCHED\|disconnect"
```
