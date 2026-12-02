# GROUILLOS

Bibliothèque statique de SVG pour plans d'architecture. Servez le dossier par HTTP ; l'ouverture directe du fichier HTML ne permet pas de charger le catalogue.

## Utilisation

Choisissez une échelle dans l'en-tête. Les boutons Copier et Télécharger apparaissent au survol des cartes ; un clic sur une carte ouvre sa fiche. La copie nécessite une connexion et peut, selon le navigateur, transmettre uniquement le texte SVG. Pour Affinity, téléchargez le fichier puis utilisez **Fichier → Placer**.

La hauteur modifiée dans la fiche n'est valable que pour la session. Les dimensions 1:1 enregistrées par l'administrateur sont en centimètres : les dimensions exportées en millimètres sont chacune multipliées par 10 puis divisées par le dénominateur de l'échelle. Modifier la largeur et la hauteur indépendamment peut déformer le dessin.

## Supabase et administration

Le site utilise l'URL et la clé publiable de `js/supabase-config.js`. Ne placez jamais de clé secrète ou `service_role` dans le site. Dans Supabase, activez la connexion par e-mail/mot de passe et configurez les URL du site et de redirection.

Sauvegardez la base et examinez les politiques existantes, puis exécutez [supabase/schema.sql](supabase/schema.sql) dans le SQL Editor. La migration crée les catégories, relie chaque grouillo à une catégorie et limite les écritures à `levi.goldschmidt@gmail.com`. Les politiques permissives s'additionnent : la migration s'arrête si d'autres politiques d'écriture Storage existent. Inspectez-les et adaptez-les explicitement afin qu'elles ne permettent pas d'écrire dans `grouillos-svg`, sans supprimer les accès nécessaires à d'autres buckets. La migration remplace les politiques existantes des tables `grouillos` et `categories`.

Connectez-vous normalement avec le compte `levi.goldschmidt@gmail.com`. Le mode administrateur s'active automatiquement : le bouton **Catégories** permet d'ajouter et renommer des catégories, ou de supprimer une catégorie vide. Le bouton **Éditer** au survol d'un grouillo en ligne permet de modifier ses caractéristiques ; chaque champ est enregistré à sa modification. La suppression demande confirmation et supprime le fichier puis la ligne ; si une opération échoue, vérifiez les deux dans Supabase.

Le bouton **+ Vectoriser / Ajouter**, réservé à l'administrateur, accepte les images PNG, JPEG et WebP jusqu'à 15 Mo. Réglez le seuil, le lissage et l'épaisseur, puis vérifiez l'aperçu sur damier avant de publier. Les images sont réduites à 1 200 pixels maximum sur leur plus grand côté avant vectorisation. Le blanc remplit les zones délimitées par des traits fermés : les ouvertures ou les silhouettes disjointes peuvent laisser passer l'arrière-plan. Fermez les contours dans l'image source et vérifiez le résultat avant publication. Le fichier est envoyé dans `grouillos-svg` et la hauteur en cm sert à calculer la largeur 1:1.

Après migration, utilisez **Importer les SVG locaux** pour remplir la galerie depuis `data/grouillos.json` et `assets/svg/`. L'import conserve les fichiers déjà présents. Le script `scripts/import-svgs.mjs` permet également l'import avec la variable d'environnement `SUPABASE_ADMIN_PASSWORD` ; ne stockez pas ce mot de passe dans le dépôt. Les catégories d'un fichier local doivent exister dans Supabase.

Les éléments locaux ne sont pas affichés une fois la migration installée : sinon un élément masqué ou supprimé pourrait réapparaître. Avant migration, le catalogue local reste affiché uniquement si la base confirme que la colonne `is_hidden` n'existe pas. Si la base est indisponible après migration, la galerie en ligne peut être vide et l'erreur est affichée.

La table masque les lignes aux visiteurs, mais le bucket est **public** : une personne connaissant l'URL d'un SVG masqué peut toujours accéder au fichier. Ne l'utilisez pas pour du contenu confidentiel. Les anciennes contributions du bucket `svg-files` restent lisibles ; les nouvelles utilisent `grouillos-svg`.

## Publication

Le site est servi par GitHub Pages depuis la branche `main`. Dans VS Code, ouvrez ce dossier, puis utilisez **Commit** et **Sync** ; le déploiement suit le push. Publier le site n'exécute pas la migration Supabase.
