# Espace famille — Lot B1 « Alertes WhatsApp » (conception)

Date : 2026-11-28. Fait suite au lot A, entièrement en prod (voir `2026-11-28-espace-famille-lot-a-design.md`).

## 1. Objectif et découpage du lot B

Le lot B se découpe en trois sous-projets, chacun avec sa propre conception :

- **B1 — alertes WhatsApp** (ce document) : absences et retards, notes, paiement reçu, rappel de retard de paiement, bulletin disponible.
- **B2 — justification d'absence en ligne** par les parents, validée par l'école.
- **B3 — carnet de correspondance**.

Un petit lot **« Agenda »**, décidé pendant cette conception, s'intercale entre B1 et B2. C'est une vue de l'espace famille avec, pour chaque enfant, l'emploi du temps de la semaine, les devoirs à rendre et les événements du calendrier de l'école (vacances, examens, réunions). Les données existent déjà : la page est en lecture seule et n'envoie aucun WhatsApp.

## 2. Arbitrages de l'utilisateur (à ne pas re-décider)

| Sujet | Décision |
|---|---|
| Absences et retards | **Récapitulatif du soir par défaut**, l'école peut passer en **envoi immédiat** (option C). |
| Notes | **Récapitulatif hebdomadaire**, séparé de celui des absences (option B). |
| Contenu des messages | **Au choix de l'école** : « détaillé » (valeurs, dates) ou « simple avis » (nombre, puis bouton vers l'espace famille). |
| Rappel de retard | **Un rappel par mois**, au jour fixé par l'école (10 par défaut), sans relance. |
| Destinataires | **Tous les numéros des fiches élèves**. L'école **atteste** avoir recueilli l'accord des parents. Chaque parent peut couper ses alertes (espace famille ou réponse « STOP »). |
| Plusieurs parents | **Chaque numéro reçoit son propre message.** |
| Architecture | **Calcul au moment de l'envoi** à partir des données réelles, horloge interne et journal des envois (approche 1). Pas de file d'événements, pas de planificateur externe. |
| Bulletin disponible | Bouton **« Prévenir les familles »** sur l'écran des bulletins (classe + période). La visibilité des bulletins ne change pas : ils restent visibles dès leur génération, comme aujourd'hui. |

## 3. Données (Prisma, toutes isolées par RLS `isolation_etablissement`)

### 3.1 `ConfigAlertes` (une ligne par école)

- `etablissement_id` (unique) et `actif` (interrupteur général, `false` par défaut).
- `accord_atteste_le` et `accord_atteste_par` : **`actif` ne peut pas passer à `true` sans eux.**
- Absences : `absences_mode` (`off` \| `soir` \| `immediat`, défaut `soir`) et `absences_heure` (`"17:00"`).
- Notes : `notes_actif` (défaut `true`), `notes_jour` (0 = dimanche … 6 = samedi, défaut 5), `notes_heure` (`"18:00"`).
- Paiements : `paiement_recu_actif` (défaut `true`), `rappel_actif` (défaut `true`), `rappel_jour` (1–28, défaut 10), `rappel_heure` (`"09:00"`).
- Bulletins : `bulletin_actif` (défaut `true`).
- `contenu` : `detail` \| `avis`, défaut `detail`.
- `updated_at` et `updated_by`.

Toutes les heures sont en **UTC**, qui est l'heure de Dakar, sans heure d'été.

### 3.2 `PreferenceAlerte` (coupures décidées par un parent)

- Champs : `etablissement_id`, `telephone` (E.164), `type` (`absences` \| `notes` \| `paiements` \| `bulletins` \| `tout`), `source` (`famille` \| `stop`), `created_at`.
- Unicité : (`etablissement_id`, `telephone`, `type`).
- **Une ligne présente signifie que l'alerte est coupée.** `tout` coupe tous les types.

### 3.3 `EnvoiAlerte` (journal, garantie d'unicité)

