<div align="center">

<img src="icon.svg" width="96" alt="Logo lightBODY">

# lightBODY

**Perds du gras, pas du muscle.**
Une web app gratuite pour suivre tes calories et tes protéines, scanner tes produits et suivre ton % de gras.

[**Ouvrir l'app →**](https://kaiokrr.github.io/LightBODY/)

</div>

<p align="center"><img src="docs/screens.png" alt="Écrans Jour, Calendrier, Conseils et Courses (données d'exemple)" width="100%"></p>

- Objectif au choix : sèche, maintien ou prise de masse, avec bilan IMC + % de gras et qualité des aliments adaptée.
- Onglet Photos : face + côté chaque soir, horodatées, avec calque d’alignement et avant / après.
- Mes prix par aliment : plusieurs magasins, comparaison en %, lecture du prix sur photo de l’étiquette.
- Courses : viande halal, porc au choix, cases à cocher, articles libres, ingrédients exclus, partage de la liste.
- Base lightBODY partagée (Firebase) : produits à code-barres complétés et prix, partagés entre utilisateurs (règles dans firebase/database.rules.json).
- Aliments : scanner pour stocker des produits sans les ajouter au journal.

## Pourquoi

Le poids sur la balance ne dit pas tout. lightBODY part de ton **% de gras** : il calcule le poids que tu devrais atteindre pour le % visé, en gardant ta masse musculaire. Il met en avant le **tour de taille**, l'indicateur le plus fiable pour savoir si tu perds vraiment du gras.

## Fonctionnalités

| | |
|---|---|
| 📷 **Scan de codes-barres** | Avec la caméra en direct, depuis une photo, ou en lisant les chiffres sous le code. Les valeurs viennent d'[Open Food Facts](https://world.openfoodfacts.org), avec les prix vus en magasin quand ils existent. Un produit inconnu est saisi une seule fois, puis mémorisé. |
| 🗓️ **Calendrier** | Chaque jour a une couleur (dans la cible, un peu à côté, loin). En touchant un jour, tu vois ses stats et un commentaire détaillé : trop ou pas assez de calories, protéines, l'aliment qui a fait déraper la journée, l'évolution des mesures. |
| 📊 **Récap de la semaine** | Moyennes, jours dans la cible, évolution du poids moyen et du tour de taille, un verdict, et 2 ou 3 actions pour la semaine suivante. |
| 💡 **Conseils du jour** | Des idées de repas qui comblent ce qu'il te reste en kcal et en protéines, au choix *rapide*, *simple* ou *élaboré*. Plus des conseils tirés de tes 7 derniers jours (déficit, protéines, plateau…) et quoi faire comme activité aujourd'hui. |
| ⭐ **Qualité des aliments** | Chaque produit scanné reçoit une note (Excellent, Bon, Moyen, Faible, Mauvais) et des étiquettes : riche en protéines, faible en calories, très sucré, gras, Nutri-Score… La qualité de chaque journée est aussi calculée. |
| 🥫 **Onglet Aliments** | Tous tes aliments enregistrés avec leurs apports pour 100 g, par portion, par tranche ou par cuillère, triables par qualité ou protéines. |
| 🏃 **Activité du jour** | Séances (type, durée, intensité) et pas ajustent ta cible du jour (sport compté à 75 %). |
| 🕐 **Heures des repas** | Planning des repas selon ton lever, ton coucher et ta séance, avec le prochain repas. |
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

HTML, CSS et JavaScript vanilla, sans build. Les données sont dans `localStorage`, et un service worker permet l'usage hors ligne. Le scan utilise le détecteur natif du navigateur quand il existe, sinon [ZXing](https://github.com/Sec-ant/zxing-wasm) en WebAssembly (iPhone). Les chiffres imprimés sous le code-barres peuvent aussi être lus par OCR avec [Tesseract.js](https://github.com/naptha/tesseract.js). Ces librairies sont incluses dans `vendor/` pour marcher hors ligne. Les produits viennent de l'API d'Open Food Facts.

```
index.html             structure de l'app
style.css              thème sombre violet
app.js                 logique (calculs, journal, calendrier, conseils, courses, scan)
data.js                ingrédients, recettes sans porc, magasins
sw.js                  cache hors ligne
manifest.webmanifest   installation PWA
icon-*.png             icônes de l'app (générées depuis icon.svg)
```

Pour lancer en local : `python3 -m http.server` puis ouvre `http://localhost:8000`. La caméra demande `localhost` ou du HTTPS.

## Déploiement

Le workflow `.github/workflows/pages.yml` publie le site sur GitHub Pages à chaque push sur `main` (**Settings → Pages → Source : GitHub Actions**).

## Avertissement

Les estimations (% de gras ±3 à 4 points, dépense énergétique, prix estimés) sont des approximations. Les prix réels viennent de relevés de la communauté Open Prices et peuvent varier d'un magasin à l'autre. lightBODY n'est pas un avis médical.

## Crédits

- [barcode-detector](https://github.com/Sec-ant/barcode-detector) et [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (MIT)
- [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0)
- Données produits : [Open Food Facts](https://world.openfoodfacts.org) (ODbL)
- Aliments génériques : [table Ciqual 2025 de l'Anses](https://ciqual.anses.fr/) (Licence Ouverte Etalab) — « Anses. 2025. Table de composition nutritionnelle des aliments Ciqual »
- Prix : [Open Prices](https://prices.openfoodfacts.org) (ODbL)
