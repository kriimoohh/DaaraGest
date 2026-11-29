# Espace famille — Lot « Agenda » (conception)

Date : 2026-11-29. Lot décidé pendant la conception de B1 (voir `2026-11-28-espace-famille-lot-b1-alertes-design.md` §1). Il est placé entre B1 et B2.

## Objectif

Dans l'espace famille, un onglet **Agenda** montre pour chaque enfant la **semaine** (du lundi au dimanche). Jour par jour, on y trouve :

- les **cours** de l'emploi du temps des classes de l'enfant : horaires, matière, professeur, salle ;
- les **devoirs** à rendre ce jour-là, tirés du cahier de texte ;
- les **événements** du calendrier de l'école qui sont visibles par les familles.

La page est en lecture seule, sans WhatsApp. Elle s'appuie sur des données qui existent déjà.

## Décisions

- **Visibilité des événements** : une nouvelle colonne `EvenementCalendrier.visible_familles` (booléen, vrai par défaut). Une **réunion** peut être interne au personnel. Elle est donc **masquée par défaut**, y compris les réunions déjà en base (la migration les passe à `false`). L'école rend visible une réunion de parents en cochant **« Visible par les familles »** dans le formulaire du calendrier. Changer le type remet la case à sa valeur par défaut. La liste du calendrier signale « Interne » sur les événements masqués.
- **Jour de vacances ou de fermeture** (événement visible de type `vacances` ou `fermeture`) : aucun cours affiché, avec la mention « Pas de cours ce jour-là ».
- **Jours de cours** : `ConfigNotes.jours_cours`, du lundi au vendredi par défaut. Les autres jours n'affichent pas de cours.
- **Jours vides** : masqués, sauf aujourd'hui, qui est mis en évidence.
- **Navigation** : semaine précédente ou suivante, et « Revenir à cette semaine ». La semaine se calcule en UTC, qui correspond à l'heure de Dakar.
- **Arabe** : le nom de la matière s'affiche en arabe (`nom_ar`) quand il existe. La page passe en lecture de droite à gauche.
- L'onglet Agenda est le **premier onglet** de l'espace famille. Il n'existe pas pour les anciens liens par enfant.

## API

`GET /api/v1/famille/enfants/:eleve_id/agenda?semaine=AAAA-MM-JJ`

- Le paramètre `semaine` accepte n'importe quel jour de la semaine voulue. Sans lui, c'est la semaine en cours.
- Réponse : `{ debut, fin, precedente, suivante, jours: [{ date, jour, cours_annules, cours[], devoirs[], evenements[] }] }`.
- L'enfant doit être rattaché au numéro connecté (sinon 404), comme pour les autres routes famille.
- Les cours et les devoirs sont ceux des classes de l'inscription active de l'enfant. Les événements sont ceux de **son** école.

## Tests

`famille/agenda.itest.ts` couvre :

- le lundi de référence, y compris un dimanche ;
- les cours des deux classes d'un élève inscrit en deux filières ;
- les devoirs de la semaine ;
- le mercredi de congé sans cours ;
- la réunion interne masquée, la réunion de parents visible ;
- l'exclusion d'une autre école et d'une autre classe ;
- la route : enfant d'un autre numéro → 404, sans session → 401.

Sur 8 régressions injectées, 7 sont détectées. La huitième retire la borne de fin de semaine de la requête des devoirs. Elle est sans effet, car chaque devoir n'est placé qu'à sa propre date.