- Champs : `etablissement_id`, `telephone`, `type`, `cle`, `message_whatsapp_id?`, `created_at`.
- Unicité : (`etablissement_id`, `telephone`, `type`, `cle`).
- Clés :

| Alerte | Clé |
|---|---|
| Absences | `AAAA-MM-JJ` (récapitulatif comme immédiat : un seul message par jour et par numéro) |
| Notes | `AAAA-Wss` (semaine ISO) |
| Rappel | `AAAA-MM` |
| Paiement reçu | `paiement:<id>` |
| Bulletin | `bulletin:<classe_id>:<filiere>:<periode>` |

- On **insère d'abord** la ligne du journal (si l'insertion viole l'unicité, rien ne part), **puis** on envoie. Si le serveur s'arrête entre les deux, le message peut ne pas partir : c'est accepté, car un message perdu vaut mieux qu'un doublon.

### 3.4 Historique et bouton des bulletins

- `MessageWhatsApp` reçoit `type_alerte String?` pour le filtre de l'historique. Les codes de connexion ont la valeur `null`.
- Le dernier envoi « bulletin disponible » d'une classe et d'une période se lit dans `EnvoiAlerte`. Aucune colonne n'est ajoutée sur `Bulletin`.

## 4. Modèles WhatsApp (Meta, catégorie « Utilitaire », `fr` + `ar`)

Chaque modèle a un bouton URL « Ouvrir l'espace famille » vers `https://<front>/famille`. La variable `{{1}}` porte le nom de l'école.

| Modèle | Variables | Exemple « détaillé » de la partie variable |
|---|---|---|
| `alerte_absences` | {{1}} école, {{2}} date, {{3}} détail | `Awa absente (journée) ; Moussa en retard (8h20) ; Fatou absente (justifiée)` |
| `alerte_notes` | {{1}} école, {{2}} détail | `Moussa : Maths 14/20 ; Français 11/20 — Awa : Arabe 16/20` |
| `paiement_recu` | {{1}} école, {{2}} détail | `7 500 FCFA, mensualité novembre 2026, reçu n° 0123, pour Awa` |
| `rappel_paiement` | {{1}} école, {{2}} détail | `Awa : 2 mois impayés (octobre, novembre), 15 000 FCFA` |
| `bulletin_disponible` | {{1}} école, {{2}} détail | `bulletin du 1er trimestre d'Awa` |

- **Simple avis** : la partie variable donne seulement des comptes, par exemple `2 nouvelles notes pour Moussa`, `Awa : 1 absence`. `paiement_recu` et `bulletin_disponible` sont identiques dans les deux modes.
- **Contraintes Meta** : une variable ne contient ni saut de ligne, ni tabulation, ni plus de 4 espaces consécutives. Le texte est donc normalisé, et coupé à 900 caractères avec ` … et N autres`.
- **Langue** : celle du `CompteFamille` du numéro s'il existe, sinon `fr`. Les noms (élèves, matières) restent en français, comme dans le portail.
- **Montants** : formatés avec la devise de l'école (`Etablissement.devise`).
- Les modèles sont déclarés dans `modules/whatsapp/modeles.ts` (noms et langues). Le guide `docs/WHATSAPP-META.md` est complété avec leur texte exact à faire approuver.

## 5. Horloge (`modules/alertes/horloge.ts`)

- Un `setInterval` d'une minute est lancé au démarrage de l'API, **sauf en test**. Il est arrêté à la fermeture.
- Chaque tour prend un **verrou consultatif PostgreSQL** (`pg_try_advisory_lock`) pour qu'il n'y ait qu'un tour à la fois, y compris pendant le chevauchement de deux conteneurs lors d'un déploiement.
- Pour chaque `ConfigAlertes` active d'une école active, la fonction pure `echeancesDues(config, maintenant)` renvoie les envois dus :
  - le récapitulatif d'absences si `absences_mode = soir` et que l'heure du jour est passée ;
  - les notes si l'on est le jour réglé et que l'heure est passée ;
  - le rappel si l'on est le jour du mois réglé et que l'heure est passée.
