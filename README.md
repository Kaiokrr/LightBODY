<div align="center">

<img src="icon.svg" width="96" alt="Logo lightBODY">

# lightBODY

**Perds du gras, pas du muscle.**
Une web app gratuite pour suivre tes calories et tes protéines, scanner tes produits et suivre ton % de gras.

[**Ouvrir l'app →**](https://kaiokrr.github.io/LightBODY/)

</div>

<p align="center"><img src="docs/screens.png" alt="Écrans Jour, Calendrier, Conseils et Courses (données d'exemple)" width="100%"></p>

## Pourquoi

Le poids sur la balance ne dit pas tout. lightBODY part de ton **% de gras** : il calcule le poids que tu devrais atteindre pour le % visé, en gardant ta masse musculaire. Il met en avant le **tour de taille**, l'indicateur le plus fiable pour savoir si tu perds vraiment du gras.

## Fonctionnalités

| | |
|---|---|
| 📷 **Scan de codes-barres** | Avec la caméra, en direct. Les valeurs viennent d'[Open Food Facts](https://world.openfoodfacts.org), avec les prix vus en magasin quand ils existent. Un produit inconnu est saisi une seule fois, puis mémorisé. |
| 🗓️ **Calendrier** | Chaque jour a une couleur (dans la cible, un peu à côté, loin). En touchant un jour, tu vois ses stats et un commentaire détaillé : trop ou pas assez de calories, protéines, l'aliment qui a fait déraper la journée, l'évolution des mesures. |
| 📊 **Récap de la semaine** | Moyennes, jours dans la cible, évolution du poids moyen et du tour de taille, un verdict, et 2 ou 3 actions pour la semaine suivante. |
| 💡 **Conseils du jour** | Des idées de repas qui comblent ce qu'il te reste en kcal et en protéines, au choix *rapide*, *simple* ou *élaboré*. Plus des conseils tirés de tes 7 derniers jours (déficit, protéines, plateau…) et quoi faire comme activité aujourd'hui. |
| 🛒 **Courses avec budget** | Tu donnes un budget et le nombre de jours à couvrir : lightBODY crée un menu sans porc adapté à ton objectif, la liste de courses par rayon, et compare Lidl, Aldi, Leclerc, Auchan, Intermarché et Carrefour. |
| 🏷️ **Prix** | D'abord ton prix perso s'il existe, sinon le prix réel relevé sur [Open Prices](https://prices.openfoodfacts.org), sinon un prix estimé. Chaque prix porte un badge *perso*, *réel* ou *estimé*. |
| 🎯 **Cibles automatiques** | Calories selon Mifflin-St Jeor × activité − déficit au rythme choisi. Protéines à 2,2 g par kg de masse maigre. |
| 📉 **% de gras** | Estimation US Navy, poids cible pour le % visé, gras restant à perdre et durée estimée. Courbes du poids lissé sur 7 jours et du tour de taille. |
| 📱 **Appli installable** | Ajout à l'écran d'accueil, fonctionne hors ligne (sauf les recherches en ligne). |
| 🔒 **Vie privée** | Aucun compte, aucun serveur : tout reste sur ton téléphone. Export et import d'une sauvegarde JSON. |

## Installer sur ton téléphone

1. Ouvre **https://kaiokrr.github.io/LightBODY/**.
2. Sur iPhone : **Partager → Sur l'écran d'accueil**. Sur Android : **⋮ → Installer l'application**.
3. Remplis ton profil, puis ta première mesure dans **Progrès**.

> Pense à exporter une sauvegarde de temps en temps (Profil → Exporter) : si tu vides les données du navigateur, l'historique est perdu.

## Stack

HTML, CSS et JavaScript vanilla, sans build. Les données sont dans `localStorage`, et un service worker permet l'usage hors ligne. Le scan utilise [html5-qrcode](https://github.com/mebjas/html5-qrcode), et les produits viennent de l'API d'Open Food Facts.

```
index.html             structure de l'app
style.css              thème sombre violet
app.js                 logique (calculs, journal, calendrier, conseils, courses, scan)
data.js                ingrédients, recettes sans porc, magasins
sw.js                  cache hors ligne
manifest.webmanifest   installation PWA
.github/workflows/     déploiement GitHub Pages (génère aussi les icônes PNG)
```

Pour lancer en local : `python3 -m http.server` puis ouvre `http://localhost:8000`. La caméra demande `localhost` ou du HTTPS.

## Déploiement

Chaque push sur `main` déclenche le workflow, qui publie sur GitHub Pages. Pour configurer : **Settings → Pages → Source : GitHub Actions**, une seule fois.

## Avertissement

Les estimations (% de gras ±3 à 4 points, dépense énergétique, prix estimés) sont des approximations. Les prix réels viennent de relevés de la communauté Open Prices et peuvent varier d'un magasin à l'autre. lightBODY n'est pas un avis médical.

## Crédits

- [html5-qrcode](https://github.com/mebjas/html5-qrcode) (Apache-2.0)
- Données produits : [Open Food Facts](https://world.openfoodfacts.org) (ODbL)
- Prix : [Open Prices](https://prices.openfoodfacts.org) (ODbL)
