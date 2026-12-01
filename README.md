# GROUILLOS

Bibliothèque statique de dessins vectoriels pour plans d'architecture. Les dimensions exportées sont calculées en millimètres : hauteur réelle en mètres × 1 000 ÷ dénominateur de l'échelle. La largeur est déduite du `viewBox`.

## Utilisation

Servez ce dossier par HTTP, par exemple `python -m http.server 8000`, puis ouvrez `http://localhost:8000/`. L'ouverture directe du fichier HTML ne permet pas de charger le catalogue dans la plupart des navigateurs. La police et ImageTracer nécessitent une connexion Internet.

Cliquez sur une carte pour voir sa fiche et modifier sa hauteur pour la session. Choisissez l'échelle dans l'en-tête avant de copier ou télécharger. Pour Affinity, le moyen le plus fiable est de télécharger le SVG puis de l'importer avec **Fichier → Placer** ; vérifiez ses dimensions dans le document. La copie peut ne transmettre que le texte SVG selon le navigateur et l'application. Le glisser-déposer utilise `DownloadURL`, qui n'est pas pris en charge par tous les navigateurs ni toutes les applications : utilisez le téléchargement si nécessaire.

La vectorisation transforme les PNG/JPEG en noir et blanc et applique un fond blanc rectangulaire. Les éléments ajoutés à la galerie et les hauteurs modifiées ne persistent pas après rechargement. Téléchargez le fichier pour le conserver.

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
