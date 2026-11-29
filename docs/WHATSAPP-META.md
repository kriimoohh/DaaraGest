# Brancher WhatsApp (API officielle Meta) sur DaaraGest

Ce guide explique comment faire partir les codes de connexion de l'espace famille (et plus tard les
alertes) par WhatsApp. Tant que ce n'est pas fait, le serveur reste en **mode journal** : aucun
message n'est envoyé, et les parents se connectent avec un **code donné par le secrétariat**
(Accès des familles → Comptes famille → « Donner un code de connexion »).

Il y a deux cas :

- **A. Numéro DaaraGest (plateforme)** : un seul numéro pour toutes les écoles. C'est le cas par
  défaut. À faire **une fois**, par l'exploitant de la plateforme.
- **B. Numéro propre d'une école** (facultatif) : les messages partent au nom de l'école. Il est
  configuré par l'administrateur de l'école dans DaaraGest.

> Les écrans de Meta changent souvent de nom ou de place. Si un libellé ne correspond pas, cherchez
> l'équivalent dans **WhatsApp Manager** ou dans le tableau de bord de l'application sur
> developers.facebook.com.

---

## A. Numéro DaaraGest (plateforme)

### 1. Préparer les comptes Meta

1. Créez un **portefeuille Meta Business** sur <https://business.facebook.com> (ou utilisez celui
   que vous avez déjà).
2. Sur <https://developers.facebook.com>, allez dans **Mes applications → Créer une application**.
   Choisissez le type **Entreprise**, puis rattachez l'application au portefeuille.
3. Dans l'application, ajoutez le produit **WhatsApp**. Meta crée alors un compte WhatsApp Business
   (WABA) avec un numéro de test.
4. Demandez la **vérification d'entreprise** si Meta la propose : sans elle, le nombre de
   destinataires par jour est plafonné.
5. Ajoutez un **moyen de paiement** dans WhatsApp Manager. Les messages d'authentification sont
   facturés par Meta à l'unité. Les tarifs par pays sont sur la page « Pricing » de WhatsApp Business.

### 2. Ajouter le vrai numéro

1. Dans **WhatsApp → Configuration de l'API** (API Setup), cliquez sur **Ajouter un numéro de
   téléphone**.
2. Le numéro **ne doit pas être utilisé sur WhatsApp** (ni WhatsApp normal, ni WhatsApp Business sur
   un téléphone). Si c'est le cas, supprimez d'abord ce compte WhatsApp sur le téléphone.
3. Validez le numéro par SMS ou par appel, puis indiquez le **nom affiché** (« DaaraGest »). Meta doit
   l'approuver.
4. Notez l'**identifiant du numéro** (*Phone number ID*). Il est affiché sur la page Configuration de
   l'API. Ce n'est **pas** le numéro de téléphone.

### 3. Créer un jeton permanent

Le jeton temporaire affiché dans Configuration de l'API expire au bout de 24 h. Il ne faut donc pas
l'utiliser.

1. Dans les **Paramètres d'entreprise** (business.facebook.com/settings), allez dans **Utilisateurs →
   Utilisateurs système**. Créez un utilisateur système avec le rôle **Admin**.
2. Avec **Attribuer des éléments**, donnez-lui le contrôle total de l'**application** et du **compte
   WhatsApp Business**.
3. Cliquez sur **Générer un jeton** :
   - application : la vôtre ;
   - expiration : **Jamais** ;
   - autorisations : `whatsapp_business_messaging` et `whatsapp_business_management`.
4. Copiez le jeton. Il ne sera plus affiché.

### 4. Récupérer la clé secrète de l'application

Dans l'application, ouvrez **Paramètres → Général** (Basic), puis copiez la **Clé secrète** (*App
secret*). Elle sert à vérifier que les accusés de réception viennent bien de Meta.

### 5. Créer le modèle de message `code_connexion`

WhatsApp n'accepte un premier message envoyé par l'école que s'il suit un **modèle approuvé**.

1. Allez dans **WhatsApp Manager → Modèles de message → Créer un modèle**.
2. Choisissez la catégorie **Authentification** et le nom **`code_connexion`** (exactement ce nom).
3. Comme langues, ajoutez **Français (`fr`)** puis **Arabe (`ar`)**.
4. Pour la livraison du code, choisissez **Copier le code**. Si on vous le propose, activez le rappel
   de sécurité et l'expiration à **10 minutes** : le code DaaraGest expire après 10 minutes.
