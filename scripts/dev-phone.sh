#!/usr/bin/env bash
# Serves the site over https on this Wi-Fi network, so a phone can open it and
# use its camera. The certificate is made here, so the phone warns about it once.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
IP="$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || true)"
[ -n "$IP" ] || { echo "This Mac is not on a Wi-Fi network." >&2; exit 1; }
mkdir -p .phone-cert
if ! { [ -f .phone-cert/cert.pem ] && openssl x509 -in .phone-cert/cert.pem -noout -checkend 86400 >/dev/null \
  && openssl x509 -in .phone-cert/cert.pem -noout -text | grep -qE "IP Address:${IP//./\\.}(,|$)"; }; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 90 -subj "/CN=NailedIT on this Wi-Fi" \
    -addext "subjectAltName=IP:$IP" -addext "extendedKeyUsage=serverAuth" \
    -keyout .phone-cert/key.pem -out .phone-cert/cert.pem 2>/dev/null
fi
echo "On your phone: https://$IP:8081/lab/try-on"
exec npx vite --mode phone --host 0.0.0.0 --port 8081 --strictPort
