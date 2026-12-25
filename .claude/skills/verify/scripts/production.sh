#!/usr/bin/env bash
# Contrôle de la production en LECTURE SEULE : uniquement des GET avec curl, sans compte, sans navigateur
# (le site envoie des POST de mesure d'usage dès qu'une page s'ouvre dans un navigateur).
#   bash .claude/skills/verify/scripts/production.sh
set -uo pipefail
API=https://api.dg.sakai.sn; SITE=https://dg.sakai.sn; TEST=https://test-dg.sakai.sn; E=0
lire() { curl -sS --max-time 20 --get "$@"; }
dire() { if [ "$1" = 0 ]; then echo "  ok     $2"; else E=1; echo "  ÉCHEC  $2"; fi; }

echo "Santé"; s=$(lire "$API/health" 2>&1); [[ $s == *'"status":"ok"'* ]]; dire $? "$API/health → $s"

for h in "$SITE" "$TEST"; do
  echo "$h"
  # Le code de sortie de curl fait foi : un proxy peut répondre 403 ou 502 à la place du site.
  if ! erreur=$(lire -o /dev/null "$h/" 2>&1); then
    echo "  INCONNU  injoignable d'ici : $erreur"; E=1
    [ "$h" = "$TEST" ] && echo "  → API non vérifiable : À TRAITER COMME LA PRODUCTION"
    continue
  fi
  entetes=$(lire -D - -o /dev/null "$h/" 2>/dev/null | tr -d '\r')
  for p in / /guide /login /scanner /famille/connexion /eleve/connexion; do
    c=$(lire -o /dev/null -w '%{http_code}' "$h$p" 2>/dev/null); [ "$c" = 200 ]; dire $? "$p → $c"; done
  for n in content-security-policy strict-transport-security x-frame-options x-content-type-options; do grep -qi "^$n:" <<<"$entetes"; dire $? "en-tête $n"; done
  grep -i '^permissions-policy:' <<<"$entetes" | grep -q 'camera=(self)'; dire $? "caméra autorisée pour /scanner"
  # À quelle API ce site parle-t-il ? Adresse écrite dans le build, et adresse permise par la CSP.
  js=$(lire "$h/" | grep -oE '/assets/[^"]+\.js' | sort -u)
  trouvees=$({ for f in $js; do lire "$h$f"; done; echo "$entetes" | grep -i '^content-security-policy:'; } | grep -oE 'https://api[a-z0-9.-]*\.sakai\.sn' | sort -u | tr '\n' ' ')
  echo "  API utilisée : ${trouvees:-introuvable}"
  if [ "$h" = "$TEST" ]; then
    if [ -n "$trouvees" ] && [[ $trouvees != *"$API"* ]]; then echo "  → autre API que la production"; else echo "  → À TRAITER COMME LA PRODUCTION"; fi; fi
done
exit $E
