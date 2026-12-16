#!/usr/bin/env bash
# Makes the release signing key of the native Android app, ONCE, on Frank's Mac.
#
# Why on the Mac and not in a cloud session: the key is what proves every APK update comes from
# us. Lose it and every installed copy must be uninstalled before a new one installs; leak it and
# anyone can ship an APK that Android accepts as an update of Backstage. So the password is made
# here at random, goes straight into the macOS Keychain and into GitHub's encrypted secrets, and is
# never printed, typed or sent anywhere else. Nobody, Claude included, ever sees it.
#
# What it does:
#   1. makes the key (PKCS12, RSA 4096, valid ~27 years) in a backup folder in ~/Documents;
#   2. saves the password in the Keychain as «Backstage Android release key»;
#   3. creates the GitHub environment `android-release` (only `main` may use it) and stores the
#      three secrets .github/workflows/android-release.yml reads;
#   4. prints the certificate's SHA-256, which is public and goes into app/appAuth/androidAssetLinks.ts.
#
# If a run stops after step 2, running it again reuses that key and its Keychain password and goes
# on from step 3. It never makes a second key over an existing one.
#
# Needs: Java's keytool (`brew install openjdk` if missing), gh signed in to GitHub (`gh auth login`)
# with admin on the repo, and openssl (built into macOS).
set -euo pipefail

REPO="FrankERP/owt-kb-v1"
ENV_NAME="android-release"
ALIAS="backstage"
KEYCHAIN_SERVICE="Backstage Android release key"
BACKUP_DIR="$HOME/Documents/Backstage llave Android"
KEYSTORE="$BACKUP_DIR/backstage-release.p12"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# macOS's /usr/bin/keytool is only a stub that asks to install Java, and Homebrew's openjdk is not on
# the PATH, so look for a real one: the system Java, Homebrew's, then Android Studio's bundled one.
KEYTOOL=""
for candidate in \
  "$(/usr/libexec/java_home 2>/dev/null)/bin/keytool" \
  /opt/homebrew/opt/openjdk/bin/keytool /usr/local/opt/openjdk/bin/keytool \
  "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool"; do
  if [ -x "$candidate" ]; then KEYTOOL="$candidate"; break; fi
done
[ -n "$KEYTOOL" ] || die "Falta Java (keytool). Instálalo con: brew install openjdk   y vuelve a correr este script."
command -v gh >/dev/null || die "Falta gh. Instálalo con: brew install gh   y luego: gh auth login"
command -v openssl >/dev/null || die "Falta openssl."
gh auth status >/dev/null 2>&1 || die "gh no tiene sesión. Corre: gh auth login"
# Variables next to «» or other non-ASCII text are always written as ${NAME}: macOS's bash 3.2
# reads the first byte of «/» as part of a bare $NAME and stops with "unbound variable".
HAVE_KEY=0; [ -e "$KEYSTORE" ] && HAVE_KEY=1
HAVE_PW=0; security find-generic-password -s "$KEYCHAIN_SERVICE" >/dev/null 2>&1 && HAVE_PW=1

if [ "$HAVE_KEY" = 1 ] && [ "$HAVE_PW" = 1 ]; then
  # A run that stopped after step 2 (key and password saved, GitHub not done yet). Pick it up
  # with the SAME key: making a new one would break every APK already signed with this one.
  say "Ya hay llave y contraseña de una corrida anterior: sigo con esas (no creo otra)"
  BACKSTAGE_KEY_PW="$(security find-generic-password -s "$KEYCHAIN_SERVICE" -w)"
  export BACKSTAGE_KEY_PW
  "$KEYTOOL" -list -keystore "$KEYSTORE" -alias "$ALIAS" -storepass:env BACKSTAGE_KEY_PW >/dev/null 2>&1 \
    || die "La contraseña del Llavero no abre \"${KEYSTORE}\". No toco nada; avísale a Claude."