- **Fenêtre de rattrapage : 3 h.** Une échéance manquée de plus de 3 h, par exemple quand le serveur était arrêté, est abandonnée. Elle n'est pas rattrapée le lendemain.
- Le journal (`EnvoiAlerte`) empêche tout double envoi : relancer l'horloge ne renvoie rien.
- Chaque tour s'exécute **hors isolation**. Les requêtes filtrent explicitement par `etablissement_id`, comme les scripts.

## 6. Calcul des messages (`modules/alertes/`)

Une fonction par type renvoie, pour une école, des `{ telephone, enfants, texte_detail, texte_avis, cle }`. Elle est suivie d'une étape commune :

1. filtrage des préférences ;
2. journal ;
3. envoi par `envoyerModele` du module WhatsApp, qui garde le choix de l'expéditeur, le mode journal et l'historique.

**Destinataires**
- Tous les `Parent.telephone_norm` non nuls des élèves concernés, dédoublonnés par numéro.
- Un numéro qui a plusieurs enfants concernés reçoit **un seul** message, qui les regroupe.
- L'élève doit être actif, avec une inscription active pour l'année active de l'école.

**Absences, récapitulatif du soir**
- Les `AbsenceEleve` du jour (date UTC) au statut `absent` ou `retard`.
- Le retard affiche `heure_arrivee` si elle est renseignée. Une absence justifiée porte la mention `(justifiée)`.
- Si rien n'est à signaler, aucun message ne part.

**Absences, mode immédiat**
- Appelé **après** l'enregistrement d'une feuille d'appel (`bulkUpsertAbsences`, `upsertAbsence`), en arrière-plan, sans jamais attendre l'envoi ni le faire échouer.
- Même calcul que le récapitulatif, limité aux élèves de la feuille.
- La clé du jour empêche un deuxième message. Une correction faite ensuite n'envoie rien.
- En mode immédiat, le récapitulatif du soir n'existe pas.

**Notes de la semaine**
- `NoteEvaluation` et `Note` créées ou modifiées entre le dernier récapitulatif de l'école et maintenant, sur **7 jours au plus**.
- Le dernier récapitulatif est le plus récent `EnvoiAlerte` de type `notes` de l'école. Sans envoi précédent, on prend les 7 derniers jours.
- Chaque valeur est affichée sur le barème de la note : `valeur/note_max` de l'évaluation, ou barème de période de la classe, en réutilisant `getBaremesClasse`.

**Rappel de retard**
- On réutilise `getReliquats(etablissement_id, annee_active)` (mensualités dues depuis septembre).
- On envoie, pour chaque élève concerné du numéro, le nombre de mois, les noms des mois et le montant.

**Paiement reçu**
- Appelé après `creerPaiementEleve` et `bulkCreerPaiementEleve`, en arrière-plan.
- La modification ou la suppression d'un paiement n'envoie rien.

**Bulletin disponible**
- Route `POST /api/v1/alertes/bulletins` `{ classe_id, filiere, periode }`.
- Elle vise les élèves de la classe qui ont un bulletin de cette période (et de cette filière) généré pour l'année active.
- Réponse : `{ envoyes, deja_envoyes, sans_numero }`.

**Débit** : 10 envois par seconde au plus pour une même école (pause entre les envois).

## 7. STOP

Le webhook WhatsApp traite aussi les **messages entrants** (`entry.changes.value.messages`). Si le texte, en majuscules et sans espaces, vaut `STOP`, `ARRET`, `ARRÊT` ou `توقف` :

- une `PreferenceAlerte` (`tout`, `source = stop`) est créée pour ce numéro ;
- si le message est arrivé sur le **numéro d'une école** (`metadata.phone_number_id` = une `ConfigWhatsApp`), seule cette école est concernée ;
- si c'est le numéro de la plateforme, ce sont toutes les écoles où ce numéro figure sur une fiche parent et qui n'ont pas de numéro propre actif.

