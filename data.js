/* lightBODY — données intégrées : ingrédients, recettes (le porc n'est proposé que si on le coche), magasins.
   Prix estimés = moyenne France, marque distributeur, fin 2026. Ce sont des estimations :
   ils servent seulement quand aucun prix réel (Open Prices) ni prix perso n'existe. */
window.LB_DATA = (() => {
  // id: [nom, rayon, kcal/100g, prot/100g, taille du paquet (g), prix du paquet (€), catégorie Open Prices, g par pièce]
  const I = {
    poulet:      ['Filet de poulet', 'viande', 120, 23, 1000, 11.5],
    dinde:       ['Escalope de dinde', 'viande', 110, 24, 500, 6.2],
    boeuf:       ['Bœuf haché 5 %', 'viande', 125, 21, 500, 6.9],
    blancdinde:  ['Blanc de dinde (tranches)', 'viande', 105, 21, 160, 2.3],
    // porc : utilisé seulement si « Porc » est coché dans Courses
    jambon:      ['Jambon blanc dégraissé', 'viande', 110, 21, 240, 3.2],
    porcfilet:   ['Filet mignon de porc', 'viande', 120, 22, 500, 7.9],
    lardons:     ['Lardons allumettes', 'viande', 250, 15, 200, 2.3],
    saumon:      ['Pavés de saumon', 'poisson', 200, 20, 250, 5.5],
    cabillaud:   ['Cabillaud surgelé', 'poisson', 80, 18, 600, 6.5],
    crevettes:   ['Crevettes surgelées', 'poisson', 80, 18, 400, 6.0],
    thon:        ['Thon au naturel (égoutté)', 'poisson', 110, 25, 224, 2.8],
    oeufs:       ['Œufs', 'frais', 145, 12.5, 720, 3.6, null, 60],
    skyr:        ['Skyr nature', 'frais', 62, 10.5, 450, 1.9],
    fromblanc:   ['Fromage blanc 0 %', 'frais', 47, 7.5, 1000, 2.2],
    cottage:     ['Cottage cheese', 'frais', 100, 11, 200, 1.4],
    lait:        ['Lait demi-écrémé', 'frais', 46, 3.3, 1000, 1.05],
    emmental:    ['Emmental râpé', 'frais', 380, 28, 200, 2.3],
    feta:        ['Feta', 'frais', 260, 17, 200, 2.2],
    mozza:       ['Mozzarella', 'frais', 250, 18, 125, 0.9],
    creme:       ['Crème légère 15 %', 'frais', 170, 2.8, 200, 1.1],
    tofu:        ['Tofu nature', 'frais', 120, 13, 400, 2.8],
    riz:         ['Riz basmati', 'epicerie', 355, 8, 1000, 2.2],
    pates:       ['Pâtes complètes', 'epicerie', 350, 13, 500, 1.2],
    avoine:      ['Flocons d\'avoine', 'epicerie', 370, 13, 1000, 1.6],
    semoule:     ['Semoule', 'epicerie', 360, 12, 1000, 1.6],
    quinoa:      ['Quinoa', 'epicerie', 360, 14, 500, 3.2],
    lentilles:   ['Lentilles corail', 'epicerie', 340, 24, 500, 1.9],
    poischiches: ['Pois chiches (conserve)', 'epicerie', 120, 7, 265, 0.85],
    haricotsr:   ['Haricots rouges (conserve)', 'epicerie', 105, 8, 250, 0.8],
    coulis:      ['Coulis de tomate', 'epicerie', 35, 1.5, 500, 0.9],
    coco:        ['Lait de coco light', 'epicerie', 110, 1, 400, 1.6],
    huile:       ['Huile d\'olive', 'epicerie', 900, 0, 1000, 9.0],
    soja:        ['Sauce soja', 'epicerie', 60, 6, 250, 1.4],
    pb:          ['Beurre de cacahuète', 'epicerie', 600, 25, 350, 2.8],
    amandes:     ['Amandes', 'epicerie', 600, 21, 200, 2.6],
    miel:        ['Miel', 'epicerie', 320, 0.4, 375, 3.5],
    chocolat:    ['Chocolat noir 70 %', 'epicerie', 580, 8, 200, 1.9],
    galettes:    ['Galettes de riz', 'epicerie', 380, 8, 130, 1.2],
    pain:        ['Pain complet', 'epicerie', 250, 9, 500, 1.8],
    tortillas:   ['Tortillas de blé', 'epicerie', 300, 8, 320, 1.7],
    brocoli:     ['Brocoli surgelé', 'surgele', 30, 3, 1000, 2.2],
    hverts:      ['Haricots verts surgelés', 'surgele', 30, 2, 1000, 2.0],
    epinards:    ['Épinards surgelés', 'surgele', 25, 3, 1000, 2.0],
    poelee:      ['Poêlée de légumes surgelée', 'surgele', 40, 2, 1000, 2.3],
    fruitsrouges:['Fruits rouges surgelés', 'surgele', 45, 1, 500, 3.0],
    pdt:         ['Pommes de terre', 'legumes', 77, 2, 2500, 3.0, 'en:potatoes'],
    patatedouce: ['Patate douce', 'legumes', 86, 1.6, 1000, 2.8, 'en:sweet-potatoes'],
    courgette:   ['Courgettes', 'legumes', 17, 1.2, 1000, 2.5, 'en:zucchinis'],
    tomate:      ['Tomates', 'legumes', 18, 0.9, 1000, 2.8, 'en:tomatoes'],
    concombre:   ['Concombre', 'legumes', 15, 0.7, 300, 0.9, 'en:cucumbers'],
    carotte:     ['Carottes', 'legumes', 41, 0.9, 1000, 1.3, 'en:carrots'],
    oignon:      ['Oignons', 'legumes', 40, 1.1, 1000, 1.6, 'en:onions'],
    ail:         ['Ail', 'legumes', 130, 6, 250, 1.5, 'en:garlic'],
    poivron:     ['Poivrons', 'legumes', 30, 1, 500, 2.4, 'en:bell-peppers'],
    salade:      ['Salade', 'legumes', 15, 1.3, 300, 1.0, 'en:lettuces'],
    champignons: ['Champignons de Paris', 'legumes', 22, 3, 250, 1.5, 'en:mushrooms'],
    avocat:      ['Avocat', 'legumes', 160, 2, 200, 1.0, 'en:avocados'],
    citron:      ['Citrons', 'legumes', 30, 1, 500, 2.0, 'en:lemons'],
    banane:      ['Bananes', 'legumes', 90, 1.1, 1000, 1.9, 'en:bananas'],
    pomme:       ['Pommes', 'legumes', 52, 0.3, 1000, 2.3, 'en:apples']
  };
  const ingredients = {};
  for (const [id, a] of Object.entries(I)) {
    ingredients[id] = { id, name: a[0], rayon: a[1], kcal: a[2], prot: a[3], pack: a[4], price: a[5], cat: a[6] || null, piece: a[7] || null };
  }

  const rayons = {
    viande: 'Viandes', poisson: 'Poissons', frais: 'Frais & crèmerie', epicerie: 'Épicerie',
    surgele: 'Surgelés', legumes: 'Fruits & légumes'
  };

  // Indice de prix estimé par enseigne (1 = moyenne). Repère approximatif, pas une mesure.
  const stores = [
    { id: 'lidl', name: 'Lidl', match: ['lidl'], factor: 0.93, color: '#3b82f6' },
    { id: 'aldi', name: 'Aldi', match: ['aldi'], factor: 0.92, color: '#22d3ee' },
    { id: 'leclerc', name: 'Leclerc', match: ['leclerc'], factor: 0.95, color: '#f97316' },
    { id: 'auchan', name: 'Auchan', match: ['auchan'], factor: 0.99, color: '#ef4444' },
    { id: 'intermarche', name: 'Intermarché', match: ['intermarch'], factor: 1.0, color: '#e11d48' },
    { id: 'carrefour', name: 'Carrefour', match: ['carrefour'], factor: 1.03, color: '#2563eb' }
  ];

  // Recettes pour 1 portion. meal: pdj | collation | repas. level: rapide | simple | elabore
  const R = [
    ['porridge', 'Porridge banane & beurre de cacahuète', 'pdj', 'rapide', 5, { avoine: 60, lait: 200, banane: 100, pb: 15 },
      ['Fais chauffer le lait et l\'avoine 3 min en remuant.', 'Ajoute la banane en rondelles et le beurre de cacahuète.']],
    ['skyrbowl', 'Skyr, fruits rouges & avoine', 'pdj', 'rapide', 3, { skyr: 250, fruitsrouges: 100, avoine: 30, miel: 10 },
      ['Mets le skyr dans un bol.', 'Ajoute les fruits rouges (décongelés 1 min au micro-ondes), l\'avoine et le miel.']],
    ['omelettepain', 'Omelette 3 œufs & pain complet', 'pdj', 'rapide', 10, { oeufs: 180, pain: 60, tomate: 100 },
      ['Bats les œufs avec sel et poivre.', 'Cuis à la poêle antiadhésive 3–4 min.', 'Sers avec le pain et la tomate en tranches.']],
    ['tartinescottage', 'Tartines cottage & blanc de dinde', 'pdj', 'rapide', 5, { pain: 80, cottage: 100, blancdinde: 60 },
      ['Toaste le pain.', 'Tartine le cottage cheese et ajoute le blanc de dinde, poivre.']],
    ['pancakes', 'Pancakes protéinés à l\'avoine', 'pdj', 'simple', 15, { avoine: 60, oeufs: 120, fromblanc: 100, banane: 80, fruitsrouges: 50 },
      ['Mixe l\'avoine, les œufs, le fromage blanc et la banane.', 'Cuis des petits pancakes 2 min de chaque côté à la poêle.', 'Sers avec les fruits rouges.']],
    ['overnight', 'Overnight oats skyr & pomme', 'pdj', 'rapide', 5, { avoine: 50, skyr: 150, lait: 100, pomme: 120 },
      ['La veille : mélange l\'avoine, le skyr et le lait dans un pot.', 'Le matin : ajoute la pomme râpée et un peu de cannelle.']],

    ['fbamandes', 'Fromage blanc, amandes & miel', 'collation', 'rapide', 2, { fromblanc: 250, amandes: 15, miel: 10 },
      ['Mélange le tout dans un bol.']],
    ['galettesthon', 'Galettes de riz au thon & concombre', 'collation', 'rapide', 5, { galettes: 30, thon: 112, concombre: 100 },
      ['Écrase le thon avec poivre et citron si tu en as.', 'Tartine sur les galettes, concombre à côté.']],
    ['pommepb', 'Pomme & beurre de cacahuète', 'collation', 'rapide', 2, { pomme: 150, pb: 15 },
      ['Coupe la pomme en quartiers et trempe-les dans le beurre de cacahuète.']],
    ['oeufsdurs', 'Œufs durs & bâtonnets de carotte', 'collation', 'rapide', 12, { oeufs: 120, carotte: 120 },
      ['Cuis les œufs 10 min dans l\'eau bouillante, refroidis-les.', 'Coupe les carottes en bâtonnets.']],
    ['skyrchoco', 'Skyr & carrés de chocolat noir', 'collation', 'rapide', 2, { skyr: 200, chocolat: 15 },
      ['Râpe ou casse le chocolat sur le skyr.']],

    ['wrappoulet', 'Wrap poulet & crudités', 'repas', 'rapide', 15, { tortillas: 80, poulet: 120, salade: 40, tomate: 80, fromblanc: 40 },
      ['Cuis le poulet en lamelles 6–7 min à la poêle avec épices.', 'Mélange le fromage blanc avec sel, poivre et herbes pour la sauce.', 'Garnis les tortillas et roule-les.']],
    ['saladethon', 'Salade thon & pois chiches', 'repas', 'rapide', 10, { thon: 112, poischiches: 130, tomate: 100, concombre: 100, huile: 8, citron: 20 },
      ['Rince les pois chiches.', 'Coupe tomate et concombre en dés.', 'Mélange tout avec l\'huile et le jus de citron.']],
    ['patesthon', 'Pâtes complètes thon & tomate', 'repas', 'rapide', 15, { pates: 90, thon: 112, coulis: 120, emmental: 15 },
      ['Cuis les pâtes.', 'Chauffe le coulis avec le thon et des herbes.', 'Mélange et parsème d\'emmental.']],
    ['omeletteepinards', 'Omelette épinards & feta', 'repas', 'rapide', 12, { oeufs: 180, epinards: 150, feta: 30, pain: 50 },
      ['Fais revenir les épinards 3 min.', 'Ajoute les œufs battus et la feta émiettée, cuis 4 min.', 'Sers avec le pain.']],
    ['rizcabillaud', 'Cabillaud, riz & haricots verts', 'repas', 'rapide', 15, { riz: 70, cabillaud: 180, hverts: 200, huile: 5 },
      ['Cuis le riz.', 'Cuis le cabillaud et les haricots verts à la vapeur ou au micro-ondes 6–8 min.', 'Filet d\'huile, sel, poivre, citron.']],
    ['couscousexpress', 'Semoule express poulet & légumes', 'repas', 'rapide', 15, { semoule: 70, poulet: 130, poelee: 200, huile: 5 },
      ['Verse de l\'eau bouillante sur la semoule, couvre 5 min.', 'Fais sauter le poulet en dés puis la poêlée de légumes avec des épices (ras el hanout).', 'Mélange.']],
    ['quesadilla', 'Quesadilla dinde & mozzarella', 'repas', 'rapide', 12, { tortillas: 80, blancdinde: 80, mozza: 60, poivron: 80 },
      ['Garnis une tortilla de dinde, mozzarella et poivron émincé.', 'Couvre d\'une 2e tortilla et dore 3 min de chaque côté.']],

    ['pouletriz', 'Poulet, riz & brocoli', 'repas', 'simple', 25, { poulet: 150, riz: 80, brocoli: 200, huile: 8, soja: 15 },
      ['Cuis le riz.', 'Saisis le poulet en dés 8 min, ajoute la sauce soja.', 'Cuis le brocoli à la vapeur et assemble.']],
    ['boeufpatate', 'Bœuf haché, patate douce & haricots verts', 'repas', 'simple', 30, { boeuf: 150, patatedouce: 250, hverts: 150, huile: 5 },
      ['Coupe la patate douce en cubes, rôtis 25 min à 200 °C avec l\'huile.', 'Cuis le bœuf à la poêle avec paprika.', 'Cuis les haricots verts et sers.']],
    ['chili', 'Chili con carne au bœuf', 'repas', 'simple', 35, { boeuf: 130, haricotsr: 120, coulis: 150, oignon: 60, poivron: 80, riz: 60 },
      ['Fais revenir l\'oignon et le poivron, ajoute le bœuf.', 'Ajoute le coulis, les haricots, cumin et piment, mijote 20 min.', 'Sers avec le riz.']],
    ['saumonfour', 'Saumon, pommes de terre & courgettes au four', 'repas', 'simple', 30, { saumon: 125, pdt: 250, courgette: 200, huile: 5, citron: 20 },
      ['Coupe pommes de terre et courgettes, enfourne 15 min à 200 °C avec l\'huile.', 'Ajoute le saumon et cuis encore 12 min.', 'Arrose de citron.']],
    ['patespoulet', 'Pâtes poulet & champignons à la crème légère', 'repas', 'simple', 25, { pates: 80, poulet: 130, champignons: 125, creme: 50, oignon: 40 },
      ['Cuis les pâtes.', 'Fais revenir oignon, poulet puis champignons.', 'Ajoute la crème, laisse réduire 2 min et mélange avec les pâtes.']],
    ['currylentilles', 'Curry de lentilles corail & épinards', 'repas', 'simple', 30, { lentilles: 80, coco: 100, tomate: 150, oignon: 60, epinards: 100, riz: 50 },
      ['Fais revenir l\'oignon avec du curry.', 'Ajoute lentilles, tomates, lait de coco et 200 ml d\'eau, cuis 15 min.', 'Ajoute les épinards 3 min, sers avec le riz.']],
    ['dindemoutarde', 'Dinde à la moutarde, riz & carottes', 'repas', 'simple', 25, { dinde: 150, riz: 70, carotte: 150, creme: 30 },
      ['Cuis le riz et les carottes en rondelles.', 'Saisis la dinde, ajoute la crème et une cuillère de moutarde.', 'Laisse épaissir 2 min.']],
    ['shakshuka', 'Shakshuka (œufs à la tomate)', 'repas', 'simple', 25, { oeufs: 180, coulis: 200, poivron: 100, oignon: 60, pain: 60, feta: 20 },
      ['Fais revenir oignon et poivron, ajoute le coulis et du cumin, mijote 10 min.', 'Creuse des puits, casse les œufs, couvre 6–8 min.', 'Parsème de feta, sers avec le pain.']],
    ['poke', 'Poke bowl saumon', 'repas', 'simple', 20, { riz: 75, saumon: 110, avocat: 60, concombre: 100, soja: 15, carotte: 60 },
      ['Cuis le riz et laisse tiédir.', 'Cuis le saumon à la poêle puis émiette-le (ou cru si très frais).', 'Dispose riz, saumon, avocat, concombre, carotte râpée, sauce soja.']],
    ['tofusaute', 'Tofu sauté aux légumes & riz', 'repas', 'simple', 20, { tofu: 180, poelee: 250, riz: 70, soja: 15, huile: 8 },
      ['Cuis le riz.', 'Dore le tofu en cubes avec l\'huile, ajoute la poêlée de légumes.', 'Déglace à la sauce soja.']],

    ['lasagnes', 'Lasagnes bœuf & courgettes', 'repas', 'elabore', 60, { boeuf: 130, pates: 60, courgette: 200, coulis: 150, mozza: 50, oignon: 40 },
      ['Prépare une sauce : oignon, bœuf, coulis, herbes, 15 min.', 'Coupe les courgettes en fines tranches.', 'Alterne pâtes, sauce et courgettes dans un plat, mozzarella dessus.', 'Enfourne 30 min à 180 °C.']],
    ['tikka', 'Poulet tikka masala maison', 'repas', 'elabore', 45, { poulet: 160, fromblanc: 80, coulis: 120, coco: 60, oignon: 60, riz: 70, ail: 5 },
      ['Marine le poulet 15 min dans le fromage blanc avec garam masala et curcuma.', 'Fais revenir oignon et ail, ajoute le poulet, puis le coulis et le lait de coco.', 'Mijote 15 min, sers avec le riz.']],
    ['gratincabillaud', 'Gratin de cabillaud & épinards', 'repas', 'elabore', 45, { cabillaud: 180, epinards: 200, pdt: 200, creme: 50, emmental: 20 },
      ['Cuis les pommes de terre en rondelles 10 min à l\'eau.', 'Dans un plat : pommes de terre, épinards, cabillaud, crème.', 'Emmental dessus, 25 min à 200 °C.']],
    ['burger', 'Burger maison & potatoes au four', 'repas', 'elabore', 35, { boeuf: 150, pain: 80, salade: 30, tomate: 60, emmental: 20, pdt: 200, huile: 5 },
      ['Coupe les pommes de terre en quartiers, épices et huile, 30 min à 210 °C.', 'Forme un steak avec le bœuf, cuis 3 min par face.', 'Monte le burger avec salade, tomate et fromage.']],
    ['boulettes', 'Boulettes de dinde sauce tomate & pâtes', 'repas', 'elabore', 45, { dinde: 150, oeufs: 30, coulis: 150, pates: 70, oignon: 40, emmental: 10 },
      ['Mixe la dinde avec l\'œuf, sel, herbes ; forme des boulettes.', 'Dore-les puis ajoute oignon et coulis, mijote 15 min.', 'Sers sur les pâtes avec l\'emmental.']],
    ['risotto', 'Risotto crevettes & courgettes', 'repas', 'elabore', 40, { riz: 75, crevettes: 150, courgette: 150, oignon: 40, emmental: 15, huile: 5 },
      ['Fais revenir l\'oignon, nacre le riz dans l\'huile.', 'Ajoute du bouillon louche par louche pendant 18 min.', 'Ajoute courgettes et crevettes les 6 dernières minutes, puis l\'emmental.']],
    ['tartinesjambon', 'Tartines fromage blanc & jambon', 'pdj', 'rapide', 5, { pain: 80, fromblanc: 80, jambon: 80, tomate: 80 },
      ['Toaste le pain.', 'Tartine le fromage blanc (sel, poivre, ciboulette), ajoute le jambon et la tomate.']],
    ['roulejambon', 'Roulés jambon & cottage', 'collation', 'rapide', 3, { jambon: 60, cottage: 100 },
      ['Étale le cottage sur les tranches de jambon et roule-les.']],
    ['porcmoutarde', 'Filet mignon moutarde, haricots verts & riz', 'repas', 'simple', 30, { porcfilet: 150, riz: 70, hverts: 200, creme: 30 },
      ['Coupe le filet mignon en médaillons, dore-les 4 min par face.', 'Ajoute la crème et 1 c. à café de moutarde, laisse réduire 3 min.', 'Sers avec le riz et les haricots verts.']],
    ['pateslardons', 'Pâtes complètes, lardons & champignons', 'repas', 'rapide', 20, { pates: 80, lardons: 50, champignons: 150, oeufs: 60, emmental: 10 },
      ['Cuis les pâtes.', 'Fais dorer lardons et champignons sans matière grasse.', 'Hors du feu, mélange avec l\'œuf battu et l\'emmental.']],
    ['tajine', 'Tajine de poulet, légumes & semoule', 'repas', 'elabore', 60, { poulet: 150, carotte: 120, courgette: 120, oignon: 60, poischiches: 80, semoule: 60, huile: 5 },
      ['Fais dorer le poulet et l\'oignon avec ras el hanout.', 'Ajoute carottes, courgettes, pois chiches et 200 ml d\'eau, couvre 40 min.', 'Sers avec la semoule.']]
  ];

  const recipes = R.map(([id, name, meal, level, time, ing, steps]) => {
    let kcal = 0, prot = 0, cost = 0;
    for (const [k, g] of Object.entries(ing)) {
      const x = ingredients[k];
      kcal += x.kcal * g / 100; prot += x.prot * g / 100; cost += x.price * g / x.pack;
    }
    const pork = ['jambon', 'porcfilet', 'lardons'].some(k => k in ing);
    return { id, name, meal, level, time, ing, steps, kcal: Math.round(kcal), prot: Math.round(prot), cost, pork };
  });

  return { ingredients, rayons, stores, recipes };
})();
