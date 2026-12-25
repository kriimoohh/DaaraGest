// Parcours dans un vrai navigateur, sur la base jetable uniquement : FR, arabe RTL, thème sombre, mobile.
//   node parcours.cjs <site> <api> <dossier des captures>
const fs = require('fs'), path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('Playwright absent : npm i --no-save --prefix /tmp/pw playwright && NODE_PATH=/tmp/pw/node_modules'); process.exit(2); }
const [SITE, API, DOSSIER] = process.argv.slice(2);
if (![SITE, API].every(u => /^(localhost|127\.0\.0\.1)$/.test(new URL(u).hostname))) { console.error('Refusé : ce parcours écrit des données, il ne tourne que sur localhost.'); process.exit(2); }
fs.mkdirSync(DOSSIER, { recursive: true });

const PUBLIQUES = ['/', '/login', '/scanner', '/famille/connexion', '/eleve/connexion', '/portail/lien-inconnu'];
const DIRECTION = ['/dashboard', '/eleves', '/classes', '/notes', '/bulletins', '/absences', '/emploi-du-temps', '/cahier-texte', '/pointage', '/messagerie', '/rapports'];
const VARIANTES = [
  { nom: 'fr', langue: 'fr', theme: 'light', taille: [1280, 850] },
  { nom: 'ar-rtl', langue: 'ar', theme: 'light', taille: [1280, 850] },
  { nom: 'sombre', langue: 'fr', theme: 'dark', taille: [1280, 850] },
  { nom: 'mobile', langue: 'fr', theme: 'light', taille: [390, 844] },
  { nom: 'mobile-ar', langue: 'ar', theme: 'dark', taille: [390, 844] },
];
// Défauts déjà connus : affichés en fin de parcours, sans le faire échouer. Retirer la ligne quand c'est corrigé ;
// n'en ajouter une qu'après avoir compris la cause.
const CONNUS = [
  [/HTTP 403 GET \/api\/v1\/parametres(\/notes)?$/, "réglages réservés à l'admin mais demandés par tous : les autres rôles gardent les valeurs par défaut (note sur 20, 3 périodes)"],
  [/\/finances : HTTP 403 GET \/api\/v1\/classes$/, "l'agent de scolarité ne peut pas lire les classes : filtre par classe vide dans Finances"],
  [/\/scanner : HTTP 401 GET \/api\/v1\/pointage\/scans-jour$/, 'la borne sans session demande la liste des scans, réservée aux comptes connectés'],
  [/^public-mobile \/ : défilement horizontal/, "accueil : la barre du haut dépasse de l'écran, bouton « Se connecter » coupé"],
];
const problemes = [], connus = new Map(); let pages = 0;
const noter = (ou, quoi) => { const c = CONNUS.find(([m]) => m.test(`${ou} : ${quoi}`)); if (c) { connus.set(c[1], (connus.get(c[1]) ?? 0) + 1); return; } problemes.push(`${ou} : ${quoi}`); console.log(`    ✗ ${ou} : ${quoi}`); };

async function ouvrir(nav, taille) {
  const mobile = taille[0] < 500;
  const ctx = await nav.newContext({ viewport: { width: taille[0], height: taille[1] }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: Number(process.env.ECHELLE || 1), locale: 'fr-FR', serviceWorkers: 'block' });
  return { ctx, page: await ctx.newPage() };
}