5. Envoyez le modèle pour approbation. Elle prend en général quelques minutes, parfois quelques
   heures.

DaaraGest envoie le code dans le corps du message **et** dans le bouton « Copier le code ».

### 5 bis. Créer les modèles des alertes aux familles

Ces modèles servent aux alertes envoyées aux parents : absences, notes de la semaine, bulletin disponible, paiement reçu, rappel de retard. Créez-les dans **Modèles de message → Créer un modèle** avec :

- la catégorie **Utilitaire** (*Utility*) ;
- les langues **Français (`fr`)** et **Arabe (`ar`)** ;
- un **bouton URL** « Ouvrir l'espace famille » (en arabe : « فتح فضاء الأسرة ») vers l'adresse fixe `https://dg.sakai.sn/famille` ;
- le **pied de page** « Répondez STOP pour ne plus recevoir ces messages. » (en arabe : « أرسلوا STOP لإيقاف هذه الرسائل. »).

Recopiez le texte **exactement**, variables comprises. Meta refuse un message qui commence ou finit par une variable : c'est pour cela que chaque texte se termine par une phrase fixe.

| Nom | Corps (fr) | Corps (ar) |
|---|---|---|
| `alerte_absences` | `{{1}} — vie scolaire du {{2}} : {{3}}. Le détail est dans l'espace famille.` | `{{1}} — الحياة المدرسية ليوم {{2}}: {{3}}. التفاصيل في فضاء الأسرة.` |
| `paiement_recu` | `{{1}} — paiement reçu : {{2}}. Merci, le suivi des paiements est dans l'espace famille.` | `{{1}} — تم استلام الدفع: {{2}}. شكرًا لكم، متابعة المدفوعات في فضاء الأسرة.` |
| `rappel_paiement` | `{{1}} — rappel : {{2}}. Merci de régulariser auprès du secrétariat. Ignorez ce message si le paiement vient d'être fait.` | `{{1}} — تذكير: {{2}}. يرجى التسوية لدى كتابة المدرسة. تجاهلوا هذه الرسالة إن تم الدفع مؤخرًا.` |
| `alerte_notes` | `{{1}} — notes de la semaine : {{2}}. Le détail est dans l'espace famille.` | `{{1}} — نقاط الأسبوع: {{2}}. التفاصيل في فضاء الأسرة.` |
| `bulletin_disponible` | `{{1}} — {{2}}. Vous pouvez le consulter et le télécharger dans l'espace famille.` | `{{1}} — {{2}}. يمكنكم الاطلاع عليه وتنزيله في فضاء الأسرة.` |

Meta demande un exemple pour chaque variable lors de la création :

- `{{1}}` : `École Cheikh Abdoul Ahad`
- `{{2}}` pour `alerte_absences` : `28/11`
- `{{3}}` pour `alerte_absences` : `Awa absente ; Moussa en retard (08h20)`
- `{{2}}` pour `paiement_recu` : `7 500 FCFA, mensualité novembre 2026, reçu n° 0123, pour Awa`
- `{{2}}` pour `rappel_paiement` : `Awa : 2 mois impayés (octobre, novembre), 15 000 FCFA`
- `{{2}}` pour `alerte_notes` : `Moussa : Maths 14,5/20, Français 11/20 — Awa : Lecture 8/10`
- `{{2}}` pour `bulletin_disponible` : `le bulletin du 1er Trimestre est disponible pour Awa et Moussa`

Les alertes elles-mêmes se règlent dans DaaraGest, dans **Accès des familles → Alertes**. Rien ne part tant que l'école n'a pas coché l'attestation d'accord des parents.

Quand un parent répond **STOP**, toutes ses alertes de cette école sont coupées. Le webhook doit donc être abonné au champ `messages` (étape 6). Le parent peut les réactiver depuis l'espace famille.

### 6. Brancher le webhook (accusés de réception)

1. Choisissez un **jeton de vérification** : une phrase au hasard, par exemple le résultat de
   `openssl rand -hex 16`.
2. Dans l'application, ouvrez **WhatsApp → Configuration → Webhook → Modifier** :
   - URL de rappel : `https://api.dg.sakai.sn/api/v1/whatsapp/webhook`
   - Jeton de vérification : celui de l'étape 1
3. Abonnez-vous au champ **`messages`**.

Le statut de chaque message (envoyé, remis, lu, échec) s'affiche ensuite dans **Accès des familles →
Messages WhatsApp**.

### 7. Renseigner les variables sur Coolify

