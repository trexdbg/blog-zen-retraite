import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { articleContentWithToc, canonicalizeInternalArticleLinks, cleanArticleContent, hasAmazonAffiliateLinks, keyTakeaways, relatedArticles, relatedArticlesBlock, structuredDate } from "../scripts/build.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (file, args, options) => new Promise((resolve, reject) => execFile(file, args, options, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr })));

test("structured dates make Actions timestamps explicitly UTC while preserving offsets", () => {
  assert.equal(structuredDate("2026-10-04T07:56:44"), "2026-10-04T07:56:44Z");
  assert.equal(structuredDate("2026-10-04T09:56:44+02:00"), "2026-10-04T09:56:44+02:00");
  assert.equal(structuredDate("2026-10-04"), "2026-10-04");
  assert.equal(structuredDate("2026-99-99T07:56:44"), null);
  assert.equal(structuredDate("2026-02-30T07:56:44"), null);
  assert.equal(structuredDate("October 5, 2026"), null);
  assert.equal(structuredDate("2026-10-04T07:56:44+25:00"), null);
});

test("related articles require a shared topic inside the same family", () => {
  const article = { id: "photos", theme: "numerique_pratique", subtheme: "gestion des photos", title: "Sauvegarder ses photos" };
  const candidates = [
    { id: "photo-albums", theme: "numerique_pratique", subtheme: "albums photos", title: "Classer ses photos de famille", created_at: "2026-10-03T10:00:00Z" },
    { id: "lecture", theme: "numerique_pratique", subtheme: "lecture optique", title: "Lire confortablement sur écran", created_at: "2026-10-04T10:00:00Z" },
    { id: "photos", theme: "numerique_pratique", subtheme: "gestion des photos", title: "Sauvegarder ses photos", created_at: "2026-10-05T10:00:00Z" },
    { id: "other", theme: "maison", subtheme: "photos", title: "Cadres photos", created_at: "2026-10-05T10:00:00Z" },
  ];
  assert.deepEqual(relatedArticles(article, candidates).map((item) => item.id), ["photo-albums"]);
});

test("related article links use their canonical trailing-slash URL", () => {
  const article = { id: "photos", theme: "numerique_pratique", subtheme: "gestion des photos", title: "Sauvegarder ses photos" };
  const candidate = { id: "photo-albums", theme: "numerique_pratique", subtheme: "albums photos", title: "Classer ses photos", created_at: "2026-10-03T10:00:00Z" };
  const html = relatedArticlesBlock(article, [candidate]);
  assert.match(html, /href='\/articles\/photo-albums\/'/);
  assert.doesNotMatch(html, /index\.html/);
});

