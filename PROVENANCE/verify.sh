#!/usr/bin/env bash
# Verifies that this copy is the original release signed by IT Solutions USA.
# Usage, from the root of a clone:  bash PROVENANCE/verify.sh
set -u
cd "$(dirname "$0")/.." || exit 1
P=PROVENANCE
ROOT_SHA256="81:E6:9F:7E:BD:5C:7F:C0:06:A6:45:E0:08:59:EA:E6:4B:3A:81:B0:8C:E9:87:6D:35:F5:83:7C:70:58:AF:AC"
if [ -t 1 ]; then G=$'\e[1;32m'; R=$'\e[1;31m'; Y=$'\e[1;33m'; D=$'\e[0;90m'; N=$'\e[0m'; else G=; R=; Y=; D=; N=; fi
ok=1
pass() { printf '%sPASS%s  %s\n' "$G" "$N" "$1"; }
fail() { printf '%sFAIL%s  %s\n' "$R" "$N" "$1"; ok=0; }
command -v openssl >/dev/null || { echo "openssl is required"; exit 2; }
if command -v sha256sum >/dev/null; then SUM="sha256sum"; else SUM="shasum -a 256"; fi
for f in root-ca.pem signer-cert.pem signer-public-key.pem SHA256SUMS SHA256SUMS.sig; do
  [ -f "$P/$f" ] || { fail "missing $P/$f"; exit 1; }
done
echo "Provenance check - Exchange View"
echo
root=$(openssl x509 -in "$P/root-ca.pem" -noout -fingerprint -sha256 | cut -d= -f2)
[ "$root" = "$ROOT_SHA256" ] && pass "Root certificate is the I.T. Solutions USA Local Root CA" || fail "Root certificate is not the IT Solutions USA root"
openssl verify -no_check_time -CAfile "$P/root-ca.pem" "$P/signer-cert.pem" >/dev/null 2>&1 \
  && pass "Signing certificate is issued by that root" || fail "Signing certificate does not chain to the root"
[ "$(openssl x509 -in "$P/signer-cert.pem" -pubkey -noout)" = "$(cat "$P/signer-public-key.pem")" ] \
  && pass "Public key matches the signing certificate" || fail "Public key does not match the certificate"
openssl dgst -sha256 -verify "$P/signer-public-key.pem" -signature "$P/SHA256SUMS.sig" "$P/SHA256SUMS" >/dev/null 2>&1 \
  && pass "File list (SHA256SUMS) carries a valid IT Solutions USA signature" || fail "Signature on SHA256SUMS is not valid"
total=$(wc -l < "$P/SHA256SUMS" | tr -d ' ')
bad=$($SUM -c "$P/SHA256SUMS" 2>/dev/null | grep -v ': OK$' || true)
if [ -z "$bad" ]; then pass "All $total files match their signed fingerprints"; else fail "Files changed since signing:"; echo "$bad" | sed 's/^/        /'; fi
if command -v git >/dev/null && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  extra=$(git ls-files | grep -v '^PROVENANCE/' | grep -v -x -F -f <(sed 's/^[0-9a-f]*  //' "$P/SHA256SUMS") || true)
  [ -n "$extra" ] && { printf '%sNOTE%s  Files added after signing (not covered by the signature):\n' "$Y" "$N"; echo "$extra" | sed 's/^/        /'; }
fi
if [ -f "$P/SHA256SUMS.ots" ]; then
  if command -v ots >/dev/null; then
    ots verify "$P/SHA256SUMS.ots" >/dev/null 2>&1 && pass "Bitcoin timestamp confirmed (OpenTimestamps)" \
      || printf '%sINFO%s  Bitcoin timestamp present; confirm with: ots verify %s/SHA256SUMS.ots\n' "$Y" "$N" "$P"
  else
    printf '%sINFO%s  Bitcoin timestamp present (%s/SHA256SUMS.ots); to confirm: pip install opentimestamps-client\n' "$Y" "$N" "$P"
  fi
fi
echo
subject=$(openssl x509 -in "$P/signer-cert.pem" -noout -subject | sed 's/^subject= *//')
serial=$(openssl x509 -in "$P/signer-cert.pem" -noout -serial | cut -d= -f2)
mh=$($SUM "$P/SHA256SUMS" | cut -d' ' -f1)
printf '%sSigner%s       %s\n' "$D" "$N" "$subject"
printf '%sSerial%s       %s\n' "$D" "$N" "$serial"
printf '%sSHA256SUMS%s   %s\n' "$D" "$N" "$mh"
echo
if [ "$ok" = 1 ]; then printf '%sVERIFIED%s  Original release signed by IT Solutions USA\n' "$G" "$N"; exit 0
else printf '%sNOT VERIFIED%s  This copy differs from the signed IT Solutions USA release\n' "$R" "$N"; exit 1; fi
