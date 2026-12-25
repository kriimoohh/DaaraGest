# Product

## Register

product

## Users

Personnel administratif et enseignant d'établissements scolaires au Sénégal — **franco-arabes, bilingues ou classiques** : la notion de « filière » (FR/AR/EN, seule ou combinée) est configurable par établissement, pas imposée par le produit (direction et conseillers pédagogiques, gestionnaires, agents de scolarité, professeurs, surveillants), plus deux surfaces publiques : les parents d'élèves (portail sans compte via lien UUID, souvent sur mobile) et les visiteurs de la landing page. Les utilisateurs travaillent en français, en arabe (RTL) ou en anglais, souvent sur du matériel modeste et une connexion partagée (une seule IP publique pour toute l'école).

## Product Purpose

DaaraGest gère la vie complète d'un établissement : élèves, personnel, classes multi-filières (FR/AR/EN et combinaisons), notes, bulletins, cahier de texte, finances, pointage QR, emploi du temps, messagerie, bibliothèque, documents officiels et rapports. Le succès, c'est qu'un gestionnaire saisisse et retrouve l'information vite, sans formation, et que les documents produits (bulletins, reçus, cartes) soient dignes d'un établissement sérieux.

Depuis octobre 2026, plusieurs écoles peuvent partager **un même déploiement** : chacune se connecte avec son **code école**, ses données sont isolées par l'application et par la base (RLS), et une **console de plateforme** permet de créer, suivre et suspendre les écoles. Pour l'utilisateur d'une école, rien ne change hormis ce code. La suite de la trajectoire **SaaS** — démarrage guidé d'une nouvelle école, paiement en ligne des parents, facturation, sous-domaine par école — est décrite dans [`docs/SAAS-INFRA-PLAN.md`](docs/SAAS-INFRA-PLAN.md). Un troisième public s'ajoute aux deux surfaces publiques : l'**exploitant de la plateforme** (super-admin), qui n'a accès qu'à la console.

## Brand Personality

Sérieux, chaleureux, artisanal. L'identité « papier chaud + terracotta » évoque le registre scolaire tenu avec soin — ni SaaS froid, ni gadget. Bricolage Grotesque (display) pour les titres et chiffres-clés, Instrument Sans pour l'UI, Noto Naskh Arabic pour l'arabe.

## Anti-references

- Le look « admin Bootstrap » : tableaux à en-tête bleu marine, badges jaune/vert délavés, gris neutres froids (#6b7280, #e5e7eb).
- Le SaaS générique gris-bleu (palette Tailwind gray + blue-600 par défaut).
- Toute couleur codée en dur qui casse le thème sombre ou le RTL.

## Design Principles

1. **Un seul vocabulaire visuel** : mêmes boutons, badges, tableaux, modales et formulaires sur chaque écran ; tout écart est un bug.
2. **Tokens d'abord** : aucune couleur hors variables CSS (`--paper/--ink/--terra/…`) ; le thème sombre et le RTL doivent fonctionner partout, y compris sur les pages publiques.
3. **La densité au service de la tâche** : tableaux denses, filtres en ligne, saisie en masse — l'outil s'efface derrière le travail du gestionnaire.
4. **Trilingue par construction** : chaque libellé passe par i18next (fr référence, ar RTL, en) ; propriétés logiques CSS (`inset-inline-*`, `margin-inline-*`) obligatoires.
5. **Les documents imprimés sont une vitrine** : bulletins, listes et reçus PDF portent l'identité de l'établissement (templates dédiés, hors tokens applicatifs).

## Accessibility & Inclusion

Contraste AA sur papier chaud (`--ink-3` = 4.5:1 sur `--paper`, documenté dans index.css), focus visible sur les contrôles, `prefers-reduced-motion` respecté globalement, cibles tactiles ≥ 44px sur les actions principales, support complet RTL pour l'arabe.