Aucune réponse automatique n'est envoyée, pour éviter un message payant en dehors des modèles.

## 8. Écrans

**Espace famille**
- Panneau **« Alertes WhatsApp »** à côté de « Appareils connectés », avec 4 cases : absences, notes, paiements, bulletins.
  - Une case est grisée avec « désactivé par l'école » quand l'école a coupé le type.
  - Le STOP apparaît comme « Vous avez répondu STOP », et cocher une case l'annule.
- Routes : `GET /famille/alertes` et `PUT /famille/alertes { absences, notes, paiements, bulletins }`.
- **Reçu PDF** : `GET /famille/enfants/:id/paiements/:pid/recu`, qui réutilise `genererPdfRecu`. Il renvoie 404 si le paiement n'appartient pas à l'enfant ou si l'enfant n'est pas rattaché au numéro.

**Personnel, Accès des familles → onglet « Alertes »** (administrateur et gestionnaire, groupe `FINANCES_GESTION`)
- Tous les réglages du §3.1.
- La case d'attestation, obligatoire avant d'activer, avec son libellé exact : « J'atteste que les parents ont accepté de recevoir des messages de l'école sur WhatsApp ».
- Le rappel du mode serveur (journal ou Meta).
- **« Envoyer maintenant »** pour chaque récapitulatif (absences du jour, notes, rappel), qui respecte le journal.
- Les modifications sont journalisées : action d'audit `FAMILLE_REGLAGES`, nouveaux codes `alertes`, `alertes_attestation`.

**Historique des messages** : la colonne « Message » affiche le type d'alerte, avec un filtre par type.

**Bulletins** : bouton **« Prévenir les familles »** pour la classe, la filière et la période affichées.
- Il apparaît si les alertes sont actives et que `bulletin_actif` est vrai.
- Il affiche « Familles prévenues le … » une fois l'envoi fait.
- Il est réservé aux rôles qui génèrent les bulletins.

Tous les textes existent en **fr, ar et en**. La terminologie arabe suit la note interne : الفترة pour la période, التقدير pour l'appréciation.

## 9. Erreurs et sécurité

- Un échec Meta est visible dans l'historique (`statut = echec`, erreur) et part dans Sentry **sans numéro complet**. Il n'y a pas d'autre nouvel essai que l'unique tentative de `envoyerViaMeta` pour une panne passagère.
- Un envoi ne bloque ni ne fait échouer l'enregistrement d'une absence ou d'un paiement : l'appel est lancé après la réponse et son erreur est capturée.
- Mode `journal` : tout est calculé et tracé, rien n'est envoyé. C'est le mode utilisé pour tester avant de brancher Meta.
- Un parent ne règle que les alertes de **son** numéro dans **son** école. Le reçu PDF suit le même contrôle d'appartenance que les bulletins.
- Aucune alerte ne part tant que `ConfigAlertes.actif` est faux ou que l'attestation manque.

## 10. Tests

Comme partout dans le projet, les tests importent le code de production et sont validés en injectant des régressions.

