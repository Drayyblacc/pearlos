#!/bin/sh
# Puts Pearl OS on a name of your own (for example pearl.example.co.uk) with a real certificate, while it stays
# private: the name only opens on devices allowed onto your Tailscale network. For Linux, with the DNS at 20i.
# Run it as your normal user. It asks for your password (sudo) for the parts that need it.
#
#   sh scripts/owndomain.sh setup NAME    everything, in order. Safe to run again after fixing a problem
#   sh scripts/owndomain.sh key           save or replace the 20i API key (typed, never shown)
#   sh scripts/owndomain.sh check NAME    ask 20i for the records. Changes nothing
#   sh scripts/owndomain.sh status        certificate dates, and whether each part is running
#   sh scripts/owndomain.sh undo          go back to the plain Tailscale address on port 443
#
# What setup does: saves the 20i key where only root can read it, proves it can place and remove a DNS record,
# gets a free certificate from Let's Encrypt (proved through the DNS, because this computer cannot be reached
# from the internet), puts the Caddy web server in front of Pearl OS, and moves the Tailscale address to port 8443
# as a spare way in. The certificate renews by itself.
set -e
cd "$(dirname "$0")/.."
ETC=/etc/pearlos
LIB=/usr/local/lib/pearlos
PORT="$(sed -n 's/^Environment=PORT=//p' "$HOME/.config/systemd/user/pearlos.service" 2>/dev/null | head -1)"; PORT="${PORT:-4600}"
say() { printf '\n%s\n' "$*"; }
die() { printf '\n%s\n\n' "$*" >&2; exit 1; }
[ "$(uname)" = Linux ] || die "This is for the Linux computer that hosts Pearl OS."
[ "$(id -u)" != 0 ] || die "Run this as your normal user, not as root."

name_ok() {
  case "$1" in ""|*[!a-z0-9.-]*|.*|*.|*..*) die "Give the name people will type, in small letters, for example: sh scripts/owndomain.sh setup pearl.example.co.uk" ;; esac
  case "$1" in *.*.*) ;; *) die "Use a name with something in front of your domain, such as pearl.example.co.uk, so your main site is left alone." ;; esac
}

save_key() {
  say "The 20i general API key is under My20i, Reseller Preferences, API. It is the same one Pearl OS holds for hosting."
  printf "Paste it here and press Enter (nothing shows as you type): "
  stty -echo 2>/dev/null || true; read -r KEY; stty echo 2>/dev/null || true; echo
  [ -n "$KEY" ] || die "Nothing was entered. Nothing was changed."
  sudo install -d -m 700 -o root -g root "$ETC"
  printf '%s' "$KEY" | sudo tee "$ETC/20i.key" >/dev/null; KEY=
  sudo chmod 600 "$ETC/20i.key"
  echo "Saved where only root can read it."
}

