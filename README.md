# GROUILLOS

Bibliothèque statique de dessins vectoriels pour plans d'architecture. Les dimensions exportées sont calculées en millimètres : hauteur réelle en mètres × 1 000 ÷ dénominateur de l'échelle. La largeur est déduite du `viewBox`.

## Utilisation

Servez ce dossier par HTTP, par exemple `python -m http.server 8000`, puis ouvrez `http://localhost:8000/`. L'ouverture directe du fichier HTML ne permet pas de charger le catalogue dans la plupart des navigateurs. ImageTracer, Supabase et la bibliothèque partagée nécessitent une connexion Internet.

Cliquez sur une carte pour voir sa fiche et modifier sa hauteur pour la session. Choisissez l'échelle dans l'en-tête avant de copier avec le bouton de la carte ou de télécharger depuis la fiche. La copie transmet le SVG dimensionné au presse-papiers ; selon le navigateur et l'application, elle peut ne transmettre que le texte SVG et ne pas permettre un collage direct dans Affinity. Dans ce cas, téléchargez le SVG puis importez-le avec **Fichier → Placer** ; vérifiez ses dimensions dans le document. Le glisser-déposer utilise `DownloadURL`, qui n'est pas pris en charge par tous les navigateurs ni toutes les applications : utilisez le téléchargement si nécessaire.

La galerie et le téléchargement sont accessibles sans compte. Pour ajouter ou publier un dessin, le copier ou le glisser depuis l'interface, connectez-vous avec une adresse e-mail et un mot de passe. L'inscription demande aussi un pseudonyme public, sans `@`. Après une inscription, suivez le lien reçu par e-mail si une confirmation est demandée. L'espace **Compte** affiche le pseudonyme, l'adresse e-mail, la date de création et le nombre de contributions enregistrées dans Supabase (les ajouts temporaires ne sont pas comptés). Les comptes existants sans pseudonyme doivent en enregistrer un dans cet espace avant d'ajouter un dessin. Modifier son pseudonyme ne change pas l'auteur des contributions déjà publiées. La vectorisation transforme les PNG/JPEG en noir et blanc et applique un fond blanc rectangulaire. Les SVG existants peuvent également être importés : ils doivent contenir un `viewBox` valide et ne peuvent pas contenir de script, de feuille de style ou de référence externe. Les éléments ajoutés temporairement à la galerie et les hauteurs modifiées ne persistent pas après rechargement.

## Bibliothèque collaborative

Le bouton **Publier dans la bibliothèque** envoie le SVG dans Supabase Storage et crée une entrée visible de tous. Le nom, la catégorie, la hauteur et le pseudonyme du compte sont publics ; l'adresse de connexion n'est pas enregistrée comme auteur. Les anciens auteurs contenant `@` sont masqués dans l'interface, mais les données déjà publiées restent accessibles dans Supabase. Ne saisissez pas d'informations privées dans les champs publics et ne publiez que des dessins que vous avez le droit de partager. L'envoi est limité à 500 000 octets ; la bibliothèque locale reste accessible si Supabase est indisponible.

Le projet Supabase doit disposer d'un bucket public `svg-files` acceptant `image/svg+xml` et d'une table `public.grouillos` comprenant `id` (uuid), `created_at` (timestamptz avec valeur par défaut), `name` (text), `category` (text), `real_height` (float8), `svg_url` (text), `author` (text nullable), `approved` (boolean) et `user_id` (uuid, dont la valeur par défaut est `auth.uid()`). Les nouvelles contributions sont insérées avec `approved = true`.

La clé publiable dans `js/supabase-config.js` est destinée au navigateur : elle n'est pas secrète. Ne mettez jamais de clé `service_role` ou secrète dans le site. Les permissions RLS et Storage constituent la protection effective des publications, pas les contrôles du navigateur. Les SVG du bucket public et du dépôt public restent directement accessibles. Les fichiers, titres et pseudonymes publiés sont accessibles à tous. Mettez en place côté serveur une validation des contenus, une limitation de débit et une modération adaptées avant un usage ouvert. En cas d'échec après l'envoi d'un fichier, l'interface indique son nom : vérifiez la table et Storage avant de le supprimer ou de réessayer, car les deux opérations ne sont pas transactionnelles.

Le compte des contributions utilise `user_id` et un comptage exact des lignes accessibles par RLS ; vérifiez les droits de lecture si le résultat est incomplet. Les anciennes lignes sans `user_id` ne peuvent pas être attribuées automatiquement. Les règles ci-dessous n'imposent pas que l'auteur corresponde aux métadonnées : pour garantir cette correspondance même hors de l'interface, ajoutez une validation côté serveur adaptée à votre projet.

### Configuration Auth et règles de publication

Le projet actuel autorise la lecture publique et réserve l'insertion aux utilisateurs authentifiés : la règle de la table vérifie `auth.uid() = user_id` et refuse `@` dans le pseudonyme ; celle de Storage limite l'envoi au bucket `svg-files` et aux fichiers `.svg`. La confirmation d'e-mail est activée et l'URL du site publiée est configurée comme URL de redirection.

Pour vérifier ou reproduire cette configuration dans un autre projet :