Dans l'application **api** sur Coolify, ajoutez les variables d'environnement suivantes, puis
redéployez :

| Variable | Valeur |
|---|---|
| `WHATSAPP_MODE` | `meta` |
| `WHATSAPP_PHONE_NUMBER_ID` | identifiant du numéro (étape 2) |
| `WHATSAPP_TOKEN` | jeton permanent (étape 3) |
| `WHATSAPP_APP_SECRET` | clé secrète de l'application (étape 4) |
| `WHATSAPP_VERIFY_TOKEN` | jeton de vérification (étape 6) |
| `WHATSAPP_CLE_CHIFFREMENT` | `openssl rand -hex 32`, nécessaire pour le cas B |
| `FRONTEND_URL` | `https://dg.sakai.sn` (adresse mise dans les QR codes) |

> **Attention à l'ordre.** Pour que Meta valide l'URL du webhook (étape 6), le serveur doit déjà
> connaître `WHATSAPP_VERIFY_TOKEN`. Vous pouvez donc d'abord renseigner toutes les variables **sauf**
> `WHATSAPP_MODE=meta`, redéployer, valider le webhook, et seulement ensuite passer en mode `meta`.

**Ne changez jamais `WHATSAPP_CLE_CHIFFREMENT` une fois des écoles configurées.** Sinon, leurs jetons
deviennent illisibles et elles devront les saisir à nouveau.

### 8. Vérifier

1. Sur la fiche d'un élève inscrit, mettez **votre** numéro comme numéro d'un parent.
2. Ouvrez <https://dg.sakai.sn/famille/connexion>, choisissez l'école, saisissez ce numéro, puis
   touchez **Recevoir mon code**.
3. Le code doit arriver sur WhatsApp en quelques secondes.
4. Dans **Accès des familles → Messages WhatsApp**, le statut doit passer à « Remis », puis « Lu ».
5. En cas d'échec, l'erreur renvoyée par Meta est affichée dans cette même liste. Elle est aussi
   envoyée à Sentry.

---

## B. Numéro propre d'une école (facultatif)

L'école reprend les étapes **1 à 5** dans **son propre** compte Meta. Elle doit faire approuver un
modèle portant **exactement le même nom** (`code_connexion`, en `fr` et `ar`).

1. **Webhook** : l'école configure la **même URL** que ci-dessus avec le **même jeton de
   vérification**. L'exploitant de DaaraGest doit le lui communiquer.
2. Dans DaaraGest, l'**administrateur** de l'école ouvre **Accès des familles → Réglages → WhatsApp
   de l'école** et saisit :
   - l'identifiant du numéro ;
   - le jeton permanent ;
   - la clé secrète de l'application.

   Le jeton et la clé sont **chiffrés** en base et ne sont **jamais réaffichés**.
3. Avec **Envoyer le test**, l'école envoie le modèle d'exemple `hello_world`, que Meta crée dans
   chaque compte. Le test utilise les identifiants de l'école, même avant activation.
4. Une fois le test reçu **et** le modèle `code_connexion` approuvé, l'administrateur active
   **« Envoyer depuis le numéro de l'école »**.

Pour revenir au numéro DaaraGest : désactivez l'interrupteur, ou cliquez sur **Retirer le numéro de
l'école**.

---

## Suivi et refacturation

La console plateforme affiche, pour chaque école, le nombre de messages **acceptés par Meta** ce
mois-ci, séparés en deux : ceux partis du numéro DaaraGest, et ceux partis du numéro de l'école. Les
échecs et le mode journal ne sont pas comptés.

## Dépannage

| Symptôme | Cause probable |
|---|---|
| `Meta 401 (190)` | Jeton expiré ou révoqué. Générez un jeton permanent d'utilisateur système (étape 3). |
| `Meta 404 (132001)` | Modèle absent, pas encore approuvé, ou pas dans cette langue. Cela concerne `code_connexion` et les modèles d'alertes. |
| `Meta 400 (131030)` | Numéro destinataire non autorisé : le compte est encore en mode test. |
| `WhatsApp non configuré` | `WHATSAPP_MODE=meta`, mais il manque `WHATSAPP_PHONE_NUMBER_ID` ou `WHATSAPP_TOKEN`. |
| Les statuts restent à « Envoyé » | Webhook non branché, ou `WHATSAPP_APP_SECRET` incorrect (la signature est refusée). |
| « Jeton illisible » côté école | `WHATSAPP_CLE_CHIFFREMENT` a changé : l'école doit ressaisir son jeton. |
