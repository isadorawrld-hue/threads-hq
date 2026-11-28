# CLAUDE.md : Threads HQ (CRM de la VA)

Ce fichier est pour toi, Claude, quand tu travailles sur ce dépôt. Lis-le en entier avant de modifier quoi que ce soit.

## Le projet en 5 lignes
- Threads HQ gère une VA qui crée, réchauffe, configure et surveille des comptes Threads.
- Funnel : post épinglé + lien en bio → Telegram → OnlyChat, sur une modèle gérée par Bilot.
- Le site a 2 types d'utilisateurs : la VA (accès limité) et les admins (Awen et Bilot).
- Le site est en ligne sur Netlify : https://threads-hq-sa.netlify.app
- Le dépôt est PUBLIC. Donc : aucun secret dans le code, jamais.

## Où sont les choses
- `public/` : l'interface. HTML, CSS, JS, sans build ni framework.
  - `public/app.js` : toute l'interface (vues, actions, assistants).
  - `public/style.css` : le design (papier chaud, encre, indigo pour l'action, tampon vermillon en signature).
  - `public/seed-textes.json` : les 42 textes de départ, validés et déjà postés.
- `lib/core.mjs` : toute la logique serveur (routes `/api/*`). Stockage, auth, Metricool, rotation IP.
- `netlify/functions/api.mjs` : branche `lib/core.mjs` sur Netlify (stockage = Netlify Blobs).
- `dev/` : tests et serveur local.
- `netlify.toml` : config de déploiement. Pas de build, le site est statique + une fonction.

## Commandes
```bash
npm install
node dev/server.mjs     # serveur local sur http://localhost:8788 (faux Metricool + faux proxy)
node dev/test-api.mjs   # teste toute l'API (lancer sur un serveur neuf)
node dev/test-ui.mjs    # parcours complet dans un navigateur (Playwright)
```
Avant de dire qu'un changement marche : lance les deux tests et vérifie qu'ils passent. Ne dis jamais "c'est fait" sans preuve.

## Déploiement
- Commit sur `main` puis push : Netlify redéploie tout seul, environ 30 secondes.
- Vérifie après le push que le site a bien changé (ouvre l'URL, regarde le résultat).

## Règles de sécurité (non négociables)
- Jamais de token, de mot de passe, de lien de rotation, de proxy ou de numéro dans le code ou dans un commit.
- Ces secrets se collent dans l'onglet Réglages > Connexions du site. Le serveur les garde dans le stockage Netlify. Le navigateur ne les relit jamais.
- Un lien de rotation d'IP est une clé : quiconque l'a peut changer l'IP du proxy. Ne l'affiche jamais en clair.
- Pas de modification des règles d'accès (rôles VA / admin) sans que Awen ou Bilot le demande.

## Règles métier (à respecter dans le code)
- Un compte = un profil GeeLark = une IP. Le CRM refuse de créer un compte si l'IP fraîche a déjà servi.
- Bouton IP du haut : pendant une création (assistant étapes 2 à 5 ou numéro SMS en cours), il ouvre un avertissement au lieu de changer l'IP (point bleu « Création en cours : garde cette IP »). Bug réel du 29-30 oct. : la VA rechangeait l'IP en pleine inscription parce que le point devenait gris, et Threads demandait une vérification.
- Création d'un compte : l'étape 1 demande une IP changée il y a moins de 15 min (navigateur). L'enregistrement final (« Oui, il marche ») accepte l'IP jusqu'à 4 h (`IP_SAVE_MAX_H`), car GeeLark + SMS + inscription prennent souvent plus de 15 min. Bug réel du 28 oct. : Sandra bloquée en fin de création.
- Pas d'attente : création → 10 min de warm-up (même profil, même IP) → setup direct (photo, bio, puis lien / post épinglé / relais selon la stratégie). Le setup s'ouvre tout seul après « Warm-up fini ».
- Un compte qui saute : ses posts programmés sont annulés sur Metricool, et le prochain compte créé prend sa place (même groupe, même lien, `replaces`).
- Un compte n'a jamais deux fois le même texte. Les posts sont planifiés aux créneaux de la cible (fuseau `Asia/Taipei`), avec un décalage aléatoire.
- Les groupes (textes, photos, villes) sont configurables dans Réglages. Un groupe avec photos a `withPhoto = oui`.
- Chaque compte a une **stratégie** de setup, répartie selon les cibles (Contenu > Les 3 stratégies) :
  - `epingle` : pas de lien dans la bio, le lien est dans la réponse au post épinglé (2 parties).
  - `lien` : le lien est dans le champ lien du profil.
  - `relais` : aucun lien ; le compte cite le post épinglé du compte pivot (`settings.hub`) et épingle la citation.
  Un compte remplaçant garde la stratégie du compte sauté. Les bios viennent de `settings.bioBank[strategie]`.

## Bios
- 3 banques (épinglé, lien, relais) dans `settings.bioBank`. Chaque bio ne sert qu'une fois : au « Setup fini », la bio tirée (`bioPick`) et la bio finale sortent de la banque et vont dans `settings.biosUsed`. Une sauvegarde de Contenu ne peut pas les remettre (filtrée côté serveur).
- `public/seed-bios.json` : 250 bios par stratégie écrites le 27/10/2026 (chinois traditionnel, sans nom de plateforme, « lien » finit toujours par 👇, jamais 置頂 ; épinglé et relais renvoient au 置頂).
- Alerte admin dans Aujourd'hui sous 20 bios restantes dans une banque.

## SMSPool (fournisseur de numéros proposé en premier)
- Doc : SDK officiel `@smspool/sdk` (npm). Base `https://api.smspool.net`, POST en formulaire, clé en `Authorization: Bearer` + champ `key`.
- Service 457 = « Instagram / Threads ». Pays SMSPool : France 23, USA 1 (`SPOOL_COUNTRY`).
- Achat `/purchase/sms` (country, service, pricing_option=1 « highest success rate » puis 0 si aucun pool sous le plafond, max_price = Réglage `smsMaxPrice`, 2 $ par défaut ; le 30 oct. le moins cher en France était 1,63 $ alors que /request/price affichait 0,14 $, donc le CRM affiche le plafond, pas ce prix), code `/sms/check` (orderid → champ `sms`), remboursement `/sms/cancel` (orderid), solde `/request/balance`, prix `/request/price`.
- Réglages > Connexions champ 9. Plusieurs sites branchés = la VA voit un bouton par site (SMSPool, SMSOnline, Hero), le premier en gros.
- Réglages > Liens : « Pays des numéros » (cases). Depuis le 30 oct. : France seulement (les numéros US faisaient sauter les comptes).

## SMSOnline (2e fournisseur de numéros)
- Doc : https://premium.smsonline.cloud/static/api.html. Base API : `https://api-x.smsonline.cloud/v3` (trouvée dans le JS du site, la doc ne la donne pas).
- Réglages > Connexions, champs 7 (User ID) et 8 (clé API). Les deux remplis = tous les nouveaux numéros viennent de SMSOnline. Bouton « Revenir sur Hero SMS » pour effacer.
- Achat : lookup `/numbers/lookup/{userId}/{pays}/any` (prix + hash m/n du service `ig`), puis `PUT /numbers/{userId}/order`. Code : `GET /numbers/{userId}/order/{orderId}` (champ receivedSMS). Remboursement : `PATCH .../order/{orderId}/refund`. Codes pays identiques à Hero (78 France, 187 USA, 14 HK, 196 Singapour).
- Chaque numéro garde son fournisseur (`prov`), donc un numéro Hero en cours se finit chez Hero.

## Hero SMS (numéros pour créer les comptes)
- Base : `https://hero-sms.com/api/v1`. Auth : header `Authorization: ApiKey <clé>`. Clé dans Réglages > Connexions, champ 6 (secret, jamais dans le repo).
- Achat Hero : avant chaque achat, `heroBestOperator` lit `/stats/deliverability` (24 h, avec opérateurs) et achète chez l'opérateur au meilleur taux de réussite (part ≥ 2 %) ; plus de stock chez lui = n'importe quel opérateur. Équivalent du « highest success rate » de SMSPool, que Hero n'a pas.
- Hero coupe parfois (« fetch failed », 502/503/504, 429) : `heroSend` retente 3 fois, sur hero-sms.com puis hero-sms.io (adresse de secours, mêmes serveurs de noms Cloudflare, validée par Awen le 29 oct. quand le .com a disparu du DNS) ; il garde celle qui répond. Pour un achat, avant chaque nouvel essai on relit les activations : si Hero a créé le numéro malgré la réponse perdue, on le reprend (jamais 2 numéros achetés). Bug réel du 29 oct. : la VA ne recevait aucun numéro.
- Service Instagram+Threads = `ig`. Pays (27/10/2026) : France 78 en premier (même pays que le proxy), USA 187, Hong Kong 14 (Instagram n'y envoie souvent pas le SMS), Singapour 196, Taïwan 55 retiré (liste publique : `/stubs/handler_api.php?action=getCountries`).
- Prix/stock : `GET /activations/offers/sms?services=ig&countries=14,196,55`. Acheter : `POST /activations {service, country, amount:1, verificationType:"sms"}` → `data[0]` (id, phone sans +, countryPhoneCode, price, expiredAt).
- Code : `GET /activations/{id}/otp/last` (404 tant que rien). Fin : `POST /activations/{id}/finish`. Annuler + rembourser (seulement sans code) : `DELETE /activations/{id}`. Solde : `/stubs/handler_api.php?action=getBalance&api_key=...` → `ACCESS_BALANCE:x`.
- Flux CRM : onglet « Numéro » (ou étape 3 de « Créer un compte ») → gros bouton Hong Kong, Singapour seulement si HK vide (Taïwan retiré), clique, le numéro s'affiche, le code arrive tout seul (vérif toutes les 5 s). Compte créé → activation terminée. Échec ou « Annuler » sans code → remboursé.
- Prix vus le 26/10/2026 (Instagram+Threads) : Hong Kong 0,035 $ (934 dispo), Singapour 0,21 $ (117), Taïwan 0,75 $ (virtuels seulement).

## Metricool (faits vérifiés)
- Base : `https://app.metricool.com/api`. Auth : header `X-Mc-Auth` avec le token, plus `userId` et `blogId` en paramètres.
- L'API n'existe qu'au plan Advanced et supérieur.
- Lister les marques : `GET /v2/settings/brands?userId=...`
- Planifier : `POST /v2/scheduler/posts?blogId=...&userId=...`. Corps : `publicationDate {dateTime, timezone}`, `text`, `providers: [{network: "threads"}]`, `media`, `threadsData`, et d'autres champs optionnels.
- Images : `GET /actions/normalize/image/url?url=...` d'abord, puis passer l'URL retournée dans `media`. L'URL d'origine doit être publique et non expirante.
- Annuler : `DELETE /v2/scheduler/posts/{id}?blogId=...`
- Créer une marque nommée : `POST /v2/settings/brands?userId=...` corps `{brandLabel: "@pseudo"}` → `data.id` = blogId (testé en vrai le 26/10/2026).
- Lien de connexion anonyme (la VA connecte Threads sans compte Metricool) : `POST /v2/settings/brands/connections/anonymous-link?blogId=...&userId=...` → `data.link` (https://f.mtr.cool/XXXX, valable 3 jours). `GET` renvoie 404 s'il n'y en a pas, `DELETE` l'invalide. Testé en vrai : la page affiche « Connect a Threads account ».
- Vérifier la connexion : dans `GET /v2/settings/brands`, la marque a `networksData.threadsData.username`.
- Déconnecter Threads d'une marque : `DELETE /v2/settings/brands/connections/threads?blogId=...`
- Renommer une marque : `GET /admin/update-label-blog?blogId=...&newName=...`
- Supprimer une marque : `DELETE /v2/settings/brands/{id}?blogId=...` corps `{maxRecoveryDays: 1}`.
- Statut réel des posts : `GET /v2/scheduler/posts?blogId=&start=YYYY-MM-DDT00:00:00&end=...&timezone=` → `data[].providers[].status` (PUBLISHED, PUBLISHING, PENDING, AWAITING_CONFIRMATION, ERROR, DRAFT), `publicUrl`, `detailedStatus`. Le CRM relit tout toutes les 20 min (`postsSync`) : publié (avec lien), erreur (avec raison), en retard (heure passée de 2 h sans publication). Onglet Planning = grille 16 jours par compte.
- Planifier : une fonction Netlify coupe vers 10 s, donc `planAccount` rend la main après ~7 s (`partial: true`) et le navigateur relance (`planFull`). Un post publié ou en erreur garde son créneau (pas de doublon).
- Flux CRM : setup fini → `accounts/:id/mcconnect` (crée ou reprend la marque + lien) → la VA ouvre le lien dans le téléphone GeeLark → `accounts/:id/mcverify` (vérifie le pseudo, passe en actif, planifie 3 jours). Un compte sauté libère sa marque (Threads déconnecté), son remplaçant la reprend et la renomme.
- Si tu touches à Metricool, vérifie le contrat dans `https://app.metricool.com/api/swagger.json`.

## Tutos vidéo (bouton « ? » et page SOP)
- `public/help/<clé>.mp4` : vrais tutos filmés par Awen (Loom), montés avec voix FR ElevenLabs (via Higgsfield), mots de passe / numéros / codes floutés. Clés : geelark, numero, compte, warmup, setup, metricool, planning, creation (tout enchaîné).
- Mapping dans `HELP_TUTOS` (app.js). Page SOP : 1 section = 1 tuto court (même ordre que le tuto complet), plus « Tuto complet » en haut (creation.mp4). `today`, `check`, `reconnect`, `remplacement` gardent leurs vieilles mini vidéos `.webm` muettes (pas encore filmées). « Les 3 stratégies » : texte seul.
- Le rafraîchissement auto (60 s) ne tourne pas pendant qu'une vidéo joue ; les guides ouverts restent ouverts (`S.sopOpen`).
- Un lien mis dans Réglages > Vidéos des SOP passe avant le fichier.
- La VA crée le compte directement dans Threads (« Utiliser un numéro de mobile »), pas via Instagram : les textes du CRM le disent.
- Refonte du 4 nov. (comptes achetés, demandée par Awen : « on lui donne les comptes ») : nouveau Loom d'Awen « J'ai déjà un compte » de A à Z. geelark, compte, warmup, setup, metricool et creation (tout enchaîné) refaits dessus ; planning gardé (tourné le 27/10), renuméroté 6/6. numero.mp4 garde l'ancien tuto (création de compte, plus utilisée) et sa section est cachée de la page SOP. Même voix ElevenLabs « Giselle » (preset Higgsfield text2speech_v2, variant elevenlabs, voice_id 9d3128b8-dd25-5158-9bdb-2e69ac8998b9).
- Floutage auto : mot de passe, clé 2FA et proxy du CRM repérés par template matching sur la vidéo source, puis vérifiés à 0 sur les vidéos montées. Dans GeeLark, hôte et utilisateur du proxy restent visibles (le mot de passe y est masqué).

## Pseudos violets (warm-up quotidien, 5 comptes)
- `acc.engage` = pseudo en violet partout (`psTag`) : la VA warm-up ce compte 10 min par jour sur son GeeLark (3-4 likes, 3-4 commentaires en chinois, 2 abonnements max, rien publier). Aucun bouton à cliquer pour elle.
- Pop-up violet 2 s (`warmPop`) : une fois par jour à l'ouverture d'« Aujourd'hui », et au clic sur un pseudo violet. Rappel permanent en bas d'« Aujourd'hui ».
- Admin : Comptes > « Mettre N compte(s) en violet au hasard » (`POST /api/engage/pick`) ou « Mettre en violet / Enlever le violet » sur chaque carte.
- Un compte violet qui saute : son remplaçant reste violet.
- Notes par compte : « Modifier / notes » (champ `notes`), affichées sur la carte.
- Tests : `dev/test-api.mjs`, puis `node dev/test-engage-ui.mjs` sur les mêmes données.

## Banque de pseudos
- `settings.pseudoBank` : ~1480 pseudos style taïwanais/HK « chloe + mot pinyin + chiffres » générés (v2, une ancienne banque v1 est remplacée toute seule) (`buildPseudoBank`, valeur par défaut tant que la banque n'est pas enregistrée). Étape 4 de la création : « Pseudo proposé » + Utiliser / Copier / Un autre.
- Un pseudo pris par un compte sort de la banque (`pseudosUsed`) ; une sauvegarde de Contenu ne peut pas le remettre, ni un pseudo d'un compte existant. Alerte admin sous 20.
- Le lien TinyURL garde lettres, chiffres, - et _ (les points sautent) : `aliasOf` côté écran = `tinyCreate` côté serveur.

## Traduction FR
- Tout texte chinois montré à la VA (post épinglé, réponse, citation relais, bio) a sa traduction FR dessous (`frSlot`).
- Route `POST /api/tr {texts}` : Google Translate (gtx), cache par texte dans le store (`tr/<sha1>`).

## Planification
- `+3 jours` / `+7 jours` (mode `add`) : ajoutent N jours APRÈS le dernier jour déjà prévu (avant : 0 post si déjà plein). `14 jours` et « Remplir 14 jours pour tous » remplissent les trous jusqu'à J+13.
- Le 1er appel fixe `until`, le navigateur le renvoie si la fonction a coupé (partial). Jamais plus de J+30.

## Design : comment parler et montrer
- Papier chaud, encre, une couleur d'action (l'indigo), le tampon vermillon seulement en signature. Couleurs d'état seulement en petits points ou fonds très légers.
- Zéro emoji dans l'interface. Pas de majuscules pour les labels. Pas de flèches dans les boutons.
- Français simple, phrases courtes, verbes à l'action. Un bouton dit ce qu'il fait ("Relier", "Enregistrer", "Setup fini").
- La VA doit comprendre sans formation. Une action par ligne dans les procédures.
- Design professionnel d'agence : sobre, net, pas enfantin.
- Polissage du 2 nov. : police Geist Mono (`--mono`) pour IP, numéros de compte et code. Numéros de tâches neutres (anneau de couleur fin, n° 1 en noir). Points de couleur des chiffres seulement s'ils veulent dire quelque chose (vert, rouge, orange). Pop-up warm-up noire avec un liseré violet, sous la barre du haut. Aucun emoji dans les boutons (drapeaux compris).

## Données importantes
- La VA n'a pas accès aux réglages, aux logs ni aux secrets. Ne les expose jamais à la VA.
- Les logs racontent tout ce que font la VA et l'admin : garde-les lisibles (fonction `logDetails` dans `app.js`).
- Le post épinglé a 2 parties : le post (avec `{pseudo}`) et la réponse avec le lien (`{lien}`). Les placeholders sont remplacés par compte.

## En attente (demandé à Awen)
- La modèle Threads en cours est Chloé (marché Taïwan / HK / Singapour, bios en chinois traditionnel). Son lien n'est pas encore donné.
- Le pseudo du compte pivot (stratégie relais).
- Les liens TinyURL, les bios, les photos de profil et les photos de contenu, à ajouter dans Contenu.
- Les réglages SMS (smspool) et le tuto de la VA.

## Quand tu hésites
- Pose la question avant une décision qui touche aux comptes réels, à Metricool ou aux secrets.
- Pour le reste, fais, teste, puis rends compte en 3 lignes maximum.

## Proxy UK (test du 30 oct.)
- La VA choisit France ou UK à l'étape 1 de chaque compte (`POST ip/profile`, refusé si un numéro est en cours). L'IP doit venir du bon proxy (sinon création refusée) et être dans le bon pays (FR / GB, sinon étape 1 bloquée).
- Proxy UK saisi case par case dans Réglages (hôte, port, utilisateur, mot de passe), ou en ligne entière.
- Admin : `sms/prices?countries=16` donne les prix UK même en mode France.
- Réglages > « Proxy actif » : France ou Royaume-Uni. Proxy UK, port SOCKS5 UK et lien de rotation UK dans la même carte (proxy en réglage `proxyUk`, lien en secret `rotationUrlUk`).
- En UK : la VA voit le proxy UK à l'étape GeeLark, le bouton IP fait tourner le proxy UK (une fois toutes les 5 min max, `IP_PROFILES.uk.minRotateMin`), et seuls les numéros UK sont proposés (Hero 16, SMSPool 2, SMSOnline 16).
- Chaque compte garde `ipProfile` (fr/uk) pour comparer les résultats du test.
- Le proxy France n'est jamais écrasé : l'état envoie le proxy actif dans `settings.proxy` et le proxy France dans `settings.proxyFr`.

## E-mail d'activation (Hero) — ajouté le 30 oct.
- Pourquoi : les numéros virtuels ne reçoivent le code Instagram/Threads qu'environ 1 fois sur 13 en France (stats Hero). Le code par e-mail arrive presque toujours.
- Étape 3 de « Créer un compte » : 2 onglets, « Avec un e-mail (conseillé) » par défaut, « Avec un numéro » en secours.
- API Hero : `GET /emails/domains?site=instagram.com` (domaines, prix, stock), `POST /emails` {site, domain}, `GET /emails/{id}` (champ `value` = code), `DELETE /emails/{id}` (remboursement). Le CRM essaie jusqu'à 8 domaines : grands webmails d'abord (hotmail, outlook, gmail…), puis le moins cher ; la liste Hero annonce parfois du stock fantôme (« No numbers / mailboxes »), alors on passe au suivant.
- Code lu dans `value` (6 chiffres, espace accepté : « 384 120 »). Un e-mail en cours bloque le changement d'IP comme un numéro.
- Un compte peut être créé avec un e-mail sans numéro (`phone` vide, `emailId` noté). Échec = e-mail remboursé tout seul.
- Réglage `emailSite` (défaut instagram.com) si Hero range Threads sous un autre site.

## Téléphone GeeLark grillé après un échec (30 oct.)
- Instagram répond « Try again later » quand il y a trop d'inscriptions depuis le même téléphone / la même IP. Constat du 30 oct. : l'e-mail donne le code en moins d'1 min (3 fois sur 3), mais les inscriptions sautaient ensuite.
- L'assistant gardait le nom du téléphone GeeLark après un échec (la VA réessayait sur le même). Corrigé : après « Noter et recommencer », tout repart à zéro. Le nom du téléphone est obligatoire à l'étape 2, et un nom déjà utilisé ou grillé (`geelark/burned`) est refusé (navigateur et serveur).
- La fenêtre d'échec explique : supprimer le téléphone, en créer un neuf, et en cas de « Try again later », passer sur l'autre proxy (France/UK).

## Méthode de création qui marche (30 oct., 22 h 37)
- Sandra : compte créé en ouvrant l'appli **Instagram** (pas Threads) dans le téléphone GeeLark, inscription normale avec un **e-mail**, proxy **France**. Ensuite Threads se connecte avec ce compte Instagram.
- Avant ça, s'inscrire directement dans Threads donnait « Try again later » (e-mail) ou aucun SMS (numéros).
- Les textes de l'étape 3 (e-mail) et 4 (compte) du CRM suivent cette méthode.
- Instagram peut demander un numéro en plus de l'e-mail : à l'étape 4, encadré « Instagram demande aussi un numéro ? » (achat sur place), ou onglet Numéro à tout moment. Le numéro s'ajoute au compte en cours (e-mail + numéro notés, les deux fermés à la création).

## « J'ai déjà un compte » (comptes achetés, 30 oct.)
- « Créer un compte », étape 1 : bouton « 🔑 J'ai déjà un compte » (`S.wiz.kind = "have"`, action `wizKind`). Parcours en 4 étapes : 1 IP (pays FR/UK), 2 nouveau téléphone GeeLark + proxy, 3 connexion (identifiant, mot de passe, clé 2FA ; code 2FA en direct `data-totp="__wiz"` lu dans le champ par `totpSecret`, boutons Copier `copyField`), 4 « Tu es connectée ? » puis warm-up comme un compte neuf.
- Serveur : `accounts/create` avec `bought: true` n'exige ni numéro ni e-mail, refuse une clé 2FA non vide invalide, stocke `bought`. Échec : motifs propres aux comptes achetés, `accounts/failed` avec `bought`.
- Tests : API « compte acheté », UI captures 18-19 (dev : `/__dev/acc?pseudo=`, `window.totpCodeForTest`).

## Pages restées ouvertes après une mise à jour (1er nov.)
- `status` et `state` renvoient `build` (id du déploiement Netlify, `context.deploy.id`). Le client le compare chaque minute et au retour sur l'onglet : nouvelle version => rechargement auto, sauf création/saisie/modale en cours (alors toast « Ctrl + F5 dès que tu as fini ce compte »). Dev : `/__dev/build?v=`.

## Metricool plein (1er nov.)
- Plan Metricool à 15 marques : « User has reached the maximum number of brands allowed » (403). `mcconnect` reprend d'abord la marque d'un compte du CRM sauté ou délié (jamais une marque que le CRM n'a pas créée), la déconnecte de Threads et la renomme ; sinon message clair 409 « Metricool est plein… Préviens Awen ».
- Dev : `/__dev/mcfull?v=1` simule le plan plein.

## Stock de comptes achetés (30 oct.)
- Réglages (admin) : carte « 📦 Comptes achetés » : fichiers .txt (plusieurs) ou liste collée, `stock/import` (parseBoughtList : « identifiant mdp CLÉ 2FA », pub et en-têtes ignorés, n° de commande gardé, doublons stock + CRM ignorés). Stocké dans `stock/bought` (statuts dispo / pris / utilise / rate).
- VA : stock non vide → « J'ai déjà un compte » par défaut ; en passant à l'étape 3, `stock/take` réserve le premier compte dispo (le même tant qu'il n'est pas fini, retrouvé via `state.stock.mine`) et remplit identifiant, mdp, 2FA. « Rendre au stock » = `stock/release`. Création avec `stockId` → utilisé ; échec → raté (avec le motif).
- Jamais de vrais identifiants dans le dépôt (tests = données factices).

## 2FA des comptes (31 oct.)
- Comptes achetés = 2FA activée. Clé 2FA (TOTP) par compte : champ « Clé 2FA » dans « Modifier / notes » (clé brute avec ou sans espaces, ou lien otpauth://, nettoyée par `cleanTotp`).
- Le code à 6 chiffres est calculé dans le navigateur (RFC 6238, SHA-1, 30 s, vérifié avec le vecteur officiel 287082), mis à jour chaque seconde avec le temps restant.
- Affiché sur la carte du compte (bouton « Code 2FA »), dans l'étape Metricool et le setup (sous Pseudo / Mot de passe), et dans « Modifier ».

## Transfert vers Threads Emmy (31 oct.)
- Réglages (admin) : « Créer un code de transfert » (`transfer/create`) : code `TE-` + 32 caractères, usage unique, 15 min.
- `transfer/pull` (sans session, code obligatoire) renvoie proxy, ports SOCKS5, pays des numéros et les clés (rotation, Hero, SMSOnline, SMSPool) au CRM d'Emmy, de serveur à serveur. Le navigateur ne voit jamais les clés. Code inventé, expiré ou réutilisé = refusé et noté au journal.

## Nom Chloé des comptes achetés (1er nov.)
- Un compte acheté garde le pseudo de connexion du vendeur (ex : luxin1920). Partout, `psTag` affiche le nom Chloé en gros + `@pseudo` en petit (`nameOf` : `displayName`, sinon le nom du téléphone GeeLark pour un compte acheté, préfixe « Threads 1 : » enlevé).
- « Modifier / notes » : champ « Nom affiché ». La recherche de Comptes cherche aussi le nom et le téléphone GeeLark.
- Le 1er nov., 4 comptes au profil Threads disparu (chenting1332, rabbit.50481044, luxin1920, ChloeNui78) passés en Sauté : marques Metricool libérées, 76 posts annulés. On ne les supprime pas : le CRM reprend la marque d'un compte sauté pour le suivant (plan plein).

## Nouveau pseudo des comptes achetés (1er nov., demandé par Awen)
- Warm-up d'un compte acheté : encadré « Nouveau pseudo du compte » (proposé depuis la banque, « Un autre », modifiable). « Warm-up fini » refusé sans pseudo valide (navigateur et serveur, `claimNewPseudo` : format Threads, unique dans le CRM, sort de la banque). Stocké dans `acc.newPseudo`.
- Setup : carte « 1 bis. Change le pseudo » (Threads : Profil, Modifier le profil, Nom d'utilisateur ; sinon Instagram), case « Pseudo changé en @… », bouton « Déjà pris ? Un autre » (`edit` avec `newPseudo`). `{pseudo}` du post épinglé = nouveau pseudo.
- « Setup fini » : `pseudo` = nouveau pseudo, l'ancien va dans `oldPseudo`. Metricool vérifie le nouveau ; si c'est encore l'ancien qui est connecté : message « Le pseudo n'a pas été changé ». L'import du stock ignore aussi les `oldPseudo`.

## « Passer au compte suivant » (comptes du stock, 1er nov.)
- Étape 3 de « J'ai déjà un compte », compte pris du stock : carte « Ce compte ne marche pas ? » + bouton « Passer au compte suivant ». Motifs : mot de passe refusé / 2FA refusée / déjà banni = `scam` (à réclamer au vendeur), « Autre souci » = remis en stock en FIN de file. `POST stock/next {id, reason, scam}` réserve tout de suite le suivant ; on reste à l'étape 3, même téléphone GeeLark, même IP.
- Étape 4 « Non, ça n'a pas marché » avec un de ces 3 motifs = même chose (scam + suivant, téléphone gardé). Vérification / autre = échec classique (téléphone grillé, retour étape 1).
- « Rendre au stock » remet aussi le compte en fin de file (bug : on redonnait toujours le même).
- Réglages > Comptes achetés : compteur scam + liste « à réclamer au vendeur » avec Copier.

## Compta (2 nov., demandé par Bilot)
- Onglet « Compta » (admins seulement, la VA ne le voit pas et l'API lui répond 403). Inspiré des dépenses du cockpit.
- Chaque ligne : dépense ou gain, date, montant en € ou $, catégorie (`COMPTA_CATS`), libellé, payé / reçu par Awen, Bilot ou la caisse commune, à la charge de 50/50 (défaut) ou d'un seul, case « revient tous les mois ». Stockage `compta/<id>`, taux dollar dans `comptaSettings.usdRate` (0,92 par défaut).
- Écran : investi, gagné, résultat, rentabilité, coût moyen par mois (depuis le 1er mois saisi), à prévoir par mois (dernière valeur de chaque charge mensuelle ; paie VA = moyenne si aucune paie n'est mensuelle), paies VA, qui doit combien à qui (50/50), mois par mois avec cumul, répartition par catégorie, liste modifiable.
- Routes : `GET compta`, `POST compta/entry` (avec `id` = modification), `POST compta/delete`, `POST compta/settings`. Tests : `node dev/test-compta.mjs` juste après `dev/test-api.mjs` (même serveur).

## Coffre-fort (2 nov., demandé par Bilot)
- Onglet « Coffre-fort » (admins seulement, VA = 403). Inspiré du coffre du cockpit.
- Entrée : nom, identifiant, mot de passe, clé 2FA, lien, catégorie, note, « privé » (visible par son auteur seul). Stockage `vault/<id>`.
- Mot de passe, clé 2FA et note chiffrés en AES-256-GCM (`vaultEnc` / `vaultDec`). Clé = SHA-256 de la variable Netlify `VAULT_SECRET` (32 caractères min, à créer par Awen dans Netlify) ; sans elle, on prend le secret du site stocké dans Blobs (moins sûr : la clé est à côté des données). Changer `VAULT_SECRET` après coup rend les entrées illisibles.
- Les secrets ne sont jamais dans `state` ni dans `GET vault` : ils sortent un par un via `POST vault/reveal`, et chaque affichage est noté (`coffre_vu`, sans la valeur). Affichage masqué tout seul après 30 s. Code 2FA calculé dans le navigateur.
- En modification, un champ secret laissé vide garde l'ancienne valeur.
- Tests : `node dev/test-vault.mjs` après `dev/test-api.mjs` (même serveur).

## Connexion identifiant + mot de passe (2 nov., demandé par Bilot)
- Avant : un code à 6 chiffres (pavé numérique). Maintenant : identifiant (prénom, sans tenir compte des majuscules) + mot de passe.
- Mots de passe en PBKDF2-SHA256, 150 000 tours, sel par utilisateur (`passHash` / `passCheck`). Règles (`passProblem`) : 8 caractères min, pas que des chiffres, pas le prénom dedans.
- Migration : un ancien compte n'a que `pinHash`. Son ancien code marche une fois comme mot de passe, puis `mustChange` l'oblige à en choisir un (écran « Choisis ton mot de passe »). Un mot de passe donné par l'admin dans Réglages > Accès est aussi provisoire (`mustChange`).
- 5 essais ratés sur un identifiant = bloqué 15 min (`loginfail/<hash>`), même avec le bon mot de passe.
- Chacun change son mot de passe : lien « Mot de passe » en bas de la barre de gauche (et en bas de page sur mobile), route `me/password`.
- Tests : identifiants dans `dev/test-api.mjs` (Awen lune-rouge-4321, Bilot soleil-bleu-5555, VA nuage-vert-1111). Dev : `/__dev/legacyuser?name=&pin=` crée un ancien compte à code.

## Refonte du design (2 nov., choisie par Bilot)
- Direction : le bureau papier de Chloé (marché Taïwan / HK). Papier de riz chaud (`--paper` #f7f4ee, cartes `--card`), texte encre `--ink` #1f1b16, une couleur d'action indigo `--accent` #2d4a86, et un tampon vermillon `--seal` #c23b29 comme signature : logo, favicon et numéro de la tâche à faire maintenant. Nulle part ailleurs.
- Police : Geist partout, une seule (Bilot a refusé les polices à empattement et à chasse fixe le 2 nov.). Chiffres en `tabular-nums`.
- Un seul bouton plein par zone : la tâche n° 1 en indigo, les autres boutons de tâches en clair. Barre de gauche claire, ligne active = carte avec un filet.
- Couleurs d'état inchangées dans leur sens (vert publié, rouge erreur, orange retard, violet warm-up quotidien), tons adoucis pour le papier.

## Menu simplifié (2 nov., choisi par Bilot)
- Le menu passe de 15 à 10 entrées (7 pour la VA). Aucune page supprimée, tous les ids d'onglet (`data-tab`) marchent toujours.
- Regroupements : Créer un compte + Numéro SMS ; « Comptes en cours » = Warm-up, Setup, Metricool ; Comptes = Liste + Stats ; Réglages = Réglages + Alertes et journal (ancien Dashboard) + Contenu.
- Une entrée à plusieurs pages affiche un sous-menu (`.subnav`) en haut de la page. Le badge du menu = somme des badges des pages.
- Dans `render()`, chaque entrée est `[id, libellé, membres]`. Le bouton porte `data-members` ; les tests ouvrent d'abord l'entrée parente si la sous-page n'est pas visible.

## Metricool plein : comptes « hors Metricool » (7 nov., demandé par Awen)
- Le plan Metricool a 15 places (Réglage `mcSlots`, 15 par défaut). Objectif : 50 comptes Threads. Les comptes en trop tournent à la main.
- « Setup fini » sans place libre : le compte passe actif avec `offMc` (pastille « Hors Metricool »), pas de lien Metricool.
- Menu « 4. À la main » (`toManual`) : chaque compte hors Metricool, une fois par jour : 5 min de scroll, likes, 2-3 commentaires en chinois, puis le post du jour (texte jamais réutilisé, photo après 7 jours si le groupe en a). Bouton « Fait » = action `manualdone` (post noté `manual: true`, publié).
- Une place se libère (compte sauté, sorti de Metricool) : le plus ancien compte hors Metricool remonte dans l'onglet Metricool (`promote`), un nouveau compte ne lui passe jamais devant. Une fois vérifié (`mcverify`), il quitte `offMc`.
- Admin : bouton « Sortir de Metricool » (action `offmc`) : annule ses posts futurs, déconnecte Threads de la marque si personne d'autre ne la tient, libère la place.
- Bug corrigé à la racine (4 nov., keke/maomi) : un remplaçant ne reprend jamais la marque d'un ancien compte si un compte vivant la tient déjà (`holderOld`). Avant, deux comptes partageaient une marque et les posts de l'un partaient sur l'autre.
- Les liens Metricool ne se gardent pas d'avance (valables 3 jours, il faut une marque libre) : le CRM crée le lien au moment où la place se libère. Les liens TinyURL restent sur chaque compte.
- Tests : `node dev/test-offmc.mjs` juste après `dev/test-api.mjs` (même serveur).

## Branchements public-apis (8 nov., demandés par Awen)
Tri des 1 400 APIs de github.com/public-apis/public-apis : seules 3 servent le CRM. Tout est sans clé.
- **Qualité de l'IP** (`ipQuality`, ip-api.com, HTTP, 45 requêtes/min) : après chaque rotation, verdict `ok` (résidentielle ou mobile), `suspecte` (marquée proxy / VPN), `grillee` (datacenter). Une IP mobile n'est jamais grillée. `rotate` renvoie `q`, `bad` (raison) et `retryOk` (faux en UK : 5 min entre 2 rotations). Le navigateur rechange tout seul 2 fois max si `bad` (grillée, suspecte ou déjà utilisée). `accounts/create` refuse une IP `grillee` ; l'étape 1 bloque « Étape suivante ». Chaque compte garde `ipq` pour comparer plus tard les comptes qui sautent. ip-api ne répond pas = `q: null`, rien n'est bloqué. Gratuit = usage non commercial : passer à ip-api Pro (clé) si on le garde.
- **Scan anti-nudité** (NSFWJS 4.4.0, MobileNetV2, MIT, fichiers dans `public/vendor/nsfw`, chargés au premier scan) : tourne dans le navigateur de l'admin, à l'envoi (fichier ou Google Drive) et via « Scanner N photo(s) » (Contenu, carte « Scan anti-nudité »). Scores `porn`, `hentai`, `sexy` gardés dans `mediameta` (`nsfw`, `nsfwV`). `bloquee` si porn + hentai ≥ 0,5 : jamais postée (`pickMedia`), jamais montrée à la VA (photos du jour, post à la main, photo de profil). `osee` si porn + hentai ≥ 0,25 ou sexy ≥ 0,85 : postée, étiquette orange. « Autoriser » = `nsfwOk` (route `media/:id/nsfw` avec `allow`). Test : `window.__nsfwFake`.
- **Taux du dollar** (`fxUsdEur`) : currency-api (jsDelivr, puis son miroir), puis Frankfurter (BCE), cache 12 h dans `fx/usdeur`. La compta l'utilise tout seul ; « Fixer à la main » (`comptaSettings.manual`) passe devant jusqu'à « Revenir au taux du jour » (`compta/settings {auto:true}`). Toutes les sources en panne et pas de cache : 0,92.
- Tests : `node dev/test-public-apis.mjs` puis `node dev/test-public-apis-ui.mjs`, après `dev/test-api.mjs` (même serveur). Faux réseau : `/__dev/ipq?v=hosting|proxy&n=`, `/__dev/fx?down=1&clear=1`.

## Compte acheté banni à la connexion (8 nov.)
- Bug réel : kara65848 affichait « Nous avons suspendu votre compte » (« associé à un autre compte qui a enfreint nos règles », suspendu le jour même). La VA n'a pas trouvé l'option « banni » (liste déroulante avec « Mot de passe refusé » par défaut) : le compte est parti en scam avec le mauvais motif, et elle gardait le même téléphone.
- Maintenant une seule fenêtre (`boughtFail`), à l'étape 3 (en haut ET en bas, à côté de « Étape suivante ») et à l'étape 4 (« Non, ça n'a pas marché ») : 5 gros boutons avec les mots que Threads affiche.
  - Suspendu / banni : scam + compte suivant réservé + téléphone GeeLark grillé (`stock/next` avec `burn`) + retour étape 1 (nouvelle IP, nouveau téléphone). Meta a lié ce téléphone au compte banni.
  - Mot de passe ou 2FA refusés : scam + suivant, même téléphone (aucune connexion n'a eu lieu).
  - Vérification : raté, téléphone grillé, retour étape 1.
  - Autre souci : fin de stock, même téléphone.

## Pseudo jamais changé (11 nov.)
- Bug réel : Volana n'arrivait pas à relier Metricool (« mot de passe incorrect »). Vérifié sur instagram.com le 11 nov. : ses 37 comptes achetés ont toujours l'ANCIEN pseudo du vendeur ; le CRM affichait le nouveau, donc la connexion échouait.
- Cause : le guide du setup disait « Threads, Modifier le profil, Nom de profil ». Dans Threads, ce champ est le nom affiché ; le nom d'utilisateur ne se change que dans Instagram.
- Corrigé : setup « 1 bis » et guide = Instagram, Nom d'utilisateur, vérifier @nouveau en haut du profil. Carte Metricool d'un compte acheté : encadré « Mot de passe incorrect ? » (changer le pseudo dans Instagram, ancien pseudo rappelé). Étape 3 / 4 de « J'ai déjà un compte » : rejoindre Threads jusqu'au bout et ouvrir le profil Threads.
- Le tuto vidéo setup.mp4 montre peut-être l'ancienne manip : à revoir.
- 13 nov. : section SOP « Créer un compte de zéro » (`SOP.zero`, méthode Instagram + e-mail Hero, proxy France) pour créer à la main quand le stock est mauvais. Pas encore de vidéo : numero.mp4 montre l ancienne méthode (Threads + numéro, ne marche plus) et reste cachée.
- Carte Metricool : nom du bon téléphone GeeLark affiché, et « Continuer en tant que @autre » = Annuler (11 nov., Volana a ouvert le lien de chloe.douhua_2003 sur le téléphone connecté à chloe_xiaoyu.86). `mcverify` déconnecte déjà un mauvais compte, le message nomme maintenant le bon téléphone.
- Sauter un compte dont la marque est aussi tenue par un compte vivant (11 nov., meimei / xiaoyu) : on annule ses posts mais on ne déconnecte PAS Threads de la marque, et le sauté lâche la marque (`oldBlogId`). Avant, sauter meimei aurait coupé xiaoyu. Test dans `dev/test-offmc.mjs`.

## Lots achetés (12 nov., demandé par Awen)
- But : savoir quel fournisseur vend des comptes qui vivent. Un lot = un achat (`lots/<id>` : fournisseur, lien du fournisseur, lien et nom de l'annonce, prix par compte, devise RUB/EUR/USD, total, note).
- Import (Réglages > Comptes achetés) : bloc « Le lot » rempli = lot créé (`stock/import` avec `lot`), chaque compte du stock garde `lot`. Sans infos : le lot reste repéré par son n° de commande (« Commande 8656790 »).
- Carte « Lots achetés : qui est un bon fournisseur ? » (admin seulement, `state.lots` = `lotStats`) : achetés, montés, vivants, sautés, scam, ratés, % en vie, jours de vie moyens des sautés, coût par compte vivant. Verdict après 7 jours et 5 comptes montés : 70 % vivants = bon, moins de 40 % = mauvais.
- « Modifier le lot » (`lots/save`) : un ancien lot (n° de commande) devient un vrai lot à la 1re modif. Liens non http refusés. Log `lot_modifie`.
- Bug réel du 12 nov. (lot StoneBarracuda, format `login:mdp:CLÉ AVEC ESPACES`) : l'ancien lecteur coupait sur les espaces, le mot de passe devenait `mdp:IBBB` et la clé 2FA perdait ses 4 premiers caractères. Volana avait « mot de passe incorrect » sur les 8 comptes. Corrigé : `parseBoughtList` coupe d'abord sur tab ; : | (jamais sur les espaces). Migration unique `migr/creds1` (`repairBought`) : recolle mot de passe et clé des comptes déjà importés (stock et comptes), et remet en stock les faux scam « mot de passe / 2FA ». Tests avec données factices uniquement (dépôt public).

## AdsPower remplace GeeLark (14 nov., demandé par Awen)
- Réglage `settings.tool` (défaut `adspower`, ou `geelark`) : Réglages > Liens « Où la VA crée les nouveaux comptes ». Chaque compte créé garde `acc.tool`. Les comptes créés avant n'ont pas `tool` = GeeLark (les 10 vivants sont encore dans leurs téléphones). « Modifier » (admin) : « Où vit le compte ».
- Le champ reste `geelarkProfile` (nom du profil AdsPower ou du téléphone) pour ne rien casser, la liste des grillés aussi (`geelark/burned`).
- Côté client : `toolNow()`, `isAds(a)`, `devW(a)`. Textes AdsPower dans `SOP_ADS` / `HELP_ADS` (fusionnés par `sopData()` / `helpData()`), ordre de la page SOP `SOP_ORDER_ADS` (tuto complet AdsPower en premier). En mode AdsPower, les vidéos filmées sur GeeLark sont cachées sauf planning (`ADS_VIDEO_OK`) : il faut un nouveau Loom.
- AdsPower (compte de bilotrop) : groupe de profils « Chloé », Volana (membre, « Groupe de gestion », toutes les autorisations) autorisée sur ce groupe seulement. Proxy France du CRM (PE-2525, HTTP port 14953) enregistré dans Mandataires : la VA le prend dans « Proxys enregistrés ». Les 32 profils « Dégroupé » ne sont pas à elle.
- Règles : 1 compte = 1 profil AdsPower ; une seule fenêtre AdsPower ouverte à la fois (tous les profils passent par le même proxy rotatif) ; Instagram et Threads en site web (instagram.com, threads.com) ; pseudo changé dans instagram.com > Modifier le profil > Espace Comptes > Nom d'utilisateur ; lien Metricool collé dans la fenêtre AdsPower du compte, jamais dans Chrome normal.

## Entrée « Numéro » du menu (15 nov., demandée par Awen)
- Volana ne trouvait plus les numéros : la page était un sous-onglet de « Créer un compte ». Maintenant entrée à part « Numéro » (`numero`) dans Travail du jour, badge = numéro ou e-mail en cours.
- Page « Numéro et e-mail » : à gauche les numéros (un bouton par site branché : SMSPool, SMSOnline, Hero), à droite l'e-mail Hero (`emailBuyBlock` / `emailCard`), puis l'historique des numéros. Un numéro ou un e-mail pris ici s'ajoute tout seul au compte en cours dans « Créer un compte ».
- « E-mail utilisé, j'en veux un autre » (`emailDone`, route `email/:id/finish`), comme `smsDone` pour les numéros. `emailBuy` / `emailCancel` marchent sans assistant ouvert.
- Test : `dev/test-ui.mjs` capture 06g.

## Bouton « Numéro » vide (16 nov.)
- Bug réel : Volana cliquait « Numéro » sur xiaoyu.chloe29 (créé avec un e-mail Hero, sans numéro) : le bouton copiait du vide, et l'e-mail du compte n'apparaissait nulle part, donc impossible de se reconnecter sur instagram.com.
- Corrigé : carte de compte, carte « À la main », carte Metricool et récap de création n'affichent « Numéro » que si `a.phone` existe, et affichent « E-mail » (`a.email`) quand il y en a un. Carte Metricool d'un compte créé de zéro : « Instagram refuse le pseudo ? Mets l'e-mail à la place ».

## Mot de passe refusé sur les comptes créés de zéro (16 nov.)
- Bug réel : Volana créait un compte (instagram.com dans AdsPower), puis « identifiants incorrects » avec le mot de passe du CRM. Cause : à l'inscription, le navigateur d'AdsPower propose un « mot de passe suggéré » (icône clé) ; elle le prenait ou tapait à la main, le CRM gardait un autre mot de passe.
- Corrigé : étape 4, mot de passe généré tout seul + bouton Copier (pseudo aussi), encadré jaune « colle CE mot de passe, jamais celui du navigateur ». Étape 5 : mot de passe rappelé, case obligatoire « j'ai collé exactement ce mot de passe » avant « Oui, il marche » (toast sinon).
- Récupérer un compte déjà perdu : dans la fenêtre AdsPower du profil, icône clé de la barre d'adresse = mot de passe réellement enregistré pour instagram.com ; sinon « Mot de passe oublié » avec l'e-mail du compte.
- Test : `dev/test-ui.mjs` capture 06h.

## « Erreur 504 » sur Changer l'IP (28 nov.)
- Bug réel : Volana avait « Erreur 504 » à chaque clic sur « Changer l'IP » (warm-up). Le 504 vient de Netlify, pas du CRM : la route `rotate` attendait jusqu'à 45 s que le proxy donne la nouvelle IP, et Netlify coupe la fonction bien avant. Dès que le proxy était un peu lent, la VA ne pouvait plus changer l'IP.
- Maintenant chaque appel reste sous ~7 s : `rotate` lit l'IP (3,5 s max), appelle le lien de rotation (4 s max, un lien lent compte comme envoyé), attend un peu, et répond `{pending: true}` si l'IP n'a pas encore changé (`rotate/pending` dans le store). Le navigateur relance `rotate/check` toutes les 2 s (bouton « Le proxy change l'IP... N s »), 60 s max côté serveur puis « L'IP n'a pas changé ».
- Lien de rotation qui répond une erreur HTTP (4xx/5xx) : message clair « a peut-être expiré, préviens Awen » au lieu d'attendre pour rien.
- Test : `node dev/test-rotate-slow.mjs` après `dev/test-api.mjs` (même serveur). Dev : `/__dev/rotslow?ms=2500` (proxy lent), `ms=-1` (ne change jamais).
