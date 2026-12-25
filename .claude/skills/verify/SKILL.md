---
name: verify
description: Vérifie DaaraGest de bout en bout avant un merge ou après un changement. En local, sur une base jetable - migrations depuis zéro, seed, lint, types, tests unitaires et d'intégration, build, puis parcours dans le navigateur (français, arabe RTL, thème sombre, mobile). En production, lecture seule - /health et pages publiques. À utiliser pour « vérifie », « est-ce que tout marche », « teste avant le merge », ou pour contrôler un déploiement.
---

# Vérifier DaaraGest

Deux contrôles séparés. Le local peut tout écrire, la production rien.

## 1. En local

```bash
bash .claude/skills/verify/scripts/local.sh
```

Durée : environ 2 minutes. À lancer en arrière-plan si l'outil limite la durée des commandes. Il faut Node 20+, Playwright (Chromium) et PostgreSQL (`initdb`) ou Docker.

| Étape | Contenu |
|---|---|
| Base | PostgreSQL neuf sur un port libre, supprimé à la fin |
| Migrations et seed | depuis zéro ; seed de développement et seed de production, deux passages chacun |
| Contrôles | lint, types, build, tests unitaires, tests d'intégration |
| Navigateur | 72 pages : pages publiques, puis directeur et caissier en français, arabe, sombre, mobile, mobile arabe sombre |

Options :

- `--navigateur-seul` : après un changement d'interface.
- `--sans-navigateur` : après un changement de l'API seule.
- `--garder` : laisse le site ouvert pour explorer. Arrêter avec Ctrl+C.
- `ECHELLE=2` : captures nettes, à montrer à quelqu'un.

Le script impose sa propre `DATABASE_URL`, locale, et coupe Sentry et les notifications. Ne jamais le modifier pour viser une base existante.

### Ce que le parcours contrôle

Page vide, redirection inattendue, exception, erreur HTTP, défilement horizontal, clé de traduction affichée, sens d'écriture, thème appliqué, caméra autorisée, mot de passe faux refusé, directeur sans accès aux finances. Le site est servi avec les en-têtes de `frontend/nginx.conf` : une erreur de CSP ou de Permissions-Policy se voit avant la production.

### Regarder les captures

Le script ne juge pas l'apparence. Ouvrir au moins, dans `captures/` : `ar-rtl-eleves`, `sombre-dashboard`, `mobile-notes`, `mobile-ar-finances`, et chaque page touchée par le changement. Chercher : texte coupé, alignement à gauche en arabe, texte peu lisible en sombre, bouton hors de l'écran.

Pour une page absente du parcours, l'ajouter à `DIRECTION` dans `scripts/parcours.cjs`. Pour un changement de comportement, exercer aussi l'action elle-même avec `--garder`.

### Défauts connus

La liste `CONNUS` de `scripts/parcours.cjs` évite de signaler sans cesse les mêmes. Elle est affichée à la fin. N'y ajouter une ligne qu'après en avoir compris la cause et l'avoir dit à l'utilisateur. Retirer la ligne quand c'est corrigé.

## 2. En production

```bash
bash .claude/skills/verify/scripts/production.sh
```

Uniquement des `GET` avec `curl` : `/health`, pages publiques, en-têtes, et adresse de l'API utilisée par chaque site.

**Interdit en production :**

- se connecter, même avec un compte de test, ou essayer un mauvais mot de passe ;
- ouvrir le site dans un navigateur : il envoie des mesures d'usage (`POST /mesures/pages`) ;
- tout `POST`, `PUT`, `PATCH`, `DELETE`, toute migration, tout script de `backend/prisma` ;
- modifier Coolify ou les variables.

### test-dg.sakai.sn = production

À traiter **comme la production**, jamais comme un site d'essai. Constats de décembre 2026 :

- `frontend/nginx.conf`, commun à tous les builds, n'autorise que `https://api.dg.sakai.sn` (`connect-src`) ;
- Coolify ne contient qu'un environnement, `production`, avec une seule API et une seule base ;
- `CORS_ORIGIN` de cette API accepte `test-dg.sakai.sn` (`docs/EXPLOITATION.md`).

Le 25/12/2026, `test-dg.sakai.sn` ne répondait pas : l'adresse de son API n'a pas pu être lue directement. `production.sh` relit l'adresse à chaque passage. Dans le doute, la règle ne change pas.

## Rendre compte

Donner le résultat de chaque étape, avec les échecs et leur message exact. Dire ce qui n'a pas été vérifié, par exemple un site injoignable depuis l'environnement. Ne pas désactiver un test ni ajouter un défaut connu pour obtenir un résultat vert.