install_parts() {
  sudo install -d -m 755 "$LIB"
  sudo install -m 755 scripts/dnsproof.py "$LIB/dnsproof.py"
  sudo tee "$LIB/certdeploy.sh" >/dev/null <<'EOF'
#!/bin/sh
# Run by certbot after every new certificate: gives the web server its own copy, then restarts it.
set -e
getent group caddy >/dev/null || exit 0
install -d -m 750 -o root -g caddy /etc/caddy/certs
for D in /etc/letsencrypt/live/*/; do
  N="$(basename "$D")"
  [ -f "$D/fullchain.pem" ] || continue
  install -m 640 -o root -g caddy "$D/fullchain.pem" "/etc/caddy/certs/$N.crt"
  install -m 640 -o root -g caddy "$D/privkey.pem" "/etc/caddy/certs/$N.key"
done
if grep -q "Written by Pearl OS" /etc/caddy/Caddyfile 2>/dev/null; then systemctl restart caddy || true; fi
EOF
  sudo chmod 755 "$LIB/certdeploy.sh"
}

case "${1:-}" in
  key) save_key ;;

  check)
    name_ok "$2"; install_parts
    sudo test -s "$ETC/20i.key" || die "No 20i key is saved yet. Run: sh scripts/owndomain.sh key"
    sudo python3 "$LIB/dnsproof.py" check "$2" ;;

  setup)
    NAME="$2"; name_ok "$NAME"
    command -v tailscale >/dev/null 2>&1 || die "Tailscale is not installed on this computer."
    TSIP="$(tailscale ip -4 2>/dev/null | head -1)"
    [ -n "$TSIP" ] || die "Tailscale is not connected on this computer."
    curl -s -o /dev/null --max-time 5 "http://127.0.0.1:$PORT/login" || die "Pearl OS is not answering on this computer. Start it first: sh scripts/server.sh start"

    say "1 of 5. Installing certbot, Caddy and dig..."
    sudo apt-get update -qq
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq certbot caddy dnsutils python3 curl >/dev/null
    install_parts
    # Caddy starts itself with a sample page as soon as it is installed. Stop it until its real settings are written
    grep -q "Written by Pearl OS" /etc/caddy/Caddyfile 2>/dev/null || sudo systemctl stop caddy 2>/dev/null || true

    say "2 of 5. The 20i key..."
    if sudo test -s "$ETC/20i.key"; then echo "Already saved. To replace it: sh scripts/owndomain.sh key"; else save_key; fi
    ZONE="${NAME#*.}"
    printf '%s' "$ZONE" | sudo tee "$ETC/zone" >/dev/null

    say "3 of 5. Checking Pearl OS can place a record in the DNS for $ZONE and remove it again (up to a few minutes)..."
    sudo python3 "$LIB/dnsproof.py" trial "$NAME" || die "Stopped at step 3. Nothing else was changed. Send the lines above over."

    say "4 of 5. The certificate..."
    if sudo test -f "/etc/letsencrypt/live/$NAME/fullchain.pem"; then echo "There is already a certificate for $NAME. Keeping it."
    else
      echo "Let's Encrypt gives certificates free under its subscriber agreement: https://letsencrypt.org/repository/"
      printf "Type yes to accept it and ask for a certificate for %s: " "$NAME"; read -r ANSWER
      [ "$ANSWER" = yes ] || die "Stopped. Nothing else was changed."
      sudo certbot certonly --manual --preferred-challenges dns \
        --manual-auth-hook "/usr/bin/python3 $LIB/dnsproof.py add" \
        --manual-cleanup-hook "/usr/bin/python3 $LIB/dnsproof.py remove" \
        --deploy-hook "$LIB/certdeploy.sh" \
        -d "$NAME" --agree-tos --register-unsafely-without-email --non-interactive \
        || die "Stopped at step 4: no certificate was issued. Pearl OS is still reachable exactly as before. Send the lines above over."
    fi
    sudo "$LIB/certdeploy.sh"
    sudo test -s "/etc/caddy/certs/$NAME.crt" || die "The certificate was issued but could not be copied for the web server. Send the lines above over."

    say "5 of 5. Putting the web server in front of Pearl OS..."
    if [ -f /etc/caddy/Caddyfile ] && ! grep -q "Written by Pearl OS" /etc/caddy/Caddyfile; then sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before_pearlos; fi
    sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
# Written by Pearl OS (scripts/owndomain.sh). Changes made here are replaced when that script runs again.
$NAME {
	tls /etc/caddy/certs/$NAME.crt /etc/caddy/certs/$NAME.key
	encode gzip
	reverse_proxy 127.0.0.1:$PORT
	header -Server
}
EOF
    sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || { sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile || true; die "Caddy did not accept its settings. Nothing was switched over. Send the lines above over."; }
    # Tailscale answers on port 443 itself while "serve" holds it, so it is moved to 8443 to make room
    sudo tailscale serve --https=443 off >/dev/null 2>&1 || true
    sudo systemctl enable caddy >/dev/null 2>&1 || true
    sudo systemctl restart caddy
    if command -v ufw >/dev/null 2>&1 && sudo ufw status 2>/dev/null | grep -q "Status: active"; then sudo ufw allow in on tailscale0 to any port 443 proto tcp >/dev/null; sudo ufw allow in on tailscale0 to any port 80 proto tcp >/dev/null; fi
    sleep 3
    CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 --resolve "$NAME:443:127.0.0.1" "https://$NAME/login" 2>/tmp/owndomain.err || true)"
    if [ "$CODE" != 200 ]; then
      cat /tmp/owndomain.err 2>/dev/null || true; sudo journalctl -u caddy -n 15 --no-pager 2>/dev/null || true
      sudo systemctl stop caddy || true; sudo tailscale serve --bg "$PORT" >/dev/null 2>&1 || true
      die "The web server did not show Pearl OS with the new certificate (it answered: ${CODE:-nothing}). Everything was put back, so the Tailscale address works as before. Send the lines above over."
    fi
    sudo tailscale serve --bg --https=8443 "$PORT" >/dev/null 2>&1 || echo "Note: the spare way in on port 8443 could not be set up. That does not stop anything else."
    HOSTNAME_TS="$(tailscale status --json 2>/dev/null | sed -n 's/.*"DNSName": *"\([^"]*\)\.".*/\1/p' | head -1)"
    say "Done on this computer. The certificate renews by itself."
    echo "Two things are left:"
    echo "  1. In the 20i DNS for $ZONE, the record for $NAME must be an A record to $TSIP, with no AAAA record for it."
    echo "  2. Then tell Pearl OS its new address:   sh scripts/server.sh address https://$NAME"
    [ -z "$HOSTNAME_TS" ] || echo "Spare way in if the name ever fails: https://$HOSTNAME_TS:8443"
    ;;

  status)
    if command -v certbot >/dev/null 2>&1; then sudo certbot certificates 2>/dev/null | grep -E "Certificate Name|Expiry Date" || echo "No certificate yet."; else echo "certbot is not installed."; fi
    printf 'Web server (Caddy): %s\n' "$(systemctl is-active caddy 2>/dev/null || true)"
    printf 'Automatic renewal:  %s\n' "$(systemctl is-active certbot.timer 2>/dev/null || true)"
    command -v tailscale >/dev/null 2>&1 && sudo tailscale serve status 2>/dev/null || true ;;

  undo)
    echo "This stops the web server and puts the Tailscale address back on port 443. The certificate is kept."
    printf "Type yes to go ahead: "; read -r ANSWER; [ "$ANSWER" = yes ] || { echo "Nothing was changed."; exit 0; }
    sudo systemctl disable --now caddy 2>/dev/null || true
    sudo tailscale serve --https=8443 off >/dev/null 2>&1 || true
    sudo tailscale serve --bg "$PORT"
    echo "Back on the Tailscale address. Now run: sh scripts/server.sh address https://THE-TAILSCALE-NAME" ;;

  *) sed -n '2,16p' "$0" ;;
esac
