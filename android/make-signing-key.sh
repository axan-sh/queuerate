#!/bin/bash
# Creates the key that signs the Android app. Run it once and keep the key: Android only installs
# an update that is signed with the same key, and Google recognizes the app by it.
set -euo pipefail
cd "$(dirname "$0")"

folder="signing"
key="$folder/queuerate.p12"
if [ -e "$key" ]; then
  echo "There is already a key: android/$key"
else
  mkdir -p "$folder"
  chmod 700 "$folder"
  umask 077
  openssl rand -hex 24 > "$folder/password.txt"
  openssl req -x509 -newkey rsa:4096 -sha256 -days 10950 -nodes -subj "/CN=Queuerate" \
    -keyout "$folder/key.pem" -out "$folder/certificate.pem" 2>/dev/null
  openssl pkcs12 -export -name queuerate -inkey "$folder/key.pem" -in "$folder/certificate.pem" \
    -out "$key" -passout "file:$folder/password.txt"
  rm "$folder/key.pem"
  base64 < "$key" | tr -d '\n' > "$folder/queuerate.p12.base64"
  echo "Created android/$key. Copy the folder android/$folder to a safe place, and never publish it."
fi

echo
echo "Package name: io.github.axansh.queuerate"
openssl x509 -in "$folder/certificate.pem" -noout -fingerprint -sha1 | sed 's/.*=/SHA-1:        /'