**Tests unitaires**
- Composition des textes, détaillés et simples avis, avec la normalisation (pas de saut de ligne) et la coupe `… et N autres`.
- `echeancesDues` : avant l'heure, à l'heure, rattrapage dans les 3 h, abandon au-delà, bon jour de la semaine et du mois.
- Clés du journal (semaine ISO au changement d'année).
- Filtrage des préférences (type, `tout`).
- Reconnaissance du STOP (variantes, arabe).

**Tests d'intégration (Postgres)**
- Une absence corrigée en « présent » avant le récapitulatif n'est pas envoyée.
- Deux tours d'horloge donnent un seul message par numéro.
- Un parent qui a coupé un type ne reçoit rien de ce type.
- Une école ne reçoit ni n'envoie jamais les données d'une autre.
- Le rappel reprend exactement les reliquats.
- Un paiement donne un seul message, et un paiement en lot donne un message par paiement.
- Un STOP reçu par le webhook (signature valide) coupe les alertes du numéro.
- Activer les alertes sans attestation est refusé.
- Les routes famille : préférences de son seul numéro, reçu d'un enfant d'un autre numéro refusé (404).
- RLS : les 3 nouvelles tables apparaissent dans `rls.itest.ts`.

## 11. Livraison

| PR | Contenu |
|---|---|
| **B1a** | Tables, réglages et onglet « Alertes », horloge et verrou, journal, préférences et panneau famille, STOP, **absences** (soir et immédiat), **paiement reçu**, **rappel de retard** |
| **B1b** | **Notes de la semaine**, **bulletin disponible** (bouton), **reçu PDF** dans l'espace famille, filtre par type dans l'historique, guide Meta complété avec les 5 modèles |

Chaque PR est déployée et vérifiée en prod avant la suivante. Une sauvegarde manuelle de la base est faite avant toute migration.

## 12. Hors périmètre

- La justification d'absence par le parent (B2).
- Le carnet de correspondance (B3).
- L'Agenda (lot dédié).
- Les annonces et sondages (C).
- Les SMS.
- Le paiement en ligne.
- Les relances multiples de paiement.

## 13. Écarts décidés pendant la réalisation

- **Horloge sans verrou PostgreSQL (B1a)** : un verrou consultatif de *session* ne convient pas à un pool de connexions Prisma : la prise et la libération peuvent passer par deux connexions différentes. L'unicité repose donc sur le **journal `EnvoiAlerte`**, inséré avant chaque envoi : deux tours simultanés, même dans deux conteneurs, n'envoient jamais deux fois. Un drapeau en mémoire évite seulement que deux tours se chevauchent dans un même processus.
- **Notes et bulletins (B1a)** : tant que B1b n'est pas livré, ces deux catégories apparaissent côté parent comme « non envoyé par l'école ». Côté école, l'onglet Alertes ne montre que les absences et les paiements.
- **« Envoyer maintenant »** répond **202** et l'envoi continue en arrière-plan. Le suivi se fait dans « Messages WhatsApp ». Un rappel pour plusieurs centaines de familles dépasserait le délai d'une requête.
- **Modèles Meta** : chaque texte se termine par une phrase fixe, car Meta refuse une variable en fin de message. Un pied de page rappelle « Répondez STOP… ». Le texte exact est dans `docs/WHATSAPP-META.md`, §5 bis.
- **Rappel en arabe** : la formule « عدد الأشهر غير المدفوعة N » évite les accords du duel et du pluriel.
- **Bouton « Prévenir les familles » (B1b)** : réservé au groupe GESTION (admin, directeur, conseiller pédagogique, gestionnaire), **pas aux professeurs**, qui peuvent pourtant générer des bulletins. Prévenir toutes les familles d'une classe est une communication de l'école. Le bouton n'apparaît que pour l'**année active**, quand l'alerte est activée et qu'au moins un bulletin est généré. Une fois l'envoi fait, il est remplacé par « Familles prévenues le … ».
- **Nom des matières en arabe (B1b)** : dans un message en arabe, la matière s'affiche avec son `nom_ar` s'il existe, sinon en français. Les prénoms restent en français.
- **Ordre des enfants** dans un message : par prénom. L'ordre est stable et ne dépend plus de la base.
- **Reçu PDF (B1b)** : il est **téléchargé** directement, sans nouvel onglet : un onglet ouvert après un appel réseau est bloqué par les navigateurs. Le bouton n'existe que dans l'espace famille, pas pour les anciens liens par enfant.
- **Historique** : un filtre ajoute « Codes de connexion », qui regroupe les messages sans type d'alerte (codes et messages de test).

