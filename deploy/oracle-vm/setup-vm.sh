#!/usr/bin/env bash
# Safe, idempotent Oracle Cloud Always Free Ubuntu VM setup script.
# Preserves existing Node.js + Express + HTML/CSS/JS + SQLite architecture (same origin).
# Does NOT upload or overwrite any local DB, secrets, or real customer documents.
set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "Usage: sudo bash setup-vm.sh <PUBLIC_DOMAIN_EG_IP.sslip.io>"
  exit 1
fi

echo "[1/7] Installing system utilities, Caddy (auto HTTPS), and firewall tools..."
apt-get update -y
apt-get install -y curl ca-certificates gnupg sqlite3 debian-keyring debian-archive-keyring apt-transport-https ufw

# Install Node.js 26 LTS (NodeSource) if not already installed (required for built-in node:sqlite)
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  echo "[2/7] Installing Node.js LTS..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
echo "Node version: $(node -v)"

# Install Caddy for automatic Let's Encrypt HTTPS
if ! command -v caddy >/dev/null 2>&1; then
  echo "[3/7] Installing Caddy..."
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -y
  apt-get install -y caddy
fi

echo "[4/7] Creating persistent data/storage directories outside code directory..."
mkdir -p /var/lib/delisle-port-ocr/data /var/lib/delisle-port-ocr/storage/documents /var/lib/delisle-port-ocr/backups /etc/delisle-port-ocr
chown -R ubuntu:ubuntu /var/lib/delisle-port-ocr /opt/delisle-port-ocr

echo "[5/7] Installing backend production dependencies..."
sudo -u ubuntu bash -c 'cd /opt/delisle-port-ocr/backend-node && npm ci --omit=dev || npm install --omit=dev'

echo "[6/7] Configuring environment file (preserving existing if present)..."
if [ ! -f /etc/delisle-port-ocr/app.env ]; then
  SECRET="$(openssl rand -hex 32)"
  sed "s/REPLACE_WITH_OPENSSL_RAND_HEX_32/${SECRET}/" /opt/delisle-port-ocr/deploy/oracle-vm/app.env.template > /etc/delisle-port-ocr/app.env
  chown root:ubuntu /etc/delisle-port-ocr/app.env
  chmod 640 /etc/delisle-port-ocr/app.env
fi

# Configure daily WAL-safe SQLite backup cron job
cat >/etc/cron.d/delisle-port-ocr-backup <<'EOF'
0 3 * * * ubuntu sqlite3 /var/lib/delisle-port-ocr/data/port_ocr.db ".backup '/var/lib/delisle-port-ocr/backups/port_ocr_$(date +\%Y\%m\%d).db'" && find /var/lib/delisle-port-ocr/backups -name 'port_ocr_*.db' -mtime +14 -delete
EOF

echo "[7/7] Enabling systemd service & Caddy HTTPS (${DOMAIN})..."
cp /opt/delisle-port-ocr/deploy/oracle-vm/delisle-port-ocr.service /etc/systemd/system/delisle-port-ocr.service
sed "s/<PUBLIC_DOMAIN>/${DOMAIN}/g" /opt/delisle-port-ocr/deploy/oracle-vm/Caddyfile.template > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now delisle-port-ocr
systemctl enable --now caddy
systemctl restart caddy

# Open only HTTP/HTTPS/SSH on VM OS firewall (also allow ports 80 & 443 in OCI VCN Security List!)
ufw allow 22/tcp || true
ufw allow 80/tcp || true
ufw allow 443/tcp || true

echo ""
echo "Setup complete! Test with:"
echo "  curl -sf https://${DOMAIN}/api/health"
echo "Create your first admin/demo user securely via SSH (never commit passwords):"
echo "  cd /opt/delisle-port-ocr/backend-node && set -a && source /etc/delisle-port-ocr/app.env && set +a && BOOTSTRAP_EMAIL=User BOOTSTRAP_PASSWORD='<strong-password>' BOOTSTRAP_ROLE=coordinator node scripts/bootstrap-user.js"
