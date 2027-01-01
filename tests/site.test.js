#!/usr/bin/env node
/*
 * Agent de test du site Idiz Tech.
 * Ouvre le site dans un vrai navigateur (Chromium via Playwright) et vérifie :
 * chargement, erreurs, responsive, traductions, thème, menu mobile, liens,
 * logos clients, animations, accessibilité de base et poids des fichiers.
 *
 * Usage :  node tests/site.test.js        (depuis le dossier idiztech-site)
 * Sortie : liste PASS / FAIL, code de sortie 1 si un test échoue.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const EMAIL = 'info@idiztech.be';
const PHONE = '+32484958344';
const WIDTHS = [320, 360, 375, 390, 414, 600, 768, 820, 1024, 1280, 1440, 1920];
const LANGS = ['fr', 'nl', 'en'];

/* ---------- tiny static server ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end('not found'); }
      rsp.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(rsp);
    }).listen(0, '127.0.0.1', () => res(srv));
  });
}

/* ---------- reporting ---------- */
const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log(`  ✔ ${name}`); }
  catch (e) { results.push({ name, ok: false, err: e.message }); console.log(`  ✘ ${name}\n      → ${e.message.split('\n').join('\n        ')}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/* ---------- helpers ---------- */
async function openPage(browser, url, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, reducedMotion: opts.reducedMotion || 'no-preference', locale: opts.locale || 'fr-BE' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push('JS error: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') problems.push('console.error: ' + m.text()); });
  page.on('requestfailed', r => { if (!/fonts\.(googleapis|gstatic)\.com/.test(r.url())) problems.push('request failed: ' + r.url()); });
  page.on('response', r => { if (r.status() >= 400 && !/fonts\./.test(r.url())) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(url, { waitUntil: 'load' });
  return { ctx, page, problems };
}
// texts replay whenever they come back on screen, so show the whole page at once and wait for all of them
async function showAll(page) {
  const { width } = page.viewportSize();
  await page.setViewportSize({ width, height: await page.evaluate(() => document.documentElement.scrollHeight) });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-stream]')].every(el => el.closest('details:not([open]) > p, [hidden]') || el._state === 'done' && !el.querySelector('.caret')), null, { timeout: 30000 })
    .catch(() => { throw new Error('certains textes ne finissent jamais de s\'écrire'); });
}
function lum(rgb) {
  const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); });
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };

/* ---------- run ---------- */
(async () => {
  const srv = await serve();
  const URL = `http://127.0.0.1:${srv.address().port}/index.html`;
  const browser = await chromium.launch();
  console.log(`\nAgent de test Idiz Tech → ${URL}\n`);

  /* 1. Static checks on the source */
  console.log('Fichiers');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  await test('index.html pèse moins de 100 Ko', () => assert(html.length < 100 * 1024, `${(html.length / 1024).toFixed(0)} Ko`));
  await test('chaque logo pèse moins de 100 Ko', () => {
    const big = fs.readdirSync(path.join(ROOT, 'logos')).filter(f => fs.statSync(path.join(ROOT, 'logos', f)).size > 100 * 1024);
    assert(!big.length, 'trop lourds : ' + big.join(', '));
  });
  await test('balises de base présentes (lang, title, description, viewport, charset)', () => {
    for (const re of [/<html lang="fr"/, /<title>[^<]+<\/title>/, /<meta name="description" content="[^"]{30,}"/, /<meta name="viewport"/, /<meta charset="utf-8">/])
      assert(re.test(html), 'manquant : ' + re);
  });

  /* 2. Load + layout at every width */
  console.log('\nResponsive & erreurs');
  for (const w of WIDTHS) {
    await test(`largeur ${w}px : aucune erreur, aucun débordement horizontal, tout s'affiche`, async () => {
      const { ctx, page, problems } = await openPage(browser, URL, { viewport: { width: w, height: w < 800 ? 844 : 900 } });
      await showAll(page);
      const r = await page.evaluate(() => {
        const sw = document.documentElement.scrollWidth, cw = document.documentElement.clientWidth;
        const invisible = [...document.querySelectorAll('[data-stream]')].filter(e => !e.closest('details:not([open]) > p, [hidden]') && (e.style.opacity === '0' || !e.textContent.trim())).length;
        // elements sticking out of the viewport (the marquee and the closed mobile menu are clipped on purpose)
        const wide = [...document.querySelectorAll('body *')].filter(e => {
          if (e.closest('.logos-mq') || e.closest('.mnav')) return false;
          const b = e.getBoundingClientRect(); return b.width && (b.right > cw + 1 || b.left < -1);
        }).map(e => e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : '')).slice(0, 5);
        const carets = document.querySelectorAll('.caret').length;
        return { sw, cw, invisible, wide, carets };
      });
      await ctx.close();
      assert(!problems.length, problems.join('\n'));
      assert(r.sw <= r.cw, `scroll horizontal : ${r.sw}px > ${r.cw}px`);
      assert(!r.wide.length, 'éléments qui sortent de l\'écran : ' + r.wide.join(', '));
      assert(!r.invisible, `${r.invisible} texte(s) animé(s) vides ou cachés`);
      assert(!r.carets, `${r.carets} curseur(s) clignotant(s) restés à l'écran`);
    });
  }

  /* 3. Translations */
  console.log('\nTraductions');
  const { ctx: c0, page: p0 } = await openPage(browser, URL);
  const keysInDom = await p0.evaluate(() => [...new Set([...document.querySelectorAll('[data-i18n],[data-i18n-html]')].map(e => e.dataset.i18n || e.dataset.i18nHtml))]);
  await c0.close();
  const src = html.match(/const I18N = (\{[\s\S]*?\n {2}\});/);
  await test('le dictionnaire de traduction est lisible', () => assert(src, 'objet I18N introuvable dans index.html'));
  const I18N = src ? Function('return ' + src[1])() : {};
  await test('FR, NL et EN ont exactement les mêmes clés', () => {
    const base = Object.keys(I18N.fr || {}).sort().join();
    for (const l of LANGS) assert(I18N[l] && Object.keys(I18N[l]).sort().join() === base, `clés différentes pour ${l}`);
  });
  await test('chaque texte de la page a une traduction dans les 3 langues', () => {
    const miss = []; for (const l of LANGS) for (const k of keysInDom) if (!I18N[l] || !I18N[l][k]) miss.push(`${l}:${k}`);
    assert(!miss.length, 'manquant : ' + miss.join(', '));
  });
  await test('aucune traduction NL/EN n\'est restée identique au français (hors noms propres)', () => {
    const same = ['nav.services', 'svc.2.t', 'm.2.t', 'c.eyebrow', 'nav.clients', 'svc.eyebrow', 'nav.faq', 'faq.eyebrow'];
    const dup = []; for (const l of ['nl', 'en']) for (const k in I18N.fr) if (I18N[l][k] === I18N.fr[k] && !same.includes(k)) dup.push(`${l}:${k}`);
    assert(!dup.length, 'non traduit : ' + dup.join(', '));
  });
  for (const l of LANGS) {
    await test(`langue ${l.toUpperCase()} : toute la page bascule et reste après rechargement`, async () => {
      const { ctx, page, problems } = await openPage(browser, URL);
      await page.click(`.langs [data-lang="${l}"]`);
      await showAll(page);
      const r = await page.evaluate(l => ({
        lang: document.documentElement.lang, title: document.title,
        pressed: document.querySelector(`.langs [data-lang="${l}"]`).getAttribute('aria-pressed'),
        texts: [...document.querySelectorAll('[data-i18n]')].map(e => [e.dataset.i18n, e.textContent.trim()]),
      }), l);
      const wrong = r.texts.filter(([k, t]) => t !== I18N[l][k].trim()).map(([k]) => k);
      await page.reload(); await page.waitForTimeout(300);
      const after = await page.evaluate(() => document.documentElement.lang);
      await ctx.close();
      assert(!problems.length, problems.join('\n'));
      assert(r.lang === l, `<html lang> = ${r.lang}`);
      assert(r.title === I18N[l]['meta.title'], `titre d'onglet = ${r.title}`);
      assert(r.pressed === 'true', 'bouton de langue pas marqué actif');
      assert(!wrong.length, 'textes incorrects : ' + wrong.join(', '));
      assert(after === l, `langue perdue après rechargement (${after})`);
    });
  }
  await test('changer de langue pendant qu\'un texte s\'écrit donne le bon texte final', async () => {
    const { ctx, page } = await openPage(browser, URL);
    await page.waitForFunction(() => document.querySelector('[data-i18n="hero.a"] .tok'));
    await page.click('.langs [data-lang="nl"]');
    await page.waitForTimeout(2500);
    const t = await page.evaluate(() => document.querySelector('[data-i18n="hero.a"]').textContent.trim());
    await ctx.close();
    assert(t === I18N.nl['hero.a'], 'texte final : ' + t.slice(0, 60));
  });
  await test('la langue du navigateur est utilisée à la première visite (nl-BE → NL)', async () => {
    const { ctx, page } = await openPage(browser, URL, { locale: 'nl-BE' });
    const l = await page.evaluate(() => document.documentElement.lang); await ctx.close();
    assert(l === 'nl', 'langue = ' + l);
  });

  /* 4. Theme */
  console.log('\nThème clair / sombre');
  await test('le site démarre en clair, bascule en sombre et retient le choix', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = await bg();
    await page.click('#theme-btn'); await page.waitForTimeout(600);
    const dark = await bg(), attr = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.reload(); await page.waitForTimeout(600);
    const kept = await page.evaluate(() => document.documentElement.dataset.theme);
    await ctx.close();
    assert(lum(light) > 0.8, 'fond clair attendu, obtenu ' + light);
    assert(attr === 'dark' && lum(dark) < 0.05, 'fond sombre attendu, obtenu ' + dark);
    assert(kept === 'dark', 'thème perdu après rechargement');
  });
  for (const theme of ['dark', 'light']) {
    await test(`contraste lisible en mode ${theme === 'dark' ? 'sombre' : 'clair'} (texte ≥ 7:1, texte secondaire ≥ 4.5:1)`, async () => {
      const { ctx, page } = await openPage(browser, URL);
      if (theme === 'dark') { await page.click('#theme-btn'); await page.waitForTimeout(600); }
      const c = await page.evaluate(() => { const s = getComputedStyle(document.body); const m = getComputedStyle(document.querySelector('.svc p')); return [s.backgroundColor, s.color, m.color]; });
      await ctx.close();
      assert(contrast(c[0], c[1]) >= 7, `texte ${contrast(c[0], c[1]).toFixed(1)}:1`);
      assert(contrast(c[0], c[2]) >= 4.5, `texte secondaire ${contrast(c[0], c[2]).toFixed(1)}:1`);
    });
  }
  await test('en mode clair, les logos clients passent en sombre', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const f = await page.evaluate(() => getComputedStyle(document.querySelector('.logos-mq img')).filter);
    await ctx.close();
    assert(/invert\(1\)/.test(f), 'filtre = ' + f);
  });

  /* 5. Navigation */
  console.log('\nNavigation');
  await test('chaque lien interne (#…) mène à une section qui existe', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const bad = await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href')).filter(h => h.length > 1 && !document.querySelector(h)));
    await ctx.close();
    assert(!bad.length, 'liens cassés : ' + bad.join(', '));
  });
  await test('ordinateur : les liens du menu sont visibles et défilent vers leur section', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const vis = await page.isVisible('nav .bar ul a[href="#methode"]');
    await page.click('nav .bar ul a[href="#methode"]'); await page.waitForTimeout(1200);
    const top = await page.evaluate(() => document.querySelector('#methode').getBoundingClientRect().top);
    await ctx.close();
    assert(vis, 'liens du menu invisibles');
    assert(Math.abs(top) < 80, `la section n'est pas arrivée en haut (${Math.round(top)}px)`);
  });
  await test('mobile : le menu ☰ s\'ouvre, se ferme et mène à la bonne section', async () => {
    const { ctx, page } = await openPage(browser, URL, { viewport: { width: 390, height: 844 } });
    const desk = await page.isVisible('nav .bar ul');
    await page.click('#menu-btn'); await page.waitForTimeout(600);
    const open = await page.evaluate(() => [document.getElementById('menu-btn').getAttribute('aria-expanded'), document.querySelector('#mnav').getBoundingClientRect().height]);
    await page.click('#mnav a[href="#apropos"]'); await page.waitForTimeout(1200);
    const closed = await page.evaluate(() => document.getElementById('menu-btn').getAttribute('aria-expanded'));
    const top = await page.evaluate(() => document.querySelector('#apropos').getBoundingClientRect().top);
    await ctx.close();
    assert(!desk, 'les liens ordinateur sont visibles sur mobile');
    assert(open[0] === 'true' && open[1] > 150, 'le menu ne s\'ouvre pas');
    assert(closed === 'false', 'le menu ne se ferme pas après un clic');
    assert(Math.abs(top) < 80, `la section n'est pas arrivée en haut (${Math.round(top)}px)`);
  });
  await test(`contact : e-mail ${EMAIL} et téléphone ${PHONE} corrects`, async () => {
    const { ctx, page } = await openPage(browser, URL);
    const r = await page.evaluate(() => [...document.querySelectorAll('.contact a')].map(a => a.getAttribute('href')));
    await ctx.close();
    assert(r.some(h => h.startsWith('mailto:' + EMAIL)), 'lien e-mail : ' + r.join(', '));
    assert(r.includes('tel:' + PHONE), 'lien téléphone : ' + r.join(', '));
  });
  for (const l of LANGS) {
    await test(`e-mail en ${l.toUpperCase()} : objet et message pro dans la bonne langue`, async () => {
      const { ctx, page } = await openPage(browser, URL);
      await page.click(`.langs [data-lang="${l}"]`);
      const href = await page.getAttribute('#mail-link', 'href');
      await ctx.close();
      const u = new globalThis.URL(href);
      assert(u.protocol === 'mailto:' && u.pathname === EMAIL, 'adresse : ' + u.pathname);
      assert(u.searchParams.get('subject') === I18N[l]['mail.subject'], 'objet : ' + u.searchParams.get('subject'));
      assert(u.searchParams.get('body') === I18N[l]['mail.body'], 'message différent');
    });
  }
  await test('en mode clair, les boutons sont bleu roi et lisibles', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const c = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.hero .btn.solid, #top .btn.solid')); return [s.backgroundColor, s.color, getComputedStyle(document.querySelector('#tel-link')).borderColor]; });
    await ctx.close();
    const [r, g, b] = c[0].match(/\d+/g).map(Number);
    assert(b > 150 && r < 80 && g < 100, 'fond du bouton : ' + c[0]);
    assert(contrast(c[0], c[1]) >= 4.5, `texte du bouton ${contrast(c[0], c[1]).toFixed(1)}:1`);
    assert(c[2] === c[0], 'contour du bouton secondaire : ' + c[2]);
  });

  /* 6. Client logos */
  console.log('\nLogos clients');
  for (const w of [390, 1440]) {
    await test(`${w}px : les 16 logos se chargent, ne se chevauchent pas et défilent`, async () => {
      const { ctx, page, problems } = await openPage(browser, URL, { viewport: { width: w, height: 900 } });
      await page.evaluate(() => document.querySelector('#clients').scrollIntoView());
      await page.waitForTimeout(800);
      const r = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll('.logos-mq img')];
        const broken = imgs.filter(i => !i.complete || !i.naturalWidth).map(i => i.getAttribute('src'));
        const rects = [...document.querySelectorAll('.logos-mq .grp')[0].querySelectorAll('img')].map(i => i.getBoundingClientRect());
        const overlaps = rects.slice(1).filter((b, k) => b.left - rects[k].right < 40).length;
        const squished = imgs.filter(i => Math.abs(i.getBoundingClientRect().width / i.getBoundingClientRect().height - i.naturalWidth / i.naturalHeight) > 0.05).length;
        return { n: imgs.length, broken, overlaps, squished, x: document.querySelector('.logos-mq .track').getBoundingClientRect().left };
      });
      await page.waitForTimeout(1000);
      const x2 = await page.evaluate(() => document.querySelector('.logos-mq .track').getBoundingClientRect().left);
      await ctx.close();
      assert(!problems.length, problems.join('\n'));
      assert(r.n === 16, `${r.n} logos au lieu de 16`);
      assert(!r.broken.length, 'logos cassés : ' + r.broken.join(', '));
      assert(!r.overlaps, `${r.overlaps} logo(s) trop proches (< 40px)`);
      assert(!r.squished, `${r.squished} logo(s) déformés`);
      assert(x2 < r.x, 'la bande de logos ne défile pas');
    });
  }
  await test('chaque logo a un texte alternatif (ou est marqué décoratif)', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const r = await page.evaluate(() => [...document.querySelectorAll('img')].filter(i => !i.hasAttribute('alt')).length);
    await ctx.close();
    assert(!r, `${r} image(s) sans alt`);
  });

  /* 7. Animations */
  console.log('\nAnimations');
  await test('le texte s\'écrit par petits groupes de mots au scroll, avec le curseur, puis il disparaît', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const n = await page.evaluate(() => document.querySelectorAll('[data-stream]').length);
    const sel = '[data-i18n="svc.1.d"]';
    await page.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), sel);
    await page.waitForFunction(s => document.querySelector(s + ' .tok'), sel, { timeout: 4000 });
    const read = () => page.evaluate(s => { const e = document.querySelector(s); return [!!e.querySelector('.caret'), e.textContent.trim()]; }, sel);
    const mid = await read();
    await page.waitForTimeout(2500);
    const end = await read();
    await ctx.close();
    assert(n === 30, `${n} textes animés au lieu de 30`);
    assert(mid[0], 'pas de curseur pendant l\'écriture');
    assert(mid[1].length < I18N.fr['svc.1.d'].length, 'le texte était déjà complet (pas d\'effet)');
    assert(!end[0], 'le curseur reste affiché');
    assert(end[1] === I18N.fr['svc.1.d'], 'texte final différent');
  });
  await test('accueil : la question s\'écrit d\'abord (< 1 s), puis la réponse est générée, le tout en moins de 5 s', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const t0 = Date.now();
    await page.waitForFunction(() => { const e = document.querySelector('[data-i18n="hero.q"]'); return e._state === 'streaming' && e.textContent; }, null, { timeout: 3000 });
    const start = Date.now() - t0;
    const early = await page.evaluate(() => document.querySelectorAll('[data-i18n="hero.a"] .tok').length);
    await page.waitForFunction(() => document.querySelector('[data-i18n="hero.a"] .tok'), null, { timeout: 4000 });
    const q = await page.textContent('[data-i18n="hero.q"]');
    await page.waitForFunction(t => { const e = document.querySelector('[data-i18n="hero.a"]'); return !e.querySelector('.caret') && e.textContent === t; }, I18N.fr['hero.a'], { timeout: 8000 });
    const total = Date.now() - t0;
    await ctx.close();
    assert(start < 1000, `démarre trop tard : ${start} ms`);
    assert(!early, 'la réponse commence avant la question');
    assert(q === I18N.fr['hero.q'], 'question incomplète quand la réponse commence : ' + q);
    assert(total < 5000, `trop lent : ${total} ms`);
  });
  await test('quand on revient sur un texte, il se génère à nouveau (accueil et sections)', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const go = s => page.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), s);
    const state = (s, v) => page.waitForFunction(([s, v]) => document.querySelector(s)._state === v, [s, v], { timeout: 8000 });
    for (const s of ['[data-i18n="hero.q"]', '[data-i18n="hero.a"]', '[data-i18n="m.1.d"]']) {
      for (let k = 0; k < 2; k++) { await go(s); await state(s, 'streaming'); await state(s, 'done'); await go('footer'); await state(s, 'pending'); }
    }
    await ctx.close();
  });
  await test('« réduire les animations » : tout le texte est visible tout de suite', async () => {
    const { ctx, page } = await openPage(browser, URL, { reducedMotion: 'reduce' });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({
      hidden: [...document.querySelectorAll('[data-stream]')].filter(e => e.style.opacity === '0' || !e.textContent.trim()).length,
      toks: document.querySelectorAll('.tok').length,
    }));
    await ctx.close();
    assert(!r.hidden && !r.toks, JSON.stringify(r));
  });

  /* 8. Accessibility basics */
  console.log('\nAccessibilité');
  await test('un seul titre H1 et des titres dans l\'ordre', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const hs = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4')].map(h => +h.tagName[1]));
    await ctx.close();
    assert(hs.filter(h => h === 1).length === 1, 'nombre de H1 : ' + hs.filter(h => h === 1).length);
    const jumps = hs.slice(1).filter((h, i) => h > hs[i] + 1);
    assert(!jumps.length, 'saut de niveau de titre : ' + hs.join(' '));
  });
  await test('chaque bouton et lien a un nom lisible par un lecteur d\'écran', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const bad = await page.evaluate(() => [...document.querySelectorAll('a,button')].filter(e => !(e.getAttribute('aria-label') || e.textContent.trim())).map(e => e.outerHTML.slice(0, 60)));
    await ctx.close();
    assert(!bad.length, bad.join('\n'));
  });
  await test('navigation au clavier : le focus est visible', async () => {
    const { ctx, page } = await openPage(browser, URL);
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    const o = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [document.activeElement.tagName, s.outlineStyle, s.outlineWidth]; });
    await ctx.close();
    assert(o[1] !== 'none' && o[2] !== '0px', 'pas de contour de focus sur ' + o[0]);
  });
  await test('zones cliquables d\'au moins 32px sur mobile', async () => {
    const { ctx, page } = await openPage(browser, URL, { viewport: { width: 375, height: 812 } });
    const small = await page.evaluate(() => [...document.querySelectorAll('nav button, .scroll-hint, .contact a')].filter(e => { const b = e.getBoundingClientRect(); return b.width && (b.width < 32 || b.height < 26); }).map(e => e.textContent.trim() || e.getAttribute('aria-label')));
    await ctx.close();
    assert(!small.length, 'trop petits : ' + small.join(', '));
  });

  /* 9. Custom 404 page */
  console.log('\nPage 404');
  for (const l of LANGS) {
    await test(`page 404 en ${l.toUpperCase()} : logo, texte traduit, lien vers l'accueil, sans mention Netlify`, async () => {
      const { ctx, page, problems } = await openPage(browser, URL.replace('index.html', '404.html'), { locale: { fr: 'fr-BE', nl: 'nl-BE', en: 'en-GB' }[l] });
      await page.waitForTimeout(300);
      const r = await page.evaluate(() => ({ lang: document.documentElement.lang, img: document.querySelector('img').naturalWidth, href: document.querySelector('a.btn').getAttribute('href'), txt: document.body.innerText }));
      await ctx.close();
      assert(!problems.length, problems.join('\n'));
      assert(r.lang === l, 'langue : ' + r.lang);
      assert(r.img > 0, 'logo non chargé');
      assert(r.href === '/', 'lien accueil : ' + r.href);
      assert(!/netlify/i.test(r.txt), 'mention Netlify visible');
    });
  }

  /* 10. FAQ */
  console.log('\nFAQ');
  await test('la FAQ a 6 questions qui s\'ouvrent et se ferment au clic', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const n = await page.locator('#faq details').count();
    await page.locator('#faq summary').first().scrollIntoViewIfNeeded();
    await page.locator('#faq summary').first().click();
    const open = await page.evaluate(() => document.querySelector('#faq details').open);
    const visible = await page.isVisible('#faq details p');
    await page.locator('#faq summary').first().click();
    const closed = await page.evaluate(() => !document.querySelector('#faq details').open);
    await ctx.close();
    assert(n === 6, `${n} questions`);
    assert(open && visible, 'la réponse ne s\'affiche pas');
    assert(closed, 'la question ne se referme pas');
  });

  await test('FAQ : la question s\'écrit, la réponse se génère à l\'ouverture, et recommence à chaque réouverture', async () => {
    const { ctx, page } = await openPage(browser, URL);
    const q = '[data-i18n="faq.1.q"]', a = '[data-i18n="faq.1.a"]';
    const state = (s, v) => page.waitForFunction(([s, v]) => document.querySelector(s)._state === v, [s, v], { timeout: 10000 });
    await page.evaluate(() => document.querySelector('.faq').scrollIntoView({ block: 'center' }));
    await state(q, 'streaming'); await state(q, 'done');
    for (let k = 0; k < 2; k++) {
      await page.click('#faq summary');
      await page.waitForSelector(a + ' .tok'); await state(a, 'done'); await page.waitForTimeout(500);
      const txt = await page.textContent(a);
      assert(txt === I18N.fr['faq.1.a'], 'réponse finale : ' + txt);
      await page.click('#faq summary'); await state(a, 'pending');
    }
    await ctx.close();
  });

  /* 10b. Guided request */
  console.log('\nDemande de devis');
  for (const l of LANGS) {
    await test(`${l.toUpperCase()} : trois réponses donnent un e-mail complet dans la bonne langue`, async () => {
      const { ctx, page, problems } = await openPage(browser, URL);
      await page.click(`.langs [data-lang="${l}"]`);
      const shown = () => page.evaluate(() => [...document.querySelectorAll('.turn')].filter(t => !t.hidden).length);
      assert(await shown() === 1, 'une seule question au départ');
      await page.click('[data-step="1"][data-v="2"]'); assert(await shown() === 2, 'question 2 absente');
      await page.click('[data-step="2"][data-v="1"]'); assert(await shown() === 3, 'question 3 absente');
      await page.click('[data-step="3"][data-v="2"]'); assert(await shown() === 4, 'message absent');
      await page.click('[data-step="1"][data-v="5"]'); // changing an answer updates the message
      const r = await page.evaluate(() => [document.querySelector('#brief-send').href, document.querySelector('#brief-text').textContent]);
      await ctx.close();
      const u = new globalThis.URL(r[0]), d = I18N[l], body = u.searchParams.get('body');
      assert(!problems.length, problems.join('\n'));
      assert(u.pathname === EMAIL && body === r[1], 'e-mail différent du message affiché');
      assert(u.searchParams.get('subject').includes(d['svc.5.t']), 'objet : ' + u.searchParams.get('subject'));
      for (const k of ['svc.5.t', 'b.2.1', 'b.3.2']) assert(body.includes(d[k]), 'manque : ' + d[k]);
    });
  }
  await test('cliquer sur un besoin (accueil ou services) mène à la demande, déjà remplie', async () => {
    const { ctx, page } = await openPage(browser, URL);
    for (const [sel, v] of [['.chat [data-need="5"]', '5'], ['.ask[data-need="3"]', '3']]) {
      await page.click(sel); await page.waitForTimeout(1200);
      const r = await page.evaluate(() => [Math.round(document.querySelector('#brief').getBoundingClientRect().top), document.querySelector('[data-step="1"][aria-pressed="true"]').dataset.v, document.querySelectorAll('.turn')[1].hidden]);
      assert(r[0] >= 70 && r[0] < 300 && r[1] === v && !r[2], sel + ' → ' + JSON.stringify(r));
    }
    await ctx.close();
  });
  await test('mobile : la barre « devis » apparaît après l\'accueil et disparaît au contact', async () => {
    const { ctx, page } = await openPage(browser, URL, { viewport: { width: 390, height: 844 } });
    const on = async s => { await page.evaluate(s => document.querySelector(s).scrollIntoView(), s); await page.waitForTimeout(500); return page.isVisible('#bar-m'); };
    const r = [await on('#top'), await on('#methode'), await on('#contact')];
    await ctx.close();
    assert(r.join() === 'false,true,false', r.join());
  });

  /* 11. Legal pages */
  console.log('\nPages légales');
  for (const f of ['mentions-legales.html', 'confidentialite.html']) {
    for (const [l, loc] of [['fr', 'fr-BE'], ['nl', 'nl-BE'], ['en', 'en-GB']]) {
      await test(`${f} en ${l.toUpperCase()} : se charge, bonne langue, coordonnées et retour au site`, async () => {
        const { ctx, page, problems } = await openPage(browser, URL.replace('index.html', f), { locale: loc });
        const r = await page.evaluate(() => {
          const a = document.querySelector('article:not([hidden])');
          return { lang: document.documentElement.lang, shown: document.querySelectorAll('article:not([hidden])').length, artLang: a && a.lang,
                   txt: a ? a.innerText : '', title: document.title, back: document.querySelector('.back').getAttribute('href'),
                   sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
        });
        await ctx.close();
        assert(!problems.length, problems.join('\n'));
        assert(r.lang === l && r.shown === 1 && r.artLang === l, `langue affichée : ${r.artLang} (${r.shown} bloc(s))`);
        assert(r.txt.includes('info@idiztech.be') && r.txt.includes('0772.379.227'), 'e-mail ou numéro d\'entreprise manquant');
        assert(/Idiz Tech$/.test(r.title), 'titre : ' + r.title);
        assert(r.back === './', 'lien retour : ' + r.back);
        assert(r.sw <= r.cw, 'débordement horizontal');
      });
    }
  }
  await test('le pied de page mène aux 2 pages légales, et elles se renvoient l\'une à l\'autre', async () => {
    const { ctx, page } = await openPage(browser, URL);
    await page.click('footer a[href="mentions-legales.html"]');
    await page.waitForLoadState('load');
    const t1 = await page.evaluate(() => document.querySelector('h1').textContent);
    await page.click('footer a[href="confidentialite.html"]');
    await page.waitForLoadState('load');
    const t2 = await page.evaluate(() => document.querySelector('article:not([hidden]) h1').textContent);
    await ctx.close();
    assert(/Mentions légales/.test(t1), 'page 1 : ' + t1);
    assert(/confidentialité/i.test(t2), 'page 2 : ' + t2);
  });
  await test('les liens légaux s\'affichent bien dans le pied de page (pas ailleurs)', async () => {
    const { ctx, page } = await openPage(browser, URL);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(400);
    const r = await page.evaluate(() => { const f = document.querySelector('footer').getBoundingClientRect(); return [...document.querySelectorAll('footer .legal a')].map(a => { const b = a.getBoundingClientRect(); return b.top >= f.top && b.bottom <= f.bottom + 1 && getComputedStyle(a.parentElement).position === 'static'; }); });
    await ctx.close();
    assert(r.length === 2 && r.every(Boolean), 'liens mal placés : ' + JSON.stringify(r));
  });
  await test('changer de langue sur une page légale est retenu sur le site', async () => {
    const { ctx, page } = await openPage(browser, URL.replace('index.html', 'confidentialite.html'));
    await page.click('.langs [data-lang="nl"]');
    const t = await page.evaluate(() => document.querySelector('article:not([hidden]) h1').textContent);
    await page.goto(URL); await page.waitForTimeout(300);
    const l = await page.evaluate(() => document.documentElement.lang);
    await ctx.close();
    assert(t === 'Privacybeleid', 'titre NL : ' + t);
    assert(l === 'nl', 'langue sur le site : ' + l);
  });

  /* 12. SEO */
  console.log('\nRéférencement');
  await test('fiche entreprise Google (JSON-LD) valide avec e-mail, téléphone et adresse', async () => {
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert(m, 'JSON-LD absent');
    const d = JSON.parse(m[1]);
    assert(d.email === EMAIL && d.telephone === PHONE && d.address && d.address.postalCode === '1190', JSON.stringify(d).slice(0, 120));
  });
  await test('image de partage (Open Graph) 1200×630 présente', () => {
    assert(/property="og:image" content="https:\/\/www\.idiztech\.be\/og-image\.png"/.test(html), 'balise og:image absente');
    const b = fs.readFileSync(path.join(ROOT, 'og-image.png'));
    assert(b.readUInt32BE(16) === 1200 && b.readUInt32BE(20) === 630, `taille ${b.readUInt32BE(16)}×${b.readUInt32BE(20)}`);
  });
  await test('robots.txt et sitemap.xml présents, et chaque page du sitemap existe', () => {
    const robots = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
    assert(/Sitemap: https:\/\/www\.idiztech\.be\/sitemap\.xml/.test(robots), 'robots.txt sans sitemap');
    const urls = [...fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8').matchAll(/<loc>https:\/\/www\.idiztech\.be\/([^<]*)<\/loc>/g)].map(m => m[1] || 'index.html');
    const missing = urls.filter(u => !fs.existsSync(path.join(ROOT, u)));
    assert(urls.length >= 3 && !missing.length, 'pages manquantes : ' + missing.join(', '));
  });

  /* ---------- summary ---------- */
  await browser.close(); srv.close();
  const fail = results.filter(r => !r.ok);
  console.log(`\n${results.length - fail.length}/${results.length} tests réussis` + (fail.length ? ` — ${fail.length} échec(s) :\n` + fail.map(f => '  • ' + f.name).join('\n') : ' ✔'));
  process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