function surveiller(page) {
  const err = [], trace = [];
  page.on('framenavigated', f => trace.push(new URL(f.url()).pathname));
  page.on('pageerror', e => err.push(`exception ${e.message.slice(0, 160)}`));
  // Les polices viennent de Google : leur absence hors ligne n'est pas une erreur de l'application.
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|fonts\.g/.test(m.text())) err.push(`console ${m.text().slice(0, 160)}`); });
  page.on('response', r => { if (r.url().startsWith(API) && r.status() >= 400) err.push(`HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  return { err, trace };
}

// Ouvre les pages d'une même session dans 4 onglets à la fois.
async function visiter(o, urls, v, attendus) {
  const file = [...urls];
  await Promise.all([1, 2, 3, 4].map(async () => { for (let u; (u = file.shift());) { const page = await o.ctx.newPage(); await controler(page, u, v, attendus?.(u)); await page.close(); } }));
}

async function controler(page, url, v, attendus = []) {
  const ou = `${v.nom} ${url}`, { err, trace } = surveiller(page); pages++;
  await page.goto(SITE + url); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(150);
  const e = await page.evaluate(() => {
    const d = document.documentElement, texte = document.body.innerText.trim();
    const lum = c => { const m = c.match(/[\d.]+/g).map(Number); return m.length > 3 && m[3] === 0 ? 255 : (m[0] + m[1] + m[2]) / 3; };
    return { chemin: location.pathname, dir: d.dir || 'ltr', theme: d.dataset.theme, fond: lum(getComputedStyle(document.body).backgroundColor), deborde: d.scrollWidth - d.clientWidth, texte: texte.length,
      cles: [...new Set(texte.split('\n').map(s => s.trim()).filter(s => /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(s) && !/@|\.(sn|com|org|fr)$/.test(s) && s.includes('_')))].slice(0, 3) };
  });
  await page.screenshot({ path: path.join(DOSSIER, `${v.nom}${url.replace(/\W+/g, '-').replace(/-$/, '') || '-accueil'}.png`) });
  if (e.chemin !== url) noter(ou, `redirigé vers ${e.chemin} (${trace.slice(-4).join(' > ')})`);
  if (e.texte < 20) noter(ou, 'page vide');
  if (e.deborde > 1) noter(ou, `défilement horizontal de ${e.deborde}px`);
  if (e.cles.length) noter(ou, `clé de traduction affichée : ${e.cles.join(', ')}`);
  if (v.connecte && e.dir !== (v.langue === 'ar' ? 'rtl' : 'ltr')) noter(ou, `sens d'écriture ${e.dir}`);
  if (v.connecte && ((v.theme === 'dark') !== (e.theme === 'dark') || (v.theme === 'dark') !== e.fond < 110)) noter(ou, `thème ${e.theme}, luminosité du fond ${Math.round(e.fond)}`);
  [...new Set(err)].filter(x => !attendus.some(a => a.test(x))).forEach(x => noter(ou, x));
}

async function connecter(o, identifiant, mdp) {
  await o.page.goto(SITE + '/login');
  const champs = o.page.locator('input:visible'); await o.page.locator('input[type=password]').waitFor();
  await champs.nth(await champs.count() - 2).fill(identifiant); await o.page.locator('input[type=password]').fill(mdp);
  await o.page.keyboard.press('Enter');
}

(async () => {
  const nav = await chromium.launch();
  try {
    console.log('  pages publiques');
    for (const v of [{ nom: 'public', taille: [1280, 850] }, { nom: 'public-mobile', taille: [390, 844] }]) {
      const o = await ouvrir(nav, v.taille);
      await visiter(o, PUBLIQUES, v, u => (u.startsWith('/portail') ? [/HTTP 40[04]/] : []));
      await o.page.goto(SITE + '/scanner');
      if (!await o.page.evaluate(() => (document.permissionsPolicy ?? document.featurePolicy).allowsFeature('camera'))) noter(`${v.nom} /scanner`, 'caméra interdite par Permissions-Policy');
      await o.ctx.close();
    }
    console.log('  connexion refusée');
    { const o = await ouvrir(nav, [1280, 850]); await connecter(o, 'directeur', 'Mauvais-mot-de-passe1'); await o.page.waitForTimeout(800);
      if (!o.page.url().endsWith('/login') || !/incorrect/i.test(await o.page.innerText('body'))) noter('login', 'pas de message pour un mot de passe faux'); await o.ctx.close(); }
    for (const v of VARIANTES) {
      console.log(`  ${v.nom}`); v.connecte = true;
      for (const [id, mdp, liste] of [['directeur', 'Directeur123!', DIRECTION], ['caissier', 'Caissier123!', ['/finances']]]) {
        const o = await ouvrir(nav, v.taille); await connecter(o, id, mdp);
        if (!await o.page.waitForURL('**/dashboard', { timeout: 15000 }).then(() => true, () => false)) { noter(v.nom, `connexion de ${id} impossible`); await o.ctx.close(); continue; }
        // Laisser finir /auth/me : l'interrompre déconnecte l'utilisateur (Layout.tsx), défaut connu.
        await o.page.waitForLoadState('networkidle');
        const r = await o.page.evaluate(([api, corps]) => fetch(api + '/api/v1/auth/profil', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }).then(x => x.status), [API, { langue: v.langue, theme: v.theme }]);
        if (r !== 200) noter(v.nom, `réglage langue/thème : HTTP ${r}`);
        await visiter(o, liste, v);
        if (id === 'directeur') { await o.page.goto(SITE + '/finances'); await o.page.waitForLoadState('networkidle'); if (new URL(o.page.url()).pathname === '/finances') noter(v.nom, 'le directeur accède aux finances'); }
        await o.ctx.close();
      }
    }
  } finally { await nav.close(); }
  connus.forEach((n, c) => console.log(`    connu (${n}×) : ${c}`));
  console.log(`  ${pages} pages ouvertes, ${problemes.length} problème(s). Captures : ${DOSSIER}`);
  process.exit(problemes.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
