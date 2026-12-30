#!/bin/sh
# Firefox et WebKit (le moteur de Safari), avec les bibliothèques qui leur manquent dans ~/navigateurs, que playwright.config.js
# leur donne. Pour un Debian ou un Ubuntu où apt marche mais où rien ne s'installe (un conteneur sans droits) ; ailleurs :
#   npx playwright install --with-deps firefox webkit
set -eu
cd "$(dirname "$0")"
dossier="$HOME/navigateurs"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/paquets/partial" "$tmp/listes/partial"
# Aussi pour l'apt que Playwright interroge : listes et paquets à part, ceux du système ne sont pas toujours à nous.
printf 'Dir::State::lists "%s/listes";\nDir::Cache "%s";\nAPT::Sandbox::User "root";\n' "$tmp" "$tmp" > "$tmp/apt.conf"
export APT_CONFIG="$tmp/apt.conf"
# Sans droit sur son cache, apt finit en erreur même quand il a tout lu : un paquet introuvable arrête la suite.
apt-get -q update || true
# Playwright sort en erreur quand il manque des paquets, et les nomme, dépendances comprises, un par ligne en retrait.
if npx playwright install-deps --dry-run firefox webkit > "$tmp/liste" 2>&1; then
  paquets=
else
  paquets=$(sed -n 's/^  \([a-z0-9][a-z0-9.+-]*\)$/\1/p' "$tmp/liste")
  [ -n "$paquets" ] || { cat "$tmp/liste" >&2; exit 1; }
fi
rm -rf "$dossier"
mkdir "$dossier"
if [ -n "$paquets" ]; then
  (cd "$tmp/paquets" && apt-get -q download $paquets)
  for paquet in "$tmp"/paquets/*.deb; do dpkg-deb -x "$paquet" "$dossier"; done
  # Le https de WebKit seulement : ses voisins cherchent des réglages de bureau et font planter son réseau.
  find "$dossier"/usr/lib/*/gio/modules -type f ! -name 'libgiognutls.so' -delete
fi
PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npx playwright install firefox webkit
# Le lanceur de WebKit oublie le chemin de bibliothèques qu'on lui donne.
sed -i 's#/sys/lib"$#/sys/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"#' "$HOME"/.cache/ms-playwright/webkit-*/minibrowser-*/MiniBrowser