elif [ "$HAVE_KEY" = 1 ]; then
  die "Hay llave en \"${KEYSTORE}\" pero su contraseña no está en el Llavero, así que no sirve. Si nunca la usaste para firmar, bórrala con:  rm \"${KEYSTORE}\"   y vuelve a correr este script."
elif [ "$HAVE_PW" = 1 ]; then
  die "Hay una contraseña «${KEYCHAIN_SERVICE}» en el Llavero pero no hay llave. Bórrala con:  security delete-generic-password -s \"${KEYCHAIN_SERVICE}\"   y vuelve a correr este script."
else
  say "1/4 Creando la llave"
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  # 32 random letters and digits. Exported only for keytool's -storepass:env, never echoed.
  BACKSTAGE_KEY_PW="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-32)"
  export BACKSTAGE_KEY_PW
  [ "${#BACKSTAGE_KEY_PW}" -eq 32 ] || die "No se pudo generar la contraseña."
  "$KEYTOOL" -genkeypair -storetype PKCS12 -keystore "$KEYSTORE" -alias "$ALIAS" \
    -keyalg RSA -keysize 4096 -validity 10000 \
    -dname "CN=OWT Backstage, O=Oasis Worship Team" \
    -storepass:env BACKSTAGE_KEY_PW -keypass:env BACKSTAGE_KEY_PW >/dev/null 2>&1
  chmod 600 "$KEYSTORE"

  say "2/4 Guardando la contraseña en el Llavero de tu Mac"
  security add-generic-password -a "$ALIAS" -s "$KEYCHAIN_SERVICE" -w "$BACKSTAGE_KEY_PW" \
    -j "Contraseña de backstage-release.p12 (firma del APK de Backstage). No la borres."
fi

cat > "$BACKUP_DIR/LEEME.txt" <<TXT
Llave de firma de Backstage para Android (creada $(date +%Y-%m-%d))

- backstage-release.p12: la llave. Alias: $ALIAS
- La contraseña NO está en esta carpeta: está en el Llavero de tu Mac como
  «${KEYCHAIN_SERVICE}» (app Acceso a Llaveros). Guárdala también en tu gestor
  de contraseñas.
- Guarda una copia de esta carpeta fuera de la Mac (USB o nube privada).
  Sin esta llave y su contraseña no se puede volver a actualizar la app instalada.
- Una copia funcional ya está en los secretos de GitHub (entorno $ENV_NAME).
TXT

say "3/4 Guardando los secretos en GitHub (entorno ${ENV_NAME}, solo main)"
gh api -X PUT "repos/$REPO/environments/$ENV_NAME" \
  -F "deployment_branch_policy[protected_branches]=false" \
  -F "deployment_branch_policy[custom_branch_policies]=true" >/dev/null
gh api -X POST "repos/$REPO/environments/$ENV_NAME/deployment-branch-policies" \
  -f name=main -f type=branch >/dev/null 2>&1 || true   # already there on a second run
base64 -i "$KEYSTORE" | gh secret set BACKSTAGE_ANDROID_KEYSTORE_B64 --repo "$REPO" --env "$ENV_NAME"
printf '%s' "$BACKSTAGE_KEY_PW" | gh secret set BACKSTAGE_ANDROID_KEYSTORE_PASSWORD --repo "$REPO" --env "$ENV_NAME"
printf '%s' "$ALIAS" | gh secret set BACKSTAGE_ANDROID_KEY_ALIAS --repo "$REPO" --env "$ENV_NAME"

say "4/4 Huella pública del certificado (cópiala y mándasela a Claude)"
"$KEYTOOL" -list -v -keystore "$KEYSTORE" -alias "$ALIAS" -storepass:env BACKSTAGE_KEY_PW \
  | sed -n 's/^[[:space:]]*SHA256: //p'
unset BACKSTAGE_KEY_PW

say "Listo. Respaldo en: $BACKUP_DIR"
open "$BACKUP_DIR" 2>/dev/null || true
