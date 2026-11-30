<div align="center">

<img src="icon.svg" width="96" alt="Logo lightBODY">

# lightBODY

**Perds du gras, pas du muscle.**
Une web app gratuite pour suivre tes calories et tes protéines, scanner tes produits et suivre ton % de gras.

[**Ouvrir l'app →**](https://kaiokrr.github.io/LightBODY/)

</div>

<p align="center"><img src="docs/screens.png" alt="Écrans Jour, Progrès et Profil (données d'exemple)" width="100%"></p>

## Pourquoi

Le poids sur la balance ne dit pas tout. lightBODY part de ton **% de gras** : il calcule le poids que tu devrais atteindre pour le % visé, en gardant ta masse musculaire. Il met en avant le **tour de taille**, l'indicateur le plus fiable pour savoir si tu perds vraiment du gras.

## Fonctionnalités

| | |
|---|---|
| 📷 **Scan de codes-barres** | Avec la caméra, en direct. Les valeurs viennent d'[Open Food Facts](https://world.openfoodfacts.org). Un produit inconnu est saisi une seule fois, puis mémorisé. |
| 🔎 **Recherche et saisie manuelle** | Recherche par nom, ou ajout d'un plat maison ou d'un resto en quelques secondes. |
| 🎯 **Cibles automatiques** | Calories selon Mifflin-St Jeor × activité − déficit, au rythme choisi (−0,25 / −0,5 / −0,75 % par semaine). Protéines à 2,2 g par kg de masse maigre. |
| 📉 **% de gras** | Estimation US Navy à partir de mensurations (taille, cou, et hanches pour les femmes). Donne le poids cible, le gras restant à perdre et une durée estimée. |
| 📈 **Courbes** | Poids lissé sur 7 jours, pour ne pas paniquer quand la balance bouge d'un jour à l'autre, et tour de taille. |
| ⭐ **Favoris et historique** | Ajout en un tap des aliments habituels, et navigation entre les jours. |
| 📱 **Appli installable** | Ajout à l'écran d'accueil, fonctionne hors ligne (sauf Open Food Facts). |
| 🔒 **Vie privée** | Aucun compte, aucun serveur : tout reste sur ton téléphone. Export et import d'une sauvegarde JSON. |

## Installer sur ton téléphone

1. Ouvre **https://kaiokrr.github.io/LightBODY/**.
2. Sur iPhone : **Partager → Sur l'écran d'accueil**. Sur Android : **⋮ → Installer l'application**.
3. Remplis ton profil, puis ta première mesure dans **Progrès**.

> Pense à exporter une sauvegarde de temps en temps (Profil → Exporter) : si tu vides les données du navigateur, l'historique est perdu.

## Stack

HTML, CSS et JavaScript vanilla, sans build. Les données sont dans `localStorage`, et un service worker permet l'usage hors ligne. Le scan utilise [html5-qrcode](https://github.com/mebjas/html5-qrcode), et les produits viennent de l'API d'Open Food Facts.

```
index.html             structure des 3 onglets
style.css              thème sombre violet
app.js                 logique (calculs, journal, scan, graphiques)
sw.js                  cache hors ligne
manifest.webmanifest   installation PWA
.github/workflows/     déploiement GitHub Pages (génère aussi les icônes PNG)
```

Pour lancer en local : `python3 -m http.server` puis ouvre `http://localhost:8000`. La caméra demande `localhost` ou du HTTPS.

## Déploiement

Chaque push sur `main` déclenche le workflow, qui publie sur GitHub Pages. Pour configurer : **Settings → Pages → Source : GitHub Actions**, une seule fois.

## Avertissement

Les estimations (% de gras ±3 à 4 points, dépense énergétique) sont des approximations. lightBODY n'est pas un avis médical.

## Crédits

- [html5-qrcode](https://github.com/mebjas/html5-qrcode) (Apache-2.0)
- Données produits : [Open Food Facts](https://world.openfoodfacts.org) (ODbL)
