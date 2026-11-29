# Espace famille — Lot « Notifications » (conception)

Date : 2026-11-29. Ce lot **remplace WhatsApp** par les notifications de l'appli installable (Web Push), sur décision de l'utilisateur : WhatsApp est payant.

## 1. Arbitrages de l'utilisateur (à ne pas re-décider)

- **Plus de WhatsApp** (option B). Toutes les alertes passent en **notifications de l'appli**, qui sont gratuites. WhatsApp est **supprimé complètement** : module, webhook, réglages WhatsApp de l'école, historique, compteur de la console plateforme, guide Meta, réponse STOP.
- **Connexion** : un **code personnel** (valable 30 jours, utilisable une seule fois) est imprimé sur chaque fiche QR. Le QR ouvre la connexion avec le code déjà rempli. Le secrétariat peut toujours donner un code. Le bouton « Recevoir mon code » disparaît.
- **Rythmes inchangés** : récapitulatif des absences le soir ou envoi immédiat, notes chaque semaine, rappel de paiement le 10, paiement reçu, bulletin disponible.
- Les **décisions sur les justifications d'absence** (lot B2) sont aussi notifiées.

## 2. Fonctionnement

**Clés VAPID**

- Variables du serveur : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUJET` (`mailto:` ou `https:`).
- Sans ces clés, le serveur est en **mode journal** : il calcule et trace les notifications, mais ne les envoie pas. C'est le comportement en local, en CI et tant que les clés ne sont pas posées.

**Abonnement**

1. Dans l'espace famille, le parent touche **« Activer les notifications »**.
2. Le navigateur demande l'autorisation, puis l'abonnement (point d'envoi + clés) est enregistré pour son numéro et son école, dans `AbonnementPush`.
3. Chaque appareil a son propre abonnement.
4. Un abonnement refusé par le service d'envoi (réponses 404 ou 410) est supprimé.

Sur iPhone, il faut d'abord ajouter l'appli à l'écran d'accueil : un message d'aide l'indique.

**Envoi**

- `diffuser` (moteur d'alertes du lot B1) garde le même fonctionnement : coupures par catégorie, journal `EnvoiAlerte` contre les doublons, débit limité.
- Seul l'envoi change : une notification `{ titre, corps, url }` part vers chaque appareil abonné du numéro.
- Chaque envoi est tracé dans `NotificationFamille` avec un statut :
  - `envoyee` : au moins un appareil l'a reçue ;
  - `aucun_appareil` : le parent n'a pas activé les notifications ;
  - `echec`.
- Le personnel voit cet historique dans l'onglet « Notifications envoyées », qui remplace « Messages WhatsApp ».
- En arabe, la notification utilise la langue du compte famille.

**Consentement**

L'attestation « les parents ont accepté WhatsApp » n'a plus de raison d'être : c'est le parent qui active lui-même les notifications sur son appareil. L'école n'a plus qu'un interrupteur « Envoyer les alertes ». Les colonnes d'attestation restent en base, inutilisées.

## 3. Données (migration)

- **Ajout** de `AbonnementPush` (RLS) : `etablissement_id`, `telephone`, `compte_famille_id`, `endpoint` (unique), `p256dh`, `auth`, `appareil`, `created_at`, `derniere_utilisation`.
- **Ajout** de `NotificationFamille` (RLS) : `etablissement_id`, `telephone`, `type`, `titre`, `corps`, `statut`, `appareils` (nombre d'appareils atteints), `erreur`, `created_at`.
- **Modification** de `EnvoiAlerte` : la colonne `message_whatsapp_id` devient `notification_id`.
- **Suppression** de `MessageWhatsApp` et `ConfigWhatsApp`. La base est sauvegardée avant la mise en prod.
- **Modification** de `CodeConnexionFamille` : nouvelle origine `fiche`, valable 30 jours. Réimprimer une fiche annule les codes « fiche » encore inutilisés de ce numéro.

## 4. Tests

- L'envoi est injectable : un envoyeur factice remplace le vrai, comme le faisait `cfg.envoyer` pour WhatsApp.
- **Tests unitaires** : construction des notifications (titre, corps, URL), statuts.
- **Tests d'intégration** :
  - abonnement et désabonnement, limités au numéro connecté ;
  - envoi vers tous les appareils d'un numéro ;
  - abonnement supprimé après une réponse 410 ;
  - parent sans appareil (`aucun_appareil`) ;
  - coupures par catégorie ;
  - code de fiche : valable 30 jours, utilisable une seule fois, annulé par une réimpression ;
  - notification de la décision B2 ;
  - RLS sur les nouvelles tables ;
  - routes WhatsApp disparues (404).

## 5. Écarts décidés pendant la réalisation

- **Plusieurs codes valides pour un même numéro** : un code de fiche (30 jours) et un code du secrétariat peuvent coexister. La vérification compare désormais le code saisi à **tous** les codes en cours du numéro (5 au plus). Avant, seul le dernier était comparé, si bien qu'un code du secrétariat rendait la fiche inutilisable. Chaque essai est compté sur tous ces codes : 5 mauvais essais au plus pour le numéro, protection inchangée.
- **Décision sur une justification (B2)** : la notification part **même si l'école a coupé ses alertes programmées**, car c'est la réponse à la demande du parent. Elle respecte en revanche la coupure de la catégorie « absences » par le parent.
- **Ancien « STOP »** : une coupure `tout` déjà enregistrée continue de tout couper jusqu'au prochain choix du parent dans l'espace famille.
- **Mode journal** : en plus de `envoyee`, `aucun_appareil` et `echec`, l'historique garde le statut `journal` (pas de clés sur le serveur, rien n'est envoyé).
- **Code de connexion dans le QR** : la fiche est remise en main propre. Le QR contient donc le code et connecte le parent directement. Le code ne sert qu'une fois et expire au bout de 30 jours ; réimprimer une fiche annule les codes précédents.
- **Essai réel dans Chrome** : Chrome refuse l'API Push en navigation privée. Le parcours complet a été vérifié avec un profil normal : abonnement, envoi réel par le service de Google, notification affichée.