1. Dans Supabase **Authentication → Providers**, activez Email et l'inscription. Dans **Authentication → URL Configuration**, configurez la Site URL et les URL de redirection autorisées. Avec la confirmation d'e-mail activée, l'inscription ne connecte pas l'utilisateur avant validation.
2. Dans **SQL Editor**, inspectez les règles existantes avant de les modifier :

   ```sql
   SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
   FROM pg_policies
   WHERE (schemaname = 'public' AND tablename = 'grouillos')
      OR (schemaname = 'storage' AND tablename = 'objects')
   ORDER BY schemaname, tablename, policyname;
   ```

3. Dans **Database → Policies** et **Storage → Policies**, retirez ou modifiez les règles `INSERT` ou `ALL` qui autorisent `anon` ou `public` à publier dans `grouillos` ou `svg-files`. Si une règle Storage couvre aussi d'autres buckets, adaptez-la sans supprimer leurs accès. Conservez les règles de lecture publique.
4. Après inspection des règles existantes, configurez l'insertion de manière équivalente. Par exemple, pour une nouvelle table sans règle d'insertion :

   ```sql
   REVOKE INSERT ON public.grouillos FROM PUBLIC, anon;
   GRANT USAGE ON SCHEMA public TO authenticated;
   GRANT SELECT, INSERT ON public.grouillos TO authenticated;
   ALTER TABLE public.grouillos ENABLE ROW LEVEL SECURITY;
   CREATE POLICY grouillos_authenticated_insert ON public.grouillos
     FOR INSERT TO authenticated
     WITH CHECK (auth.uid() = user_id AND (author IS NULL OR position('@' in author) = 0));
   CREATE POLICY grouillos_authenticated_svg_upload ON storage.objects
     FOR INSERT TO authenticated
     WITH CHECK (bucket_id = 'svg-files' AND lower(storage.extension(name)) = 'svg');
   ```

   Ne créez pas de règles redondantes dans le projet existant : les règles PostgreSQL permissives se cumulent. Vérifiez qu'aucune autre règle n'autorise l'envoi anonyme dans Storage, et que les règles de lecture publique restent en place. Testez ensuite qu'un utilisateur connecté peut publier et qu'un visiteur anonyme ne peut pas insérer de ligne ni envoyer de fichier directement. Ces règles ne rendent pas privés les SVG existants.

## Supabase : schéma, mode admin et import

1. Exécutez [supabase/schema.sql](supabase/schema.sql) dans **SQL Editor** : il ajoute `svg_code`, `scale_1_width_cm`, `scale_1_height_cm` et `is_hidden`, crée le bucket public `grouillos-svg` et remplace les règles RLS (lecture publique des lignes `is_hidden = false` ; lecture, modification et suppression complètes pour `levi.goldschmidt@gmail.com`). Le bucket `svg-files` cité plus haut est remplacé par `grouillos-svg`.
2. Site statique sans bundler : l'URL et la clé publiable restent dans `js/supabase-config.js` (équivalent de `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`).
3. **Connexion Admin** (lien discret en haut à droite) : mot de passe, lien magique ou Google (à activer dans Authentication → Providers). Seul l'e-mail confirmé `levi.goldschmidt@gmail.com` active le mode admin ; la vraie protection est assurée par les règles RLS.
4. Import des SVG locaux : bouton **Importer les SVG locaux** (visible en admin) ou `$env:SUPABASE_ADMIN_PASSWORD='...'; node scripts/import-svgs.mjs`. L'import est idempotent.
5. Les boutons Copier / Télécharger n'apparaissent qu'au survol ou au focus d'une carte. En admin, chaque carte propose Masquer/Afficher, Supprimer (base + Storage, avec confirmation) et la taille 1:1 en cm (largeur et hauteur liées par le ratio du dessin).

## Ajouter des dessins durablement

Placez le SVG dans `assets/svg/` puis ajoutez une entrée dans `data/grouillos.json`, avec un `id` unique, `name`, `category`, `file`, `realHeight` en mètres, et éventuellement `species`, `viewType`, `tags`. Les catégories sont `personnages`, `arbres`, `nature`, `feuilles` et `mobilier`. Le SVG doit avoir un `viewBox` valide et sa hauteur doit représenter la hauteur réelle du dessin, sans marge disproportionnée.

Pour un masque blanc suivant la silhouette, ajoutez `data-outline="true"` à un chemin fermé placé directement sous la racine `<svg>`, représentant l'enveloppe extérieure complète. Ce chemin est dupliqué en blanc derrière le dessin à l'export. Sans enveloppe explicite, un rectangle blanc couvrant le `viewBox` est ajouté : cela masque aussi les espaces autour de la silhouette. Un contour général ne peut pas être déduit fiablement de tous les SVG ou de tous les croquis. Évitez les références externes et les scripts dans les SVG.

## Publication

Le site fonctionne sous GitHub Pages à la racine ou dans un sous-répertoire. Après installation et connexion de Git et GitHub CLI :

```powershell
git init -b main
git add .
git commit -m "Initial GROUILLOS site"
gh repo create levigoldschmidt/grouillos --public --source . --remote origin --push
gh api --method POST repos/levigoldschmidt/grouillos/pages -f 'source[branch]=main' -f 'source[path]=/'
```

GitHub Pages peut prendre quelques minutes à se déployer. Si le dépôt existe déjà, vérifiez son contenu avant de configurer un remote ou de pousser.