test("internal links to superseded guides point to the canonical page without self-loops", () => {
  const old = { id: "old", title: "Version ancienne", superseded_by: "new" };
  const current = { id: "new", title: "Guide à jour" };
  const another = { id: "another", title: "Guide connexe" };
  const source = '<p><a href="/articles/old/">Voir ce guide</a> et <a href="/articles/another/">Autre guide</a>.</p>';
  const own = canonicalizeInternalArticleLinks(source, current, [old, current, another]);
  assert.match(own, /<p>Voir ce guide et <a href="\/articles\/another\/">Autre guide<\/a>\.<\/p>/);
  assert.doesNotMatch(own, /href="\/articles\/new\//);

  const thirdParty = canonicalizeInternalArticleLinks(
    '<p><a class="guide" href="/articles/old/index.html">Lire la version ancienne</a></p>',
    another,
    [old, current, another]
  );
  assert.match(thirdParty, /href="\/articles\/new\/"/);
  assert.doesNotMatch(thirdParty, /old\/index\.html/);
  assert.equal(canonicalizeInternalArticleLinks('<p><a href="https://example.org/">Externe</a></p>', current, [old, current]), '<p><a href="https://example.org/">Externe</a></p>');
});

test("generic retirement terms alone do not create a related link", () => {
  const article = { id: "budget", theme: "finances", subtheme: "budget", title: "Conseils simples pour la retraite en 2026" };
  const candidate = { id: "comfort", theme: "finances", subtheme: "confort", title: "Nos idées pour les seniors et leur vie après la retraite en 2026", created_at: "2026-10-04T10:00:00Z" };
  assert.deepEqual(relatedArticles(article, [candidate]), []);
});

test("key takeaways only render valid editorial metadata", () => {
  assert.deepEqual(keyTakeaways({ key_takeaways: ["Première idée.", "Deuxième idée."] }), ["Première idée.", "Deuxième idée."]);
  assert.deepEqual(keyTakeaways({ key_takeaways: ["Une seule idée."] }), []);
  assert.deepEqual(keyTakeaways({ key_takeaways: ["Une idée.", 42] }), []);
});

test("table of contents only annotates h2 headings with collision-proof anchors", () => {
  const content = '<p><a href="#existing">Lien conservé</a></p><h2 id="existing">Déjà présent</h2><h2>Choisir son matériel</h2><h2>Choisir son matériel</h2>';
  const rendered = articleContentWithToc(content);
  assert.match(rendered.toc, /article-toc/);
  assert.match(rendered.html, /href="#existing"/);
  assert.match(rendered.html, /<h2 id="existing">Déjà présent<\/h2>/);
  assert.match(rendered.html, /id="choisir-son-materiel"/);
  assert.match(rendered.html, /id="choisir-son-materiel-1"/);
  assert.match(rendered.toc, /href="#choisir-son-materiel-1"/);
  assert.equal(articleContentWithToc("<h2>Un</h2><h2>Deux</h2>").toc, "");
});

test("content cleanup preserves Amazon URLs while deduplicating the disclosure", () => {
  const input = '<aside class="affiliate-disclosure"><p><strong>Information d’affiliation :</strong> En tant que Partenaire Amazon, je réalise un bénéfice sur les achats remplissant les conditions requises.</p></aside><p><a href="https://www.amazon.fr/dp/B081VJ79QZ?tag=zenretraite11-21" rel="nofollow sponsored">Disque dur (lien affilié)</a></p>';
  const cleaned = cleanArticleContent(input);
  assert.doesNotMatch(cleaned, /Partenaire Amazon/);
  assert.doesNotMatch(cleaned, /\(lien affilié\)/);
  assert.match(cleaned, /https:\/\/www\.amazon\.fr\/dp\/B081VJ79QZ\?tag=zenretraite11-21/);
  assert.match(cleaned, /rel="nofollow sponsored noopener noreferrer"/);
});

test("affiliate notices only accompany a real Amazon link", () => {
  assert.equal(hasAmazonAffiliateLinks('<a href="https://www.amazon.fr/dp/B081VJ79QZ?tag=zenretraite11-21">Produit</a>'), true);
  assert.equal(hasAmazonAffiliateLinks('<a href="https://www.cybermalveillance.gouv.fr/">Conseils</a>'), false);
  assert.equal(hasAmazonAffiliateLinks('Aucun produit à acheter.'), false);
});


test("approved Amazon links remain stable, marked and annotated next to the link", () => {
  const url = "https://www.amazon.fr/dp/B081VJ79QZ?tag=zenretraite11-21";
  const input = '<p><a href="' + url + '">Voir le disque</a></p>';
  const cleaned = cleanArticleContent(input);
  assert.match(cleaned, /data-affiliate="amazon"/);
  assert.match(cleaned, /class="affiliate-label"> \(lien rémunéré\)<\/span>/);
  assert.equal((cleaned.match(/class="affiliate-label"/g) || []).length, 1);
  assert.equal(cleanArticleContent(cleaned), cleaned, "un second passage ne doit pas dupliquer la mention");
  assert.ok(cleaned.includes('href="' + url + '"'));
});

test("analytics only reports explicitly approved affiliate anchors after consent", async () => {
  const analytics = await readFile(path.join(rootDir, "analytics-consent.js"), "utf8");
  assert.match(analytics, /anchor\.dataset\.affiliate !== "amazon"/);
  assert.match(analytics, /affiliate_placement: anchor\.closest/);
  assert.match(analytics, /\.product-recommendation/, "le suivi doit reconnaître les encadrés réellement rendus");
  assert.doesNotMatch(analytics, /product_id:|asin:|affiliate_url:/);
});

test("Amazon affiliate links receive sponsored metadata without losing their original target", () => {
  const input = '<p><a class="product" href="https://www.amazon.fr/dp/B08YB2CT3C?tag=zenretraite11-21&amp;language=fr_FR">Une prise connectée</a></p>';
  const cleaned = cleanArticleContent(input);
  assert.match(cleaned, /rel="sponsored nofollow noopener noreferrer"/);
  assert.match(cleaned, /class="product"/);
  assert.match(cleaned, /B08YB2CT3C\?tag=zenretraite11-21&amp;language=fr_FR/);
  assert.equal((cleanArticleContent(cleaned).match(/\bsponsored\b/g) || []).length, 1);
  assert.equal(hasAmazonAffiliateLinks(cleaned), true);
});

test("Amazon links without a tracking ID never trigger an affiliate disclosure", () => {
  const input = '<a href="https://www.amazon.fr/dp/B08YB2CT3C">Prise non affiliée</a>';
  assert.equal(hasAmazonAffiliateLinks(input), false);
  assert.equal(cleanArticleContent(input), "Prise non affiliée");
  assert.equal(hasAmazonAffiliateLinks('<a href="https://www.amazon.fr/dp/B08YB2CT3C?tag=zenretraite11-21">Prise affiliée</a>'), true);
});

test("legacy unreviewed commercial links become plain text and never trigger disclosures", () => {
  const bad = '<p>Exemple : <a class="legacy" href="https://www.amazon.fr/Marque-Mystere/dp/B0CST2J4KC?tag=zenretraite11-21" target="_blank">kit non vérifié</a>.</p>';
  const cleaned = cleanArticleContent(bad);
  assert.equal(cleaned, "<p>Exemple : kit non vérifié.</p>");
  assert.equal(hasAmazonAffiliateLinks(cleaned), false);
  assert.equal(hasAmazonAffiliateLinks(bad), false);
  const wrongTag = '<a href="https://www.amazon.fr/dp/B081VJ79QZ?tag=unknown-21">Disque</a>';
  assert.equal(cleanArticleContent(wrongTag), "Disque");
  assert.equal(hasAmazonAffiliateLinks(wrongTag), false);
  const outdatedFormat = '<a href="https://www.amazon.fr/Nom-Produit/dp/B081VJ79QZ?tag=zenretraite11-21">Disque</a>';
  assert.equal(cleanArticleContent(outdatedFormat), "Disque");
});

test("approved affiliate snapshot is unique, time-bounded and tied to the agent's reviewed products", async () => {
  const snapshot = JSON.parse(await readFile(path.join(rootDir, "data/affiliate-approved-products.json"), "utf8"));
  assert.ok(snapshot.products.length >= 44, "le catalogue historique ne doit pas disparaître silencieusement");
  assert.ok(snapshot.products.some(p => p.id === "murdoku-original-tome-1-fr" && p.asin === "2226516689"), "la référence Murdoku validée doit être présente");
  assert.equal(snapshot.affiliate_tag, "zenretraite11-21");
  assert.equal(new Set(snapshot.products.map((p) => p.asin)).size, snapshot.products.length);
  for (const product of snapshot.products) {
    assert.match(product.asin, /^[A-Z0-9]{10}$/);
    assert.match(product.expires_at, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("source article revisions preserve practical advice without forcing affiliate offers", async () => {
  const home = JSON.parse(await readFile(path.join(rootDir, "data/articles/2025-11-20_18-46_technologie-confort-autonomie_maison-connect-e-sant.json"), "utf8"));
  assert.match(home.content, /amazon\.fr\/dp\/B08YB2CT3C\?tag=zenretraite11-21/);
  assert.match(home.content, /Wi-Fi 2,4 GHz/);
  assert.match(home.content, /fiche fabricant/);
  const identity = JSON.parse(await readFile(path.join(rootDir, "data/articles/2026-10-16_21-27_identite-numerique_ordinateur-ecran-securite.json"), "utf8"));
  assert.match(identity.content, /Y010004/);
  assert.match(identity.content, /aide\.franceconnect\.gouv\.fr/);
  assert.doesNotMatch(identity.content, /amazon\.fr|impossible d.annuler ou de modifier/);
});

test("legacy kitchen and garden content is now aligned with the product and topic", async () => {
  const kitchen = JSON.parse(await readFile(path.join(rootDir, "data/articles/2025-10-30_15-16_cuisine-saine-et-appareils-lectrom-nagers_cuisine-saine-appareils.json"), "utf8"));
  const garden = JSON.parse(await readFile(path.join(rootDir, "data/articles/2025-10-30_17-06_jardinage-adapt_jardinage-outils-seniors.json"), "utf8"));
  assert.match(kitchen.content, /amazon\.fr\/dp\/B0000DAQ46\?tag=zenretraite11-21/);
  assert.doesNotMatch(kitchen.content, /GUHAOOL|B0CST2J4KC/);
  assert.match(garden.content, /amazon\.fr\/dp\/B08NK879ZD\?tag=zenretraite11-21/);
  assert.doesNotMatch(garden.content, /BLOSTM|B0CYLW9Q6C/);
  for (const item of [kitchen, garden]) {
    assert.ok(item.content.includes("pas") && item.content.length > 2500);
    assert.ok(item.sources.length >= 2);
    assert.ok(structuredDate(item.updated_at) >= "2026-10-23");
  }
});

test("static build preserves every archived article and adds the about page to the sitemap", async () => {
  await run(process.execPath, ["scripts/build.js"], { cwd: rootDir });
  const articlesDir = path.join(rootDir, "data", "articles");
  const articleFiles = (await readdir(articlesDir)).filter((file) => file.endsWith(".json") && file !== "index.json");
  const records = await Promise.all(articleFiles.map(async (file) => JSON.parse(await readFile(path.join(articlesDir, file), "utf8"))));
  const articleIds = new Set(records.map((record) => record.id));
  const supersededIds = new Set(records.filter((record) => articleIds.has(record.superseded_by)).map((record) => record.id));
  const publishedIds = new Set([...articleIds].filter((id) => !supersededIds.has(id)));
  const homeIds = new Set(JSON.parse(await readFile(path.join(articlesDir, "index.json"), "utf8")).filter((id) => publishedIds.has(id)));
  const expectedArchiveIds = new Set([...publishedIds].filter((id) => !homeIds.has(id)));
  const [archive, sitemap] = await Promise.all([
    readFile(path.join(rootDir, "dist", "archive.html"), "utf8"),
    readFile(path.join(rootDir, "dist", "sitemap.xml"), "utf8"),
  ]);
  const home = await readFile(path.join(rootDir, "dist", "index.html"), "utf8");
  assert.match(home, /id="equipment-title"/);
  for (const id of [
    "2025-12-02_20-46_technologie-autonomie_num-rique-connexion-cran",
    "2025-10-30_15-16_cuisine-saine-et-appareils-lectrom-nagers_cuisine-saine-appareils",
    "2025-12-02_18-50_am-nagement-int-rieur-lecture_lecture-confort-maison",
    "2025-11-03_06-49_jardinage-urbain-et-ergonomique_jardinage-urbain-facile"
  ]) {
    assert.ok(home.includes('href="/articles/' + id + '/"'));
    assert.ok(publishedIds.has(id));
  }

  const archiveData = archive.match(/<script id="zr-archive-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(archiveData);
  const archiveEntries = JSON.parse(archiveData[1]).entries;
  assert.deepEqual(new Set(archiveEntries.map((entry) => entry.id)), expectedArchiveIds);
  const homeData = home.match(/<script id="zr-home-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(homeData);
  const homeArticles = JSON.parse(homeData[1]).articles;
  assert.deepEqual(new Set(homeArticles.map((entry) => entry.id)), publishedIds);
  for (const [id, scene] of [
    ["2025-12-04_11-33_musique-et-sant-cognitive_musique-esprit-bien-tre", "musique"],
    ["2025-12-02_18-50_am-nagement-int-rieur-lecture_lecture-confort-maison", "lecture"],
    ["2025-12-01_06-52_loisirs-convivialit-stimulation-cognitive_jeux-esprit-amis", "jeux"],
    ["2025-12-05_18-43_maison-nature-bien-tre_plantes-int-rieur-air", "jardin-interieur"],
    ["2025-12-06_20-41_entrepreneuriat-et-activit-s-r-mun-ratrices_passion-projet-revenu", "projets"],
  ]) {
    assert.equal(records.find(article => article.id === id)?.image, `https://zen-retraite.fr/assets/images/editorial-${scene}.svg`);
  }

  const artworkByArticle = new Map([
    ["2026-10-15_13-42_cartographie-et-promenade_carte-carte-sentier", "cartes"],
    ["2026-10-17_18-40_applications-mobiles-et-vie-priv-e_smartphone-applications-mobiles", "confidentialite"],
    ["2025-11-15_20-39_cuisine-conomique-et-anti-inflation_cuisine-conomie-plaisir", "cuisine"],
    ["2025-11-11_18-43_habitat-alternatif-minimalisme_maison-libert-nature", "tiny-house"],
    ["2025-11-20_18-46_technologie-confort-autonomie_maison-connect-e-sant", "maison-connectee"],
    ["2025-10-30_14-35_jardinage-urbain-pour-seniors_balcon-fleuri-urbain", "jardin"],
    ["2025-11-05_15-00_d-coration-int-rieure-et-confort_int-rieur-cosy-automne", "salon"],
  ]);
  for (const [id, visual] of artworkByArticle) {
    const article = records.find((record) => record.id === id);
    assert.ok(article, "missing corrected article " + id);
    assert.equal(article.image, `https://zen-retraite.fr/assets/images/editorial-${visual}.svg`);
    assert.ok(article.image_alt, "corrected article must have alt text");
  }
  assert.ok(homeArticles.every((entry) => typeof entry.image === "string" && /^(https?:\/\/|\/)/.test(entry.image)), "all published articles need a valid image reference");
  assert.ok(homeArticles.every((entry) => typeof entry.fallback_image === "string" && entry.fallback_image.endsWith(".svg")), "a locally hosted illustration must back up every article");
  for (const entry of homeArticles.filter((entry) => entry.image.includes("/assets/images/editorial-"))) {
    const file = path.join(rootDir, "assets", "images", path.basename(new URL(entry.image, "https://zen-retraite.fr").pathname));
    assert.match(await readFile(file, "utf8"), /^<svg /, `missing illustration for ${entry.id}`);
  }
  // Tous les guides restent accessibles par la recherche, mais l'accueil
  // sans filtre ne met plus en avant les thèmes généralistes hors niche.
  assert.ok(homeArticles.some((entry) => entry.homepage_focus === false), "le fonds hors spécialités reste accessible");
  assert.ok(homeArticles.some((entry) => entry.homepage_focus === true), "les deux spécialités sont représentées");
  const legacyPlantGuide = homeArticles.find((entry) => entry.id === "2025-12-05_18-43_maison-nature-bien-tre_plantes-int-rieur-air");
  assert.equal(legacyPlantGuide?.homepage_focus, false, "un guide généraliste sur les plantes ne doit plus être choisi par défaut");
  assert.equal(homeArticles.find((entry) => entry.id === "2025-12-01_11-33_am-nagement-logement-senior_maison-autonomie-confort")?.homepage_focus, true);
  assert.equal(homeArticles.find((entry) => entry.id === "2026-10-04_07-56_gestion-des-photos_photos-souvenirs-famille")?.homepage_focus, true);
  const latestIds = [...homeArticles]
    .filter((entry) => entry.homepage_focus === true)
    .sort((left, right) => new Date(right.created_at).getTime() - new Date(left.created_at).getTime())
    .slice(0, 6)
    .map((entry) => entry.id);
  const visibleCardIds = [...home.matchAll(/<article class="card" data-article-id="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(visibleCardIds, latestIds);
  assert.match(home, /guides de nos spécialités affichés/);
  assert.match(home, /id="search-input"/);
  assert.match(home, /id="load-more"/);
  assert.match(home, /archive\.html\?theme=/);
  for (const entry of [...homeArticles, ...archiveEntries]) {
    assert.equal(entry.url, `/articles/${encodeURIComponent(entry.id)}/`);
  }
  for (const entry of homeArticles.filter((entry) => visibleCardIds.includes(entry.id))) {
    assert.ok(home.includes(`href="/articles/${encodeURIComponent(entry.id)}/"`));
  }
  for (const entry of archiveEntries) {
    assert.ok(archive.includes(`href="/articles/${encodeURIComponent(entry.id)}/"`));
  }
  const legacyArticleHref = /href=['\"][^'\"]*(?:\/articles\/[^'\"]+|(?:\.\.\/)+[A-Za-z0-9_%~-]+)\/index\.html/;
  assert.doesNotMatch(home, legacyArticleHref);
  assert.doesNotMatch(archive, legacyArticleHref);
  const sitemapLocs = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]));
  assert.equal(sitemapLocs.size, publishedIds.size + 5);
  assert.doesNotMatch(sitemap, /<(?:changefreq|priority)>/, "Google ignore les anciens faux signaux de fréquence et de priorité");
  assert.doesNotMatch(sitemap, /<loc>[^<]*\/index\.html<\/loc>/, "les URL canoniques du sitemap ne doivent pas finir par index.html");
  const kwhId = "2025-11-29_11-29_conomies-nergie-maison_nergie-maison-conomies";
  const energySource = records.find((record) => record.id === kwhId);
  assert.equal(energySource.updated_at, "2026-11-17");
  const kwhHtml = await readFile(path.join(rootDir, "dist", "articles", kwhId, "index.html"), "utf8");
  assert.match(kwhHtml, /id="comparer-kwh"/);
  assert.match(kwhHtml, /620 − 570 = 50 kWh/);
  assert.match(sitemap, new RegExp("<loc>https://zen-retraite\\.fr/articles/" + kwhId + "/</loc>\\s*<lastmod>2026-11-17</lastmod>"));
  assert.match(sitemap, /https:\/\/zen-retraite\.fr\/a-propos\.html/);
  for (const file of ["guides-numerique.html", "maison-pratique.html"]) {
    const url = "https://zen-retraite.fr/" + file;
    assert.ok(sitemapLocs.has(url), "missing topical hub in sitemap: " + file);
    const hubHtml = await readFile(path.join(rootDir, "dist", file), "utf8");
    assert.match(hubHtml, new RegExp('<link rel="canonical" href="' + url.replaceAll(".", "\\.") + '"'));
    assert.match(hubHtml, /"@type":"CollectionPage"/);
    assert.match(hubHtml, /"@type":"ItemList"/);
    assert.doesNotMatch(hubHtml, /{{[A-Z_]+}}/);
    assert.match(home, new RegExp('href="./' + file.replaceAll(".", "\\.") + '"'));
  }
  const digitalHub = await readFile(path.join(rootDir, "dist", "guides-numerique.html"), "utf8");
  assert.match(digitalHub, /Sécuriser son réseau|sécurité de son Wi-Fi|sécurité de son Wi-Fi/i);
  const housingHub = await readFile(path.join(rootDir, "dist", "maison-pratique.html"), "utf8");
  assert.match(housingHub, /Adapter son logement/);

  for (const id of publishedIds) assert.ok(sitemapLocs.has(`https://zen-retraite.fr/articles/${id}/`), `missing article URL: ${id}`);
  for (const id of supersededIds) assert.ok(!sitemapLocs.has(`https://zen-retraite.fr/articles/${id}/`));
  assert.match(sitemap, /<loc>https:\/\/zen-retraite\.fr\/a-propos\.html<\/loc>\s*<lastmod>2026-10-21<\/lastmod>/);
  const photoId = "2026-10-04_07-56_gestion-des-photos_photos-souvenirs-famille";
  const source = JSON.parse(await readFile(path.join(articlesDir, `${photoId}.json`), "utf8"));
  const article = await readFile(path.join(rootDir, "dist", "articles", photoId, "index.html"), "utf8");
  assert.doesNotMatch(article, legacyArticleHref);
  assert.match(article, /<img[^>]*loading="eager" fetchpriority="high" decoding="async"[^>]*>/, "l'image éditoriale principale ne doit pas être chargée en lazy");
  assert.match(home, /loading="lazy"/, "les images des cartes hors écran restent en lazy loading");
  const articleData = article.match(/<script id="zr-article-data" type="application\/json">([\s\S]*?)<\/script>/);
  assert.ok(articleData);
  assert.equal(JSON.parse(articleData[1]).url, `/articles/${photoId}/`);
  const clientScript = await readFile(path.join(rootDir, "script.js"), "utf8");
  assert.doesNotMatch(clientScript, /\/articles\/[^`"']*\/index\.html/);
  assert.match(clientScript, /function articlePath\(id\)/);
  assert.match(clientScript, /article\.homepage_focus === false/, "le filtrage dynamique respecte aussi la spécialisation");
  const jsonLd = article.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(jsonLd);
  assert.equal(JSON.parse(jsonLd[1]).datePublished, structuredDate(source.created_at));
  assert.equal(JSON.parse(jsonLd[1]).dateModified, structuredDate(source.updated_at) || structuredDate(source.created_at));
  if (structuredDate(source.updated_at)) assert.match(article, /Mis à jour le/);
  assert.equal((article.match(/En tant que Partenaire Amazon/g) || []).length, 1, "affiliate notice should appear once per article");
  assert.match(article, /<script type="application\/ld\+json">[\s\S]*?"citation":\[/);
  assert.match(article, /"@type":"BreadcrumbList"/);
  assert.match(article, /https:\/\/www\.amazon\.fr\/dp\/B081VJ79QZ/);
  const legacyId = "2025-11-20_18-46_technologie-confort-autonomie_maison-connect-e-sant";
  const legacy = await readFile(path.join(rootDir, "dist", "articles", legacyId, "index.html"), "utf8");
  assert.match(legacy, /<h2 id='key-takeaways-title'>/);
  assert.match(legacy, /"@type":"BreadcrumbList"/);
  assert.equal((legacy.match(/En tant que Partenaire Amazon/g) || []).length, 1, "tagged smart-home recommendation has exactly one disclosure");
  assert.match(legacy, /B08YB2CT3C/);
  const nonCommercialId = "2025-11-14_20-43_autonomie-num-rique_num-rique-facile-connexion";
  const nonCommercial = await readFile(path.join(rootDir, "dist", "articles", nonCommercialId, "index.html"), "utf8");
  assert.equal((nonCommercial.match(/En tant que Partenaire Amazon/g) || []).length, 1, "optional tagged charger has exactly one article-level disclosure");
  assert.match(nonCommercial, /B0B2VC6J8Q/);
  assert.match(nonCommercial, /data-affiliate="amazon"/);
  assert.equal((home.match(/En tant que Partenaire Amazon/g) || []).length, 0);
  assert.equal((archive.match(/En tant que Partenaire Amazon/g) || []).length, 0);

  const snapshot = JSON.parse(await readFile(path.join(rootDir, "data/affiliate-approved-products.json"), "utf8"));
  const approved = new Set(snapshot.products.filter((p) => p.expires_at >= new Date().toISOString().slice(0, 10)).map((p) => p.asin));
  for (const id of articleIds) {
    const generated = await readFile(path.join(rootDir, "dist", "articles", id, "index.html"), "utf8");
    const contentStart = generated.indexOf('<div class="article-body">');
    const contentEnd = generated.indexOf("</div>", contentStart);
    const content = generated.slice(contentStart, contentEnd);
    for (const match of content.matchAll(/<a\b[^>]*href=(["'])(https:\/\/(?:www\.)?amazon\.fr\/[^"']+)\1[^>]*>/gi)) {
      const link = new URL(match[2].replace(/&amp;/g, "&"));
      assert.ok(approved.has(link.pathname.match(/^\/dp\/([A-Z0-9]{10})\/?$/i)?.[1]?.toUpperCase()), "unaudited Amazon reference on " + id);
      assert.equal(link.searchParams.get("tag"), snapshot.affiliate_tag, "wrong tracking tag on " + id);
      assert.match(match[0], /\bsponsored\b/, "missing sponsored attribute on " + id);
    }
  }


  const olderId = "2026-10-07_20-07_s-curit-des-comptes-en-ligne_t-l-phone-connexion-s-curis-e";
  const newerId = "2026-10-11_20-28_s-curit-des-comptes-en-ligne_t-l-phone-connexion-s-curis-e";
  const newGuide = await readFile(path.join(rootDir, "dist", "articles", newerId, "index.html"), "utf8");
  assert.ok(!newGuide.includes(`href="/articles/${olderId}/"`), "a guide cannot link back to its own superseded version");
  const olderHtml = await readFile(path.join(rootDir, "dist", "articles", olderId, "index.html"), "utf8");
  assert.match(olderHtml, new RegExp('rel="canonical" href="https://zen-retraite.fr/articles/' + newerId + '/"'));
  assert.match(olderHtml, /lire le guide actualisé/);
  assert.ok(!homeArticles.some((article) => article.id === olderId));
  assert.ok(!archiveEntries.some((article) => article.id === olderId));

  const consolidation = {
    "2025-11-10_06-49_gastronomie-durable-et-anti-gaspillage_cuisine-z-ro-d-chet": "2025-11-29_06-46_gastronomie-durable-et-anti-gaspi_cuisine-durable-astuces",
    "2025-11-02_18-37_jardinage-adapt_jardin-outils-plantes": "2025-11-03_06-49_jardinage-urbain-et-ergonomique_jardinage-urbain-facile",
    "2025-10-30_22-07_maison-confort-s-curit_maison-confort-s-curit": "2025-12-01_11-33_am-nagement-logement-senior_maison-autonomie-confort",
    "2025-11-01_18-37_maison-jardin-nature_maison-nergie-hiver": "2025-11-29_11-29_conomies-nergie-maison_nergie-maison-conomies",
    "2025-11-01_06-43_activit-physique-et-quipement_marche-b-tons-nature": "2025-11-06_18-46_bien-tre-et-sant-douce_marche-for-t-sport",
    "2025-10-30_21-45_bien-tre-et-sant-douce_marche-nature-saine": "2025-11-06_18-46_bien-tre-et-sant-douce_marche-for-t-sport",
    "2025-10-30_21-37_bien-tre-et-sant-douce_sport-nature-active": "2025-11-06_18-46_bien-tre-et-sant-douce_marche-for-t-sport",
    "2025-10-31_09-28_d-coration-int-rieure-automne_maison-chaleureuse-automne": "2025-11-05_15-00_d-coration-int-rieure-et-confort_int-rieur-cosy-automne",
    "2025-10-30_22-16_d-coration-int-rieure_int-rieur-chaleureux-lumi-re": "2025-11-05_15-00_d-coration-int-rieure-et-confort_int-rieur-cosy-automne",
  };
  for (const [oldId, canonicalId] of Object.entries(consolidation)) {
    const html = await readFile(path.join(rootDir, "dist", "articles", oldId, "index.html"), "utf8");
    assert.ok(html.includes('rel="canonical" href="https://zen-retraite.fr/articles/' + canonicalId + '/"'), oldId + " should canonicalize");
    assert.match(html, /lire le guide actualisé/);
    assert.ok(!sitemapLocs.has("https://zen-retraite.fr/articles/" + oldId + "/"));
    assert.ok(!homeArticles.some((entry) => entry.id === oldId));
    assert.ok(!archiveEntries.some((entry) => entry.id === oldId));
  }
  for (const articleId of [
    "2025-11-06_18-46_bien-tre-et-sant-douce_marche-for-t-sport",
    "2025-11-05_15-00_d-coration-int-rieure-et-confort_int-rieur-cosy-automne",
    "2025-12-06_06-45_finances-personnelles-et-retraite_budget-retraite-s-r-nit",
  ]) {
    const data = records.find((record) => record.id === articleId);
    assert.ok(data, "missing evergreen content: " + articleId);
    assert.ok(data.sources?.length >= 2, "must cite sources: " + articleId);
    assert.ok(data.key_takeaways?.length >= 3, "must contain takeaways: " + articleId);
    const html = await readFile(path.join(rootDir, "dist", "articles", articleId, "index.html"), "utf8");
    assert.match(html, /"@type":"BreadcrumbList"/);
    assert.match(html, /class='article-sources'/);
    assert.match(html, /Mis à jour le/);
    assert.ok(sitemapLocs.has("https://zen-retraite.fr/articles/" + articleId + "/"));
  }

  // A former autonomy guide must remain accessible but no longer compete in the sitemap.
  const oldHousingId = "2025-11-15_18-38_autonomie-domicile_maison-autonomie-confort";
  const newHousingId = "2025-12-01_11-33_am-nagement-logement-senior_maison-autonomie-confort";
  const oldHousing = await readFile(path.join(rootDir, "dist", "articles", oldHousingId, "index.html"), "utf8");
  assert.ok(oldHousing.includes('rel="canonical" href="https://zen-retraite.fr/articles/' + newHousingId + '/"'));
  assert.ok(!sitemapLocs.has("https://zen-retraite.fr/articles/" + oldHousingId + "/"));
  for (const id of [newHousingId, "2025-11-07_16-41_num-rique-vie-sociale_num-rique-connect-vie"]) {
    const source = records.find((article) => article.id === id);
    assert.ok(source?.sources?.length >= 2, "missing authoritative sources: " + id);
    assert.ok(source?.key_takeaways?.length >= 3);
    assert.ok(source?.updated_at);
    const output = await readFile(path.join(rootDir, "dist", "articles", id, "index.html"), "utf8");
    assert.match(output, /class='article-sources'/);
    assert.match(output, /Mis à jour le/);
  }

});

test("les nouvelles recommandations USB et lecture restent conditionnelles et sourcées", async () => {
  for (const [id, asin, domain] of [
    ["2025-11-17_18-45_transmission-num-rique-et-m-moire-familiale_m-moire-famille-num-rique", "B00DQGBYDC", "sandisk.com"],
    ["2025-11-05_15-00_d-coration-int-rieure-et-confort_int-rieur-cosy-automne", "B00BB99QWM", "varta-ag.com"]
  ]) {
    const a = JSON.parse(await readFile(path.join(rootDir, "data/articles", id + ".json"), "utf8"));
    assert.equal(a.updated_at, "2026-11-18");
    assert.ok(a.sources.some(source => source.url.includes(domain)));
    const output = cleanArticleContent(a.content);
    assert.ok(output.includes("/dp/" + asin + "?tag=zenretraite11-21"));
    assert.match(output, /data-affiliate="amazon"/);
    assert.equal((output.match(/class="affiliate-label"/g) || []).length, 1);
    assert.match(output, /essai physique/);
  }
});

test("le guide ordinateur présente deux options conditionnelles et retire les anciennes offres non approuvées", async () => {
  const id = "2025-12-02_20-46_technologie-autonomie_num-rique-connexion-cran";
  const a = JSON.parse(await readFile(path.join(rootDir, "data/articles", id + ".json"), "utf8"));
  assert.equal(a.updated_at, "2026-11-19");
  for (const domain of ["support.microsoft.com", "support.apple.com", "logitech.com", "tp-link.com"]) {
    assert.ok(a.sources.some(source => source.url.includes(domain)));
  }
  const output = cleanArticleContent(a.content);
  for (const asin of ["B01K7GEAFC", "B07M69276N"]) assert.ok(output.includes("/dp/" + asin + "?tag=zenretraite11-21"));
  assert.equal((output.match(/data-affiliate="amazon"/g) || []).length, 2);
  assert.equal((output.match(/class="affiliate-label"/g) || []).length, 2);
  assert.doesNotMatch(output, /B0DHXBRLDM|B0BNHJ2F6T|2822601895/);
  assert.match(output, /Ne désactivez pas la sécurité/);
  assert.match(output, /Nous n'avons pas réalisé d'essai physique/);
  const hub = await readFile(path.join(rootDir, "templates/guides-numerique.html"), "utf8");
  assert.ok(hub.includes("/articles/" + id + "/"));
});

test("le guide hiver propose un étendoir conditionnel et des précautions de ventilation", async () => {
  const id = "2025-10-31_18-45_maison-confort-s-curit_maison-confort-hiver";
  const a = JSON.parse(await readFile(path.join(rootDir, "data/articles", id + ".json"), "utf8"));
  assert.equal(a.updated_at, "2026-11-19");
  assert.ok(a.sources.some(s => s.url.includes("leifheit.fr")));
  assert.ok(a.sources.some(s => s.url.includes("agirpourlatransition.ademe.fr")));
  const output = cleanArticleContent(a.content);
  assert.ok(output.includes("/dp/B00GL9FQ4Y?tag=zenretraite11-21"));
  assert.equal((output.match(/data-affiliate="amazon"/g) || []).length, 1);
  assert.match(output, /Ne bouchez jamais les grilles/);
  assert.match(output, /Ne bloquez jamais une sortie/);
  assert.doesNotMatch(output, /couverture chauffante électrique|thermostat connecté programmable/);
  for (const old of ["2025-10-30_22-07_maison-confort-s-curit_maison-confort-s-curit", "2025-11-01_18-37_maison-jardin-nature_maison-nergie-hiver"]) {
    const legacy = JSON.parse(await readFile(path.join(rootDir, "data/articles", old + ".json"), "utf8"));
    assert.ok(legacy.superseded_by);
    assert.doesNotMatch(legacy.content, /amazon\.fr/);
  }
});

test("guides potager et lecture : deux accessoires conditionnels, sources et retrait d'anciennes offres", async () => {
  for (const [id, asin, domain] of [
    ["2025-11-03_06-49_jardinage-urbain-et-ergonomique_jardinage-urbain-facile", "B08QYNQ5Z5", "fiskars.com"],
    ["2025-12-02_18-50_am-nagement-int-rieur-lecture_lecture-confort-maison", "B004ALP532", "carson.com"]
  ]) {
    const a = JSON.parse(await readFile(path.join(rootDir, "data/articles", id + ".json"), "utf8"));
    const output = cleanArticleContent(a.content);
    assert.ok(a.sources.some(source => source.url.includes(domain)));
    assert.ok(output.includes("/dp/" + asin + "?tag=zenretraite11-21"));
    assert.equal((output.match(/data-affiliate="amazon"/g) || []).length, 1);
    assert.equal((output.match(/class="affiliate-label"/g) || []).length, 1);
    assert.match(output, /Nous n'avons pas réalisé d'essai physique/);
    assert.doesNotMatch(output, /B0D45PHH8T|B0CXSSLWP7|B0FGCX5W21/);
    const hub = await readFile(path.join(rootDir, "templates/maison-pratique.html"), "utf8");
    assert.ok(hub.includes("/articles/" + id + "/"));
  }
});

test("cuisine pratique : nouvel ouvre-boîte et essoreuse, sans achats imposés", async () => {
  const kitchen = JSON.parse(await readFile(path.join(rootDir, "data/articles/2025-10-30_15-16_cuisine-saine-et-appareils-lectrom-nagers_cuisine-saine-appareils.json"), "utf8"));
  const waste = JSON.parse(await readFile(path.join(rootDir, "data/articles/2025-11-29_06-46_gastronomie-durable-et-anti-gaspi_cuisine-durable-astuces.json"), "utf8"));
  assert.match(cleanArticleContent(kitchen.content), /\/dp\/B00004OCJW\?tag=zenretraite11-21/);
  assert.match(cleanArticleContent(waste.content), /\/dp\/B000B8J4A8\?tag=zenretraite11-21/);
  assert.equal((cleanArticleContent(kitchen.content).match(/data-affiliate="amazon"/g) || []).length, 2);
  assert.equal((cleanArticleContent(waste.content).match(/data-affiliate="amazon"/g) || []).length, 1);
  assert.ok(kitchen.sources.some(s => s.url.includes("soft-handled-can-opener")));
  assert.ok(waste.sources.some(s => s.url.includes("leifheit.fr")));
  assert.ok(waste.sources.some(s => s.url.includes("agriculture.gouv.fr")));
  assert.match(waste.content, /ne désinfecte pas les aliments/);
  assert.doesNotMatch(waste.content, /B0D1KSFR1Y|B0CBSYQPTC|B075JPDT5C/);
});

test("the housing guide uses a verified official self-assessment tool and a local editorial image", async () => {
  const id = "2025-12-01_11-33_am-nagement-logement-senior_maison-autonomie-confort";
  const source = JSON.parse(await readFile(path.join(rootDir, "data/articles", id + ".json"), "utf8"));
  const official = "https://www.lassuranceretraite.fr/portail-info/hors-menu/annexe/retraites/etre-bien-chez-soi-conseils.html";
  assert.equal(source.updated_at, "2026-11-24");
  assert.equal(source.image, "https://zen-retraite.fr/assets/images/editorial-maison.svg");
  assert.equal(source.image_width, 1200);
  assert.equal(source.image_height, 700);
  assert.ok(source.sources.some(item => item.url === official), "official resource must be sourced");
  assert.ok(source.content.includes('href="' + official + '"'));
  const [article, hub] = await Promise.all([
    readFile(path.join(rootDir, "dist", "articles", id, "index.html"), "utf8"),
    readFile(path.join(rootDir, "dist", "maison-pratique.html"), "utf8")
  ]);
  assert.ok(article.includes('href="' + official + '"'));
  assert.ok(hub.includes('href="' + official + '"'));
  assert.match(hub, /id="official-tool-title"/);
  assert.match(article, /<time datetime="2026-11-24">/);
  assert.match(article, /<time datetime="2025-12-01T11:32:49Z">/);
  assert.match(article, /editorial-maison\.svg/);
  assert.doesNotMatch(article, /dateTime=/);
});
