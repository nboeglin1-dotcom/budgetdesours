// Tests automatiques Solde des Ours — node:test + Playwright (Chromium préinstallé).
// Lancement : NODE_PATH=$(npm root -g) node --test "tests/*.test.js"
// Toutes les données sont fictives.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp, closeBrowser, baseData } = require('./harness');

test.after(closeBrowser);

// Dates "comme l'appli" : un <input type=date> donne AAAA-MM-JJ -> minuit UTC.
const D = (s) => new Date(s + 'T00:00:00.000Z').toISOString();
const NOW_SEPT = '2026-09-15T10:00:00+02:00';
const rule = (o) => Object.assign({ id:'r1', type:'expense', amount:15, category:'abonnements', note:'Abo test', frequency:'monthly', accountId:'main' }, o);
const tx = (o) => Object.assign({ id:Math.random().toString(36).slice(2), type:'expense', accountId:'main', note:'' }, o);

async function withApp(opts, fn){
  const app = await openApp(opts);
  try{ await fn(app); } finally { await app.close(); }
}
// Reste à dépenser des enveloppes (le lien « Mettre de côté » peut proposer moins, pour garder le coussin).
const remainingOf = (page) => page.evaluate(() => envelopeStatus(state.viewY, state.viewM).remaining);

/* ============ 1. Enveloppes « Reste à dépenser » ============ */
test.describe('Enveloppes', () => {
  test('E1 Reste à dépenser = limites − dépenses ponctuelles du mois (récurrences et mois précédent exclus)', () =>
    withApp({ now: NOW_SEPT, data: baseData({
      budgets: { alimentation:300, loisirs:100 },
      recurring: [ rule({ nextDate: D('2026-10-05') }) ],
      transactions: [
        tx({ amount:80, category:'alimentation', date:D('2026-09-03') }),
        tx({ amount:30, category:'loisirs', date:D('2026-09-10') }),
        tx({ amount:15, category:'abonnements', date:D('2026-09-05'), recurringId:'r1' }),
        tx({ amount:500, category:'alimentation', date:D('2026-08-20') }),
      ],
      rolloverEnabled:false, lastRolloverCheck:'2026-8',
    })}, async ({ page, errors }) => {
      assert.equal(await remainingOf(page), 290);
      assert.deepEqual(errors, []);
    }));

  test('E2 Report désactivé : remise à zéro au changement de mois, sans report', () =>
    withApp({ now:'2026-10-02T09:00:00+02:00', data: baseData({
      budgets:{ loisirs:100 }, rolloverEnabled:false, lastRolloverCheck:'2026-8',
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2026-09-10') }) ],
    })}, async ({ page }) => {
      const r = await page.evaluate(() => ({ roll: state.data.categoryRollover, lim: effectiveLimit('loisirs'), chk: state.data.lastRolloverCheck }));
      assert.deepEqual(r.roll, {});
      assert.equal(r.lim, 100);
      assert.equal(r.chk, '2026-9');
    }));

  test('E3 Aucun report, même sans réglage enregistré : le surplus de septembre n’est pas ajouté à octobre', () =>
    withApp({ now:'2026-10-02T09:00:00+02:00', data: baseData({
      budgets:{ loisirs:100 }, lastRolloverCheck:'2026-8', // rolloverEnabled absent -> loadData le met à false
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2026-09-10') }) ],
    })}, async ({ page }) => {
      const r = await page.evaluate(() => ({ en: state.data.rolloverEnabled, lim: effectiveLimit('loisirs') }));
      assert.equal(r.en, false);
      assert.equal(r.lim, 100);
    }));

  test('E4 Même avec rolloverEnabled:true dans une ancienne sauvegarde, la limite reste le budget de base', () =>
    withApp({ now:'2026-10-02T09:00:00+02:00', data: baseData({
      budgets:{ loisirs:100 }, rolloverEnabled:true, lastRolloverCheck:'2026-8',
      envelopeCommitted:{ '2026-8':70 },
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2026-09-10') }) ],
    })}, async ({ page }) => {
      const lim = await page.evaluate(() => effectiveLimit('loisirs'));
      assert.equal(lim, 100, 'les 70 € déjà versés sur un objectif sont reportés en plus');
    }));

  test('E5 Report désactivé : l’onglet Budgets ne doit pas afficher de report résiduel', () =>
    withApp({ now: NOW_SEPT, data: baseData({
      budgets:{ loisirs:100 }, rolloverEnabled:false, lastRolloverCheck:'2026-8',
      categoryRollover:{ loisirs:50 },
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2026-09-10') }) ],
    })}, async ({ page }) => {
      const r = await page.evaluate(() => ({ lim: effectiveLimit('loisirs'), html: renderBudgets() }));
      assert.equal(r.lim, 100);
      assert.ok(!r.html.includes('reporté des mois précédents'), 'renderBudgets additionne categoryRollover sans vérifier rolloverEnabled');
    }));
});

test.describe('Enveloppes sans report', () => {
  test('E6 Ancienne sauvegarde avec report activé et reste stocké : limite = budget de base, plus de « mis de côté » ni d’interrupteur', () =>
    withApp({ now: NOW_SEPT, data: baseData({
      budgets:{ loisirs:100 }, rolloverEnabled:true, lastRolloverCheck:'2026-7',
      categoryRollover:{ loisirs:50 },
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2026-08-10') }) ],
    })}, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ lim: effectiveLimit('loisirs'), html: renderBudgets(), chk: state.data.lastRolloverCheck, stored: state.data.categoryRollover.loisirs }));
      assert.equal(r.lim, 100);
      assert.ok(!r.html.includes('mis de côté') && !r.html.includes('reporté'));
      assert.equal(r.chk, '2026-8');
      assert.equal(r.stored, 50, 'les données enregistrées ne sont pas modifiées');
      assert.ok(!(await page.content()).includes('data-toggle-rollover'));
      assert.deepEqual(errors, []);
    }));
});

/* ============ 2. Récurrences et rapprochement ============ */
test.describe('Récurrences', () => {
  test('R1 Rattrapage : échéances passées générées avec recurringId, nextDate avancée', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring:[ rule({ nextDate: D('2026-07-05') }) ] }) }, async ({ page }) => {
      const r = await page.evaluate(() => ({
        dates: state.data.transactions.filter(t=>t.recurringId==='r1').map(t=>t.date.slice(0,10)).sort(),
        next: state.data.recurring[0].nextDate.slice(0,10) }));
      assert.deepEqual(r.dates, ['2026-07-05','2026-08-05','2026-09-05']);
      assert.equal(r.next, '2026-10-05');
    }));

  test('R2 Échéance le 31 : ne doit pas glisser définitivement au 28 après février', () =>
    withApp({ now:'2026-04-15T10:00:00+02:00', data: baseData({ recurring:[ rule({ nextDate: D('2026-01-31') }) ] }) }, async ({ page }) => {
      const r = await page.evaluate(() => ({
        dates: state.data.transactions.filter(t=>t.recurringId==='r1').map(t=>t.date.slice(0,10)).sort(),
        next: state.data.recurring[0].nextDate.slice(0,10) }));
      assert.deepEqual(r.dates, ['2026-01-31','2026-02-28','2026-03-31']);
      assert.equal(r.next, '2026-04-30');
    }));

  test('R3 Échéance ignorée (skip) : aucune transaction, exception consommée', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring:[ rule({ nextDate: D('2026-09-05'),
      exceptions:{ [String(new Date(D('2026-09-05')).getTime())]: { skip:true } } }) ] }) }, async ({ page }) => {
      const r = await page.evaluate(() => ({ n: state.data.transactions.filter(t=>t.recurringId==='r1').length, rule: state.data.recurring[0] }));
      assert.equal(r.n, 0);
      assert.equal(r.rule.nextDate.slice(0,10), '2026-10-05');
      assert.deepEqual(r.rule.exceptions, {});
    }));

  test('R4 Échéance modifiée (montant + note) : la transaction générée reprend la modification', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring:[ rule({ nextDate: D('2026-09-05'),
      exceptions:{ [String(new Date(D('2026-09-05')).getTime())]: { amount:22, note:'Abo modifié' } } }) ] }) }, async ({ page }) => {
      const t = await page.evaluate(() => state.data.transactions.find(t=>t.recurringId==='r1'));
      assert.equal(t.amount, 22);
      assert.equal(t.note, 'Abo modifié');
    }));

  test('R5 Pas de double comptage : prélèvement déjà saisi (recurringId) avant la date prévue', () =>
    withApp({ now: NOW_SEPT, data: baseData({
      recurring:[ rule({ nextDate: D('2026-09-20') }) ],
      transactions:[ tx({ amount:15, category:'abonnements', date:D('2026-09-12'), recurringId:'r1' }) ],
    })}, async ({ page }) => {
      assert.equal(await page.evaluate(() => recurringOccurrencesInMonth(2026, 8).expense), 0);
    }));

  test('R5b Sans transaction liée, l’échéance à venir est bien comptée', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring:[ rule({ nextDate: D('2026-09-20') }) ] }) }, async ({ page }) => {
      assert.equal(await page.evaluate(() => recurringOccurrencesInMonth(2026, 8).expense), 15);
    }));

  test('R6 Hebdomadaire : seules les occurrences restantes du mois sont comptées', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring:[ rule({ amount:10, frequency:'weekly', nextDate: D('2026-09-17') }) ] }) }, async ({ page }) => {
      assert.equal(await page.evaluate(() => recurringOccurrencesInMonth(2026, 8).expense), 20);
    }));

  test('R7 Échéance ignorée : plus annoncée par upcomingRecurring()', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring:[ rule({ note:'Abo ignoré', nextDate: D('2026-09-20'),
      exceptions:{ [String(new Date(D('2026-09-20')).getTime())]: { skip:true } } }) ] }) }, async ({ page }) => {
      const next = await page.evaluate(() => upcomingRecurring(365).map(x=>x.next.toISOString().slice(0,10)));
      assert.deepEqual(next, ['2026-10-20'], 'upcomingRecurring() ignore rule.exceptions');
    }));
});

/* ============ 3. Prévisions ============ */
test.describe('Prévisions', () => {
  const fcData = (extra = {}) => baseData(Object.assign({
    recurring:[ rule({ amount:50, nextDate: D('2026-09-20') }) ],
    transactions:[
      tx({ type:'income', amount:2000, category:'salaire', date:D('2026-09-01') }),
      tx({ amount:500, category:'alimentation', date:D('2026-09-03') }),
      tx({ amount:100, category:'shopping', date:D('2026-09-28') }),
    ],
    rolloverEnabled:false, lastRolloverCheck:'2026-8',
  }, extra));

  test('F1 Solde de départ = réel à date + réel futur du mois + échéances restantes', () =>
    withApp({ now: NOW_SEPT, data: fcData() }, async ({ page }) => {
      const f = await page.evaluate(() => { _forecastCache=null; const f = computeForecast(); return { s:f.startBalance, p:f.points.slice(0,3).map(p=>p.value) }; });
      assert.equal(f.s, 1350);
      assert.deepEqual(f.p, [1300, 1250, 1200]);
    }));

  test('F2 Mois passé : solde réel à la fin du mois', () =>
    withApp({ now: NOW_SEPT, data: fcData({ transactions:[
      tx({ type:'income', amount:1000, category:'salaire', date:D('2026-08-01') }),
      tx({ amount:200, category:'loisirs', date:D('2026-08-31') }),
      tx({ amount:50, category:'loisirs', date:D('2026-09-01') }),
    ]})}, async ({ page }) => {
      assert.equal(await page.evaluate(() => balanceForViewedMonth(computeForecast(), 2026, 7)), 800);
    }));

  test('F3 Virement automatique vers un objectif déduit des mois futurs', () =>
    withApp({ now: NOW_SEPT, data: fcData({
      goals:[{ id:'g1', name:'Objectif test', target:1000, current:0, accountId:'main' }],
      goalTransfers:[{ id:'gt1', goalId:'g1', amount:100, frequency:'monthly', nextDate: D('2026-10-01') }],
    })}, async ({ page }) => {
      const p = await page.evaluate(() => { _forecastCache=null; return computeForecast().points[0].value; });
      assert.equal(p, 1200);
    }));

  test('F4 Dépôt manuel sur épargne daté d’un mois futur : doit réduire le solde prévu', () =>
    withApp({ now: NOW_SEPT, data: fcData({ transactions:[
      ...fcData().transactions,
      tx({ amount:200, category:'epargne', date:D('2026-10-10') }),
    ]})}, async ({ page }) => {
      const p = await page.evaluate(() => { _forecastCache=null; return computeForecast().points[0].value; });
      assert.equal(p, 1100, 'realExpenseFC2 exclut la catégorie epargne (mais pas le mois en cours ni les virements auto)');
    }));

  test('F5 Catégories « Ancien Solde » et virements exclus des moyennes de la prévision', () =>
    withApp({ now: NOW_SEPT, data: baseData({ transactions:[
      tx({ type:'income', amount:1000, category:'salaire', date:D('2026-08-05') }),
      tx({ amount:100, category:'courses', date:D('2026-08-10') }),
      tx({ type:'income', amount:5000, category:'ln010xel', note:'Ancien Solde', date:D('2026-08-01') }),
      tx({ amount:700, category:'ygzu4bl8', note:'Ancien Solde', date:D('2026-08-02') }),
      tx({ amount:300, category:'virement', date:D('2026-08-03') }),
    ]})}, async ({ page, errors }) => {
      const f = await page.evaluate(() => { _forecastCache=null; const r = computeForecast(); return { i:r.avgIncome, e:r.avgExpense }; });
      assert.deepEqual(f, { i:1000, e:100 });
      assert.deepEqual(errors, []);
    }));
});

/* ============ 4. Export / import ============ */
test.describe('Export / import', () => {
  const exportData = () => baseData({
    budgets:{ loisirs:100 },
    transactions:[ tx({ id:'t1', amount:30, category:'loisirs', date:D('2026-09-10'), note:'Ciné' }) ],
    rolloverEnabled:false, lastRolloverCheck:'2026-8',
  });
  async function doExport(page){
    await page.evaluate(() => { state.backupModalOpen = true; rerender(); });
    await page.click('[data-export-backup]');
    await page.waitForFunction(() => window.__shared.length > 0);
    return page.evaluate(() => window.__shared[0]);
  }
  async function doImport(page, name, text){
    await page.evaluate(() => { state.backupModalOpen = true; rerender(); });
    await page.setInputFiles('#backupImportInput', { name, mimeType:'application/json', buffer: Buffer.from(text) });
    await page.waitForTimeout(300);
  }

  test('X1 Export via Web Share API : fichier JSON complet, date d’export mémorisée', () =>
    withApp({ now: NOW_SEPT, data: exportData(), shareCapture:true }, async ({ page, errors }) => {
      const f = await doExport(page);
      assert.equal(f.name, 'solde-sauvegarde-2026-09-15.json');
      const parsed = JSON.parse(f.text);
      const live = await page.evaluate(() => state.data);
      assert.deepEqual(parsed.transactions, live.transactions);
      assert.deepEqual(parsed.budgets, live.budgets);
      assert.ok(live.lastExportDate);
      assert.deepEqual(errors, []);
    }));

  test('X1 bis Le verrouillage ne part pas dans la sauvegarde ; un import garde celui de l’appareil', async () => {
    const locked = { enabled:true, pin:'a'.repeat(64), useBiometric:true, credentialId:'abc' };
    let text;
    await withApp({ now: NOW_SEPT, data: Object.assign(exportData(), { security: locked }), shareCapture:true }, async ({ page }) => {
      await page.evaluate(() => { state.locked = false; rerender(); });
      text = (await doExport(page)).text;
    });
    const parsed = JSON.parse(text);
    assert.equal('security' in parsed, false);
    assert.doesNotMatch(text, /aaaaaaaa/);
    const old = JSON.stringify(Object.assign(exportData(), { security:{ enabled:true, pin:'b'.repeat(64), useBiometric:false, credentialId:null } }));
    await withApp({ now: NOW_SEPT, data: Object.assign(baseData(), { security: locked }) }, async ({ page, errors }) => {
      await page.evaluate(() => { state.locked = false; rerender(); });
      await doImport(page, 'sauvegarde.json', old);
      const sec = await page.evaluate(() => state.data.security);
      assert.deepEqual(sec, locked);
      assert.equal(await page.evaluate(() => state.data.transactions.length), 1);
      assert.deepEqual(errors, []);
    });
  });

  test('X2 Aller-retour export → import dans une appli vierge', async () => {
    let text;
    await withApp({ now: NOW_SEPT, data: exportData(), shareCapture:true }, async ({ page }) => { text = (await doExport(page)).text; });
    await withApp({ now: NOW_SEPT, data: baseData() }, async ({ page, errors }) => {
      await doImport(page, 'sauvegarde.json', text);
      const r = await page.evaluate(() => ({ tx: state.data.transactions, stored: JSON.parse(localStorage.getItem('solde-budget-data-v1')).transactions.length }));
      assert.equal(r.tx.length, 1);
      assert.equal(r.tx[0].note, 'Ciné');
      assert.equal(r.stored, 1);
      assert.deepEqual(errors, []);
    });
  });

  test('X3 Import d’une sauvegarde ancienne/minimale : pas de plantage', () =>
    withApp({ now: NOW_SEPT, data: exportData() }, async ({ page, errors }) => {
      await doImport(page, 'ancienne.json', JSON.stringify({ transactions:[ { id:'a', type:'expense', amount:10, category:'loisirs', date:D('2026-09-02') } ] }));
      assert.deepEqual(errors, [], 'erreur JS après import : ' + errors.join(' | '));
      const html = await page.evaluate(() => document.getElementById('app').innerHTML.length);
      assert.ok(html > 1000);
    }));

  test('X4 JSON illisible : données inchangées', () =>
    withApp({ now: NOW_SEPT, data: exportData() }, async ({ page }) => {
      await doImport(page, 'casse.json', '{pas du json');
      const n = await page.evaluate(() => state.data.transactions.length);
      assert.equal(n, 1);
    }));

  test('X5 Import : montants non numériques rejetés ou convertis', () =>
    withApp({ now: NOW_SEPT, data: exportData() }, async ({ page }) => {
      await doImport(page, 'texte.json', JSON.stringify(Object.assign(exportData(), { transactions:[
        { id:'a', type:'income', amount:'100', category:'salaire', date:D('2026-09-01'), accountId:'main' },
      ]})));
      const b = await page.evaluate(() => visibleTransactions().reduce((s,t)=> s + (t.type==='income'? t.amount : -t.amount), 0)); // solde (totalBalance retirée avec le score)
      assert.ok(typeof b === 'number' && b === 100 || b === 0, 'solde obtenu : ' + JSON.stringify(b));
    }));

  test('X6 Nom du fichier exporté = date locale (export à 0h30 heure de Paris)', () =>
    withApp({ now:'2026-09-16T00:30:00+02:00', data: exportData(), shareCapture:true }, async ({ page }) => {
      const f = await doExport(page);
      assert.equal(f.name, 'solde-sauvegarde-2026-09-16.json');
    }));
});

/* ============ 5. Pastille sur l'icône : retirée le 02/10/2026 ============ */
test.describe('Pastille retirée', () => {
  const data = (extra = {}) => baseData(Object.assign({
    transactions:[
      tx({ type:'income', amount:2000, category:'salaire', date:D('2026-09-01') }),
      tx({ amount:500, category:'alimentation', date:D('2026-09-03') }),
    ],
  }, extra));

  test('B1 Au démarrage, l’ancienne pastille est effacée et aucune nouvelle n’est posée', () =>
    withApp({ now: NOW_SEPT, data: data() }, async ({ page, errors }) => {
      await page.waitForTimeout(1200);
      assert.deepEqual(await page.evaluate(() => window.__badge), [0]);
      assert.deepEqual(errors, []);
    }));

  test('B2 Nouvelle dépense : toujours aucune pastille', () =>
    withApp({ now: NOW_SEPT, data: data() }, async ({ page }) => {
      await page.evaluate(() => mutateData(d => d.transactions.unshift({ id:'n', type:'expense', amount:49.6, category:'loisirs', date:new Date().toISOString(), accountId:'main' })));
      await page.waitForTimeout(1200);
      assert.deepEqual(await page.evaluate(() => window.__badge), [0]);
    }));

  test('B3 Navigateur sans API de pastille : aucune erreur', () =>
    withApp({ now: NOW_SEPT, data: data() }, async ({ page, errors }) => {
      await page.evaluate(() => { delete navigator.clearAppBadge; clearAppBadgeOnce(); });
      assert.deepEqual(errors, []);
    }));
});

/* ============ 6. Sauvegardes et protection contre la perte de données ============ */
test.describe('Sauvegardes', () => {
  const SNAP = 'solde-autobackup-';
  const realData = () => baseData({
    transactions:[ tx({ id:'reel1', amount:42, category:'loisirs', date:D('2026-09-12'), note:'Donnée réelle' }) ],
    goals:[ { id:'g1', name:'Objectif test', target:1000, current:250, color:'#6FA287', accountId:'main' } ],
    customCategories:[ { id:'c1', type:'expense', label:'Catégorie test', color:'#8B7FD6' } ],
    recurring:[ rule({ id:'r1', nextDate:D('2026-09-25') }) ],
    accounts:[ { id:'main', name:'Compte test', color:'#D4A94F' }, { id:'b', name:'Compte B', color:'#5FB4C4' } ],
    rolloverEnabled:false, lastRolloverCheck:'2026-8',
  });
  const click = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solde-budget-data-v1')));

  test('S1 Suppression d’un objectif : « Annuler » le rétablit avec son montant épargné', () =>
    withApp({ now: NOW_SEPT, data: realData() }, async ({ page, errors }) => {
      await page.evaluate(() => { state.tab = 'goals'; rerender(); });
      await click(page, '[data-del-goal="g1"]');
      assert.equal((await stored(page)).goals.length, 0);
      await click(page, '[data-toast-undo]');
      const g = (await stored(page)).goals;
      assert.equal(g.length, 1);
      assert.equal(g[0].current, 250);
      assert.deepEqual(errors, []);
    }));

  test('S2 Suppression d’une catégorie, d’une récurrence ou d’un compte : « Annuler » disponible', async () => {
    const cases = [
      { open: () => { const c = state.data.customCategories.find(x=>x.id==='c1'); newCatFormState = { color:c.color, type:c.type, label:c.label, editingId:'c1', builtin:false }; state.manageCatOpen = true; state.categoryModalOpen = true; rerender(); }, sel:'[data-del-cat="c1"]', check: d => d.customCategories.length === 1 },
      { open: () => { state.recurringModalOpen = true; rerender(); }, sel:'[data-del-recur="r1"]', check: d => d.recurring.length === 1 },
      { open: () => { state.accountsModalOpen = true; state.editingAccountId = 'b'; rerender(); }, sel:'[data-del-account="b"]',
        check: d => d.accounts.length === 2 },
    ];
    for(const c of cases){
      await withApp({ now: NOW_SEPT, data: realData() }, async ({ page, errors }) => {
        await page.evaluate(c.open);
        const present = await page.evaluate((s) => !!document.querySelector(s), c.sel);
        assert.ok(present, 'bouton introuvable : ' + c.sel);
        await click(page, c.sel);
        assert.ok(!c.check(await stored(page)), 'suppression non effectuée : ' + c.sel);
        await click(page, '[data-toast-undo]');
        assert.ok(c.check(await stored(page)), 'annulation sans effet : ' + c.sel);
        assert.deepEqual(errors, []);
      });
    }
  });

  test('S3 Restauration d’un fichier : « Annuler » revient aux données d’avant', () =>
    withApp({ now: NOW_SEPT, data: realData() }, async ({ page, errors }) => {
      await page.evaluate(() => { state.backupModalOpen = true; rerender(); });
      const other = JSON.stringify(baseData({ transactions:[ tx({ id:'vieux', amount:1, category:'loisirs', date:D('2026-01-01') }) ] }));
      await page.setInputFiles('#backupImportInput', { name:'vieux.json', mimeType:'application/json', buffer: Buffer.from(other) });
      await page.waitForFunction(() => state.data.transactions[0] && state.data.transactions[0].id === 'vieux');
      await click(page, '[data-toast-undo]');
      assert.equal((await stored(page)).transactions[0].id, 'reel1');
      assert.equal(await page.evaluate(() => state.data.transactions[0].id), 'reel1');
      assert.deepEqual(errors, []);
    }));

  test('S4 Restauration d’un instantané ancien (champs récents absents) : complété, sans erreur, annulable', () =>
    withApp({ now: NOW_SEPT, data: realData(),
      storage: { [SNAP + '2026-09-10']: JSON.stringify({ transactions:[ tx({ id:'snap', amount:5, category:'loisirs', date:D('2026-09-09') }) ], budgets:{} }) } },
    async ({ page, errors }) => {
      await page.evaluate(() => { state.backupModalOpen = true; rerender(); });
      await click(page, '[data-restore-autobackup="2026-09-10"]');
      const d = await page.evaluate(() => state.data);
      assert.equal(d.transactions[0].id, 'snap');
      assert.ok(d.envelopeCommitted && d.dashboardSettings && Array.isArray(d.accounts) && d.accounts.length, 'données non normalisées');
      for(const t of ['dashboard','transactions','budgets','goals']) await page.evaluate((t) => { state.tab = t; rerender(); }, t);
      assert.deepEqual(errors, []);
      await page.evaluate(() => { state.tab = 'dashboard'; rerender(); });
      await click(page, '[data-toast-undo]');
      assert.equal((await stored(page)).transactions[0].id, 'reel1');
    }));

  test('S5 Données principales illisibles : le dernier instantané est rechargé (pas les données d’exemple)', () =>
    withApp({ now: NOW_SEPT, raw: '{"transactions":[{"id":', storage: {
      [SNAP + '2026-09-13']: JSON.stringify(baseData({ transactions:[ tx({ id:'avant', amount:1, category:'loisirs', date:D('2026-09-01') }) ] })),
      [SNAP + '2026-09-14']: JSON.stringify(realData()),
      [SNAP + 'last']: '2026-09-14',
    } }, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({
        ids: state.data.transactions.map(t => t.id),
        stored: JSON.parse(localStorage.getItem('solde-budget-data-v1')).transactions.map(t => t.id),
        technique: !!localStorage.getItem('solde-budget-data-v1-corrupted-backup'),
      }));
      assert.deepEqual(r.ids, ['reel1']);
      assert.deepEqual(r.stored, ['reel1']);
      assert.ok(r.technique, 'copie technique des données illisibles absente');
      assert.deepEqual(errors, []);
    }));

  test('S5b Données principales valant « null » ou contenant une transaction nulle : instantané rechargé, sans erreur', async () => {
    for(const raw of ['null', '{"transactions":[null]}']){
      await withApp({ now: NOW_SEPT, raw, storage: {
        [SNAP + '2026-09-14']: JSON.stringify(realData()),
        [SNAP + 'last']: '2026-09-14',
      } }, async ({ page, errors }) => {
        assert.deepEqual(await page.evaluate(() => state.data.transactions.map(t => t.id)), ['reel1'], raw);
        assert.deepEqual(errors, [], raw);
      });
    }
  });

  test('S5c Sauvegarde avec verrou actif mais sans code : appli non verrouillée, aucune erreur', () =>
    withApp({ now: NOW_SEPT, data: baseData({ security:{ enabled:true, pin:null, useBiometric:false, credentialId:null } }) }, async ({ page, errors }) => {
      assert.equal(await page.evaluate(() => state.locked), false);
      assert.deepEqual(errors, []);
    }));

  test('S6 Clé principale absente mais instantanés présents : instantané rechargé', () =>
    withApp({ now: NOW_SEPT, data: null, storage: { [SNAP + '2026-09-14']: JSON.stringify(realData()) } }, async ({ page }) => {
      assert.deepEqual(await page.evaluate(() => state.data.transactions.map(t => t.id)), ['reel1']);
    }));

  test('S7 Premier lancement (aucune donnée, aucun instantané) : données d’exemple comme avant', () =>
    withApp({ now: NOW_SEPT, data: null }, async ({ page, errors }) => {
      assert.ok(await page.evaluate(() => state.data.transactions.length) > 0);
      assert.deepEqual(errors, []);
    }));

  test('S8 Import d’un fichier minimal : mêmes valeurs par défaut qu’au chargement (normalizeData seule source)', async () => {
    const minimal = { transactions:[ tx({ id:'m', amount:3, category:'loisirs', date:D('2026-09-02') }) ] };
    let viaLoad, viaImport;
    await withApp({ now: NOW_SEPT, data: minimal }, async ({ page }) => {
      viaLoad = await page.evaluate(() => ({ p: state.data.pinnedCategories, g: state.data.gaugeAlwaysShow, d: state.data.dashboardSettings, th: state.data.theme }));
    });
    await withApp({ now: NOW_SEPT, data: realData() }, async ({ page }) => {
      await page.evaluate(() => { state.backupModalOpen = true; rerender(); });
      await page.setInputFiles('#backupImportInput', { name:'min.json', mimeType:'application/json', buffer: Buffer.from(JSON.stringify(Object.assign({ theme:'inconnu' }, minimal))) });
      await page.waitForFunction(() => state.data.transactions[0].id === 'm');
      viaImport = await page.evaluate(() => ({ p: state.data.pinnedCategories, g: state.data.gaugeAlwaysShow, d: state.data.dashboardSettings, th: state.data.theme }));
    });
    assert.deepEqual(viaImport, viaLoad);
    assert.equal(viaImport.th, 'ledger');
  });

  test('S9 Instantané du jour daté en heure de Paris (ouverture à 0h30)', () =>
    withApp({ now:'2026-09-16T00:30:00+02:00', data: realData() }, async ({ page }) => {
      const keys = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('solde-autobackup-')));
      assert.ok(keys.includes('solde-autobackup-2026-09-16'), 'clés : ' + keys.join(', '));
    }));

  // Charge HTML : si elle s'exécute, window.__xss est défini.
  const EVIL = (id) => `"'><img src=x onerror="window.__xss=(window.__xss||[]).concat('${id}')">`;
  const visitAll = async (page) => {
    const views = ['dashboard','transactions','budgets','goals'].map(t => `state.tab='${t}'`)
      .concat(['manageCatOpen','recurringModalOpen','accountsModalOpen','gaugeCatModalOpen','pinCatModalOpen','transferModalOpen','backupModalOpen'].map(k => `state.tab='dashboard'; state.${k}=true`))
      .concat(["state.modal='addTx'", "openEditTx('t1')", "state.accountsModalOpen=true; state.editingAccountId='main'"]);
    for(const v of views){
      await page.evaluate(`state.modal=null; for(const k in state){ if(/Open$/.test(k)) state[k]=false; } state.editingAccountId=null; ${v}; rerender();`);
      await page.waitForTimeout(80);
    }
    await page.evaluate(() => { showToast('Limite ' + catInfo('c1').label); });
    await page.waitForTimeout(80);
    return page.evaluate(() => window.__xss);
  };

  test('S10 Noms, libellés, notes et couleurs contenant du HTML : aucun code exécuté (onglets, modales, messages)', () =>
    withApp({ now: NOW_SEPT, data: baseData({
      accounts:[ { id:'main', name:EVIL('compte'), color:'#D4A94F' }, { id:'b', name:'B', color:'#5FB4C4' } ],
      customCategories:[ { id:'c1', type:'expense', label:EVIL('categorie'), color:'red"><img src=x onerror="window.__xss=[\'couleur\']">' } ],
      budgets:{ c1:50 }, pinnedCategories:['c1'], gaugeAlwaysShow:['c1'],
      goals:[ { id:'g1', name:EVIL('objectif'), target:100, current:10, color:'#6FA287', accountId:'main' } ],
      recurring:[ rule({ id:'r1', category:'c1', note:EVIL('recurrence'), nextDate:D('2026-09-20') }) ],
      transactions:[ tx({ id:'t1', amount:80, category:'c1', note:EVIL('note'), date:D('2026-09-10') }) ] }) }, async ({ page, errors }) => {
      assert.equal(await visitAll(page), undefined);
      assert.deepEqual(errors, []);
    }));

  test('S11 Couleurs : seules les couleurs #hex sont conservées au chargement', () =>
    withApp({ now: NOW_SEPT, data: baseData({ customCategories:[ { id:'c1', type:'expense', label:'A', color:'#8B7FD6' }, { id:'c2', type:'expense', label:'B', color:'url(x)' } ] }) }, async ({ page }) => {
      const cols = await page.evaluate(() => state.data.customCategories.map(c => c.color));
      assert.equal(cols[0], '#8B7FD6');
      assert.match(cols[1], /^#[0-9a-fA-F]{3,8}$/);
    }));

  test('S12 Import : un fichier avec des identifiants anormaux est refusé, données inchangées', () =>
    withApp({ now: NOW_SEPT, data: realData() }, async ({ page }) => {
      await page.evaluate(() => { state.backupModalOpen = true; rerender(); });
      const bad = JSON.stringify(baseData({ transactions:[ tx({ id:'x"><img src=x>', amount:1, category:'loisirs', date:D('2026-09-01') }) ] }));
      await page.setInputFiles('#backupImportInput', { name:'piege.json', mimeType:'application/json', buffer: Buffer.from(bad) });
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => state.data.transactions[0].id), 'reel1');
    }));
});

/* ============ 7. Démarrage (nuit du 01/10/2026) ============ */
test.describe('Démarrage', () => {
  const withLastMonth = (extra = {}) => baseData(Object.assign({
    lastMonthlyRecapShown: '2026-8', // récapitulatif de septembre déjà vu : celui d'octobre reste à afficher
    transactions: [
      tx({ id:'s1', type:'income', amount:2000, category:'salaire', date:D('2026-09-01') }),
      tx({ id:'s2', amount:300, category:'courses', date:D('2026-09-10') }),
      tx({ id:'s3', amount:80, category:'epargne', date:D('2026-09-12') }),
      tx({ id:'a1', amount:100, category:'courses', date:D('2026-08-10') }),
    ] }, extra));

  test('D1 1er du mois avec un mois précédent rempli : l’appli démarre et affiche le récapitulatif', () =>
    withApp({ now: '2026-10-01T08:00:00+02:00', data: withLastMonth() }, async ({ page, errors }) => {
      assert.deepEqual(errors, []);
      const r = await page.evaluate(() => ({ crash: !!document.getElementById('app').dataset.crashHandled, recap: state.monthlyRecapOpen, key: state.data.lastMonthlyRecapShown }));
      assert.equal(r.crash, false);
      assert.equal(r.recap, true);
      assert.equal(r.key, '2026-9');
    }));

  test('D2 Récapitulatif : virements et épargne exclus des revenus/dépenses (même liste que le tableau de bord)', () =>
    withApp({ now: '2026-10-03T08:00:00+02:00', data: withLastMonth() }, async ({ page }) => {
      const r = await page.evaluate(() => state.monthlyRecapData);
      assert.equal(r.lastIncome, 2000);
      assert.equal(r.lastExpense, 300);
    }));

  test('D4 Chaque jour du 1er au 8 : aucun écran « Un problème est survenu »', async () => {
    for(let d = 1; d <= 8; d++){
      await withApp({ now: `2026-10-0${d}T07:30:00+02:00`, data: withLastMonth() }, async ({ page, errors }) => {
        assert.deepEqual(errors, [], `jour ${d}`);
        assert.equal(await page.evaluate(() => !!document.getElementById('app').dataset.crashHandled), false, `jour ${d}`);
      });
    }
  });
});

/* ============ 8. Version allégée (fonctions secondaires retirées le 01/10/2026) ============ */
test.describe('Version allégée', () => {
  test('V1 Saisie vocale, import PDF, habitudes, score, « Et si… » et bilan : plus aucune trace dans l’appli', () =>
    withApp({ now: NOW_SEPT, data: baseData() }, async ({ page, errors }) => {
      const r = await page.evaluate(async () => {
        const html = [];
        for(const t of ['dashboard','transactions','budgets','goals']){ state.tab = t; rerender(); html.push(document.body.innerHTML); }
        state.tab = 'dashboard'; state.backupModalOpen = true; for(const k of ['save','bank','settings']){ state.backupTab = k; rerender(); html.push(document.body.innerHTML); }
        const all = html.join('');
        return {
          traces: ['data-voice-fab','pdfImportInput','data-open-habitcalc','data-open-insights','data-open-whatif','data-open-yearly'].filter(k => all.includes(k)),
          fonctions: ['startVoiceCapture','extractPdfLines','renderHabitCalcModal','computeHealthScore','renderWhatIfModal','computeReviewStats'].filter(f => typeof window[f] === 'function'),
          cdn: !!document.querySelector('script[src*="cdnjs"]'),
          csv: all.includes('id="csvImportInput"'),
        };
      });
      assert.deepEqual(r.traces, []);
      assert.deepEqual(r.fonctions, []);
      assert.equal(r.cdn, false);
      assert.equal(r.csv, true, 'l’import CSV reste disponible');
      assert.deepEqual(errors, []);
    }));

  test('V2 Anciennes données (historique du score, état des écrans retirés) : chargées sans erreur et conservées', () =>
    withApp({ now: NOW_SEPT, data: baseData({ healthScoreHistory:[ { monthKey:'2026-7', score:70 } ],
      transactions:[ tx({ id:'t1', amount:20, category:'courses', date:D('2026-09-03') }) ] }) }, async ({ page, errors }) => {
      assert.deepEqual(errors, []);
      const r = await page.evaluate(() => ({ n: state.data.transactions.length, hist: state.data.healthScoreHistory }));
      assert.equal(r.n, 1);
      assert.equal(r.hist.length, 1);
    }));

  test('V3 Import CSV toujours fonctionnel (aperçu puis import)', () =>
    withApp({ now: NOW_SEPT, data: baseData() }, async ({ page, errors }) => {
      await page.evaluate(() => { state.backupModalOpen = true; state.backupTab = 'bank'; rerender(); });
      const csv = 'Date;Libellé;Montant\n05/09/2026;Boulangerie;-4,20\n08/09/2026;Remboursement;15,00\n';
      await page.setInputFiles('#csvImportInput', { name:'releve.csv', mimeType:'text/csv', buffer: Buffer.from(csv) });
      await page.waitForFunction(() => state.csvImport && state.csvImport.rows.length === 2, null, { timeout: 5000 });
      await page.click('[data-confirm-csv-import]');
      await page.waitForTimeout(200);
      const txs = await page.evaluate(() => state.data.transactions.map(t => [t.type, t.amount]).sort());
      assert.deepEqual(txs, [['expense', 4.2], ['income', 15]]);
      assert.deepEqual(errors, []);
    }));

  test('V4 Glisser pour fermer le récapitulatif mensuel fonctionne toujours', () =>
    withApp({ now: NOW_SEPT, data: baseData() }, async ({ page, errors }) => {
      await page.evaluate(() => { state.monthlyRecapData = { ly:2026, lm:7, ply:2026, plm:6, lastExpense:0, prevExpense:0, lastIncome:0, prevIncome:0, lastSaved:0, prevSaved:0, topCat:null, topCatDiff:0, expensePctChange:null, isBestMonth:false, overBudgets:[] }; state.monthlyRecapOpen = true; rerender(); });
      assert.equal(await page.evaluate(() => !!document.querySelector('.modal-sheet')), true);
      assert.deepEqual(errors, []);
    }));
});

/* ============ 9. Simplification (jeudi 01/10/2026) ============ */
test.describe('Modification d’une transaction', () => {
  test('M1 Dépôt sur objectif fait à 0h30 le 1er : le modifier sans rien changer le laisse au 1er (pas de glissement au mois précédent)', () =>
    withApp({ now: '2026-10-01T00:30:00+02:00', data: baseData({ goals: [{ id:'g1', name:'Objectif test', target:1000, current:0, accountId:'main' }] }) }, async ({ page, errors }) => {
      const r = await page.evaluate(async () => {
        goalContribute('g1', 50);
        const t = state.data.transactions.find(t=>t.goalId==='g1');
        const before = localYMD(new Date(t.date));
        openEditTx(t.id);
        const formDate = txFormState.date;
        document.querySelector('[data-submit-tx]').click();
        const after = state.data.transactions.find(x=>x.id===t.id);
        return { before, formDate, after: localYMD(new Date(after.date)), current: state.data.goals[0].current };
      });
      assert.deepEqual(errors, []);
      assert.equal(r.before, '2026-10-01');
      assert.equal(r.formDate, '2026-10-01');
      assert.equal(r.after, '2026-10-01');
      assert.equal(r.current, 50);
    }));
  test('M2 Transaction saisie au formulaire (minuit UTC) : la date proposée en modification est inchangée', () =>
    withApp({ now: NOW_SEPT, data: baseData({ transactions: [tx({ id:'t1', amount:12, category:'courses', date:D('2026-09-10') })] }) }, async ({ page }) => {
      const r = await page.evaluate(() => { openEditTx('t1'); const f = txFormState.date; document.querySelector('[data-submit-tx]').click(); return { f, d: state.data.transactions.find(t=>t.id==='t1').date }; });
      assert.equal(r.f, '2026-09-10');
      assert.equal(r.d, '2026-09-10T00:00:00.000Z');
    }));
});

test.describe('Code mort retiré', () => {
  test('C1 Gestionnaires orphelins retirés, appli toujours fonctionnelle sur chaque onglet', () =>
    withApp({ now: NOW_SEPT, data: baseData({ transactions: [tx({ id:'t1', amount:12, category:'courses', date:D('2026-09-10') })], goals:[{ id:'g1', name:'Objectif', target:100, current:10, accountId:'main' }] }) }, async ({ page, errors }) => {
      for(const tab of ['dashboard','transactions','budgets','goals']){
        await page.evaluate((t) => setState({ tab: t }), tab);
      }
      assert.deepEqual(errors, []);
      const src = await page.evaluate(() => document.documentElement.outerHTML);
      for(const a of ['data-budget-adjust','data-quick-contribute','data-quick-withdraw','data-hide-all-cats','data-show-all-cats','data-toggle-recent'])
        assert.ok(!src.includes('[' + a + ']'), a);
    }));
});

/* ============ 10. Dates en heure locale (validé par Nicolas le 01/10/2026) ============ */
test.describe('Dates locales', () => {
  test('L1 Boutons rapides de date : « Aujourd’hui » = date du jour (heure de Paris)', () =>
    withApp({ now: NOW_SEPT, data: baseData() }, async ({ page }) => {
      const r = await page.evaluate(() => { state.modal='addTx'; rerender();
        const o = {}; document.querySelectorAll('[data-tx-date-quick]').forEach(b=>{ o[b.textContent.trim()] = b.dataset.txDateQuick; }); return o; });
      assert.equal(r["Aujourd'hui"], '2026-09-15');
      assert.equal(r['Hier'], '2026-09-14');
      assert.equal(r['Demain'], '2026-09-16');
    }));
  test('L2 Échéance à venir modifiée depuis la liste : date proposée = jour de l’échéance (heure de Paris)', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring: [rule({ nextDate: new Date('2026-09-19T22:30:00.000Z').toISOString(), anchorDay: 20 })] }) }, async ({ page }) => {
      const r = await page.evaluate(() => { const occ = new Date('2026-09-19T22:30:00.000Z').getTime(); openEditPreview('pv:r1:' + occ + ':t'); return txFormState.date; }).catch(e => 'ERR ' + e.message);
      assert.equal(r, '2026-09-20');
    }));
});

/* ============ Accueil : ligne « par jour » retirée (01/11/2026) ============ */
test.describe('Accueil : plus de ligne « par jour »', () => {
  test('P1 Le cadre du solde n’affiche plus « à dépenser par jour » ni « Plus de marge »', () =>
    withApp({ now: '2026-10-06T10:00:00+02:00', data: baseData({ transactions: [tx({ id:'i1', type:'income', amount:2000, category:'salaire', date:D('2026-10-02') })] }) }, async ({ page, errors }) => {
      const h = await page.evaluate(() => document.querySelector('#app').innerText);
      assert.deepEqual(errors, []);
      assert.doesNotMatch(h, /par jour|Plus de marge/);
    }));
});

test.describe('Périodes : une seule source de vérité (addPeriod / subtractPeriod)', () => {
  const NOW_OCT = '2026-10-15T12:00:00+02:00';

  test('T1 subtractPeriod : fins de mois, 29 février, hebdomadaire et annuel', () =>
    withApp({ now: NOW_OCT, data: baseData() }, async ({ page }) => {
      const r = await page.evaluate(() => {
        const s = (d, f, a) => subtractPeriod(d + 'T00:00:00.000Z', f, a).toISOString().slice(0, 10);
        return [
          s('2026-10-31', 'monthly', 31), s('2026-03-31', 'monthly', 31), s('2028-03-31', 'monthly', 31),
          s('2026-03-28', 'monthly', 31), s('2026-12-30', 'monthly', 30), s('2026-10-15', 'monthly', 15),
          s('2028-02-29', 'yearly', 29), s('2027-02-28', 'yearly', 29), s('2026-11-03', 'weekly'),
        ];
      });
      assert.deepEqual(r, ['2026-09-30', '2026-02-28', '2028-02-29', '2026-02-28', '2026-11-30', '2026-09-15',
        '2027-02-28', '2026-02-28', '2026-10-27']);
    }));

  test('T2 subtractPeriod annule exactement addPeriod (jours 1 à 31, mensuel/annuel/hebdo, sur 4 ans)', () =>
    withApp({ now: NOW_OCT, data: baseData() }, async ({ page }) => {
      const bad = await page.evaluate(() => {
        const out = [];
        for (const f of ['monthly', 'yearly', 'weekly']) for (let a = 1; a <= 31; a++) {
          let d = new Date(Date.UTC(2026, 0, Math.min(a, 31)));
          for (let i = 0; i < 48; i++) {
            const n = addPeriod(d, f, a);
            const back = subtractPeriod(n, f, a);
            if (back.getTime() !== d.getTime()) out.push([f, a, d.toISOString(), back.toISOString()]);
            d = n;
          }
        }
        return out;
      });
      assert.deepEqual(bad, []);
    }));

  test('T3 recurringOccurrencesInMonth n’a plus de calcul de date à la main', () =>
    withApp({ now: NOW_OCT, data: baseData() }, async ({ page }) => {
      const src = await page.evaluate(() => recurringOccurrencesInMonth.toString());
      assert.match(src, /subtractPeriod\(/);
      assert.doesNotMatch(src, /setUTC(Month|Date|FullYear)/);
    }));

  test('T4 Règle du 31 : prélèvement réel tombé le 29 → pas compté deux fois dans le mois', () =>
    withApp({ now: NOW_OCT, data: baseData({
      rolloverEnabled:false, lastRolloverCheck:'2026-9',
      recurring: [ rule({ nextDate: D('2026-10-31'), anchorDay: 31 }) ],
      transactions: [
        tx({ amount:15, category:'abonnements', date:D('2026-09-30'), recurringId:'r1' }),
        tx({ amount:15, category:'abonnements', date:D('2026-10-29'), recurringId:'r1' }),
      ],
    })}, async ({ page }) => {
      const r = await page.evaluate(() => [recurringOccurrencesInMonth(2026, 9).expense, recurringOccurrencesInMonth(2026, 10).expense]);
      assert.deepEqual(r, [0, 15]);
    }));

  test('T5 Règle hebdomadaire : les occurrences déjà passées du mois n’effacent pas celles à venir', () =>
    withApp({ now: NOW_OCT, data: baseData({
      rolloverEnabled:false, lastRolloverCheck:'2026-9',
      recurring: [ rule({ frequency:'weekly', amount:10, nextDate: D('2026-10-20'), anchorDay: 20 }) ],
      transactions: [6, 13].map(d => tx({ amount:10, category:'abonnements', date:D('2026-10-' + String(d).padStart(2, '0')), recurringId:'r1' })),
    })}, async ({ page }) => {
      // Restent le 20 et le 27 octobre.
      assert.equal(await page.evaluate(() => recurringOccurrencesInMonth(2026, 9).expense), 20);
    }));

  test('T6 Virement auto vers un objectif créé à 0h30 le 1er (heure de Paris) : un seul virement par mois sur 12 mois', () =>
    withApp({ now: '2026-11-01T00:30:00+01:00', data: baseData({
      rolloverEnabled:false, lastRolloverCheck:'2026-10',
      goals: [{ id:'g1', name:'Objectif test', target:5000, current:0, accountId:'main' }],
      goalTransfers: [{ id:'gt1', goalId:'g1', amount:50, frequency:'monthly', nextDate: '2026-10-31T23:30:00.000Z' }],
    })}, async ({ page, errors }) => {
      const r = await page.evaluate(() => {
        const rule = state.data.goalTransfers[0];
        const counts = [];
        for (let k = 1; k <= 12; k++) { const d = new Date(2026, 10 + k, 1); counts.push(ruleOccurrencesForMonth(rule, d.getFullYear(), d.getMonth()).length); }
        const nov = state.data.transactions.filter(t => t.goalId === 'g1' && sameMonth(t.date, 2026, 10)).length;
        return { nov, counts };
      });
      assert.equal(r.nov, 1);
      assert.deepEqual(r.counts, Array(12).fill(1));
      assert.deepEqual(errors, []);
    }));
});

test.describe('Dates limites : changement d’année, 29 février, prévision sur 24 mois', () => {
  test('Y1 Aucun report : décembre → janvier, la limite repart de 100', () =>
    withApp({ now:'2027-01-02T09:00:00+01:00', data: baseData({
      budgets:{ loisirs:100 }, lastRolloverCheck:'2026-11',
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2026-12-10') }) ],
    })}, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ lim: effectiveLimit('loisirs'), chk: state.data.lastRolloverCheck }));
      assert.equal(r.lim, 100);
      assert.equal(r.chk, '2027-0');
      assert.deepEqual(errors, []);
    }));

  test('Y2 Report désactivé : décembre → janvier, remise à zéro', () =>
    withApp({ now:'2027-01-01T00:30:00+01:00', data: baseData({
      budgets:{ loisirs:100 }, rolloverEnabled:false, lastRolloverCheck:'2026-11',
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2026-12-10') }) ],
    })}, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ lim: effectiveLimit('loisirs'), chk: state.data.lastRolloverCheck }));
      assert.equal(r.lim, 100);
      assert.equal(r.chk, '2027-0');
      assert.deepEqual(errors, []);
    }));

  test('Y3 Échéance le 29 : 29 février 2028 (bissextile), retour au 29 en mars, 28 février en 2027', () =>
    withApp({ now:'2028-03-15T10:00:00+01:00', data: baseData({ recurring:[ rule({ nextDate: D('2027-12-29'), anchorDay: 29 }) ] }) }, async ({ page }) => {
      const r = await page.evaluate(() => ({
        dates: state.data.transactions.filter(t=>t.recurringId==='r1').map(t=>t.date.slice(0,10)).sort(),
        next: state.data.recurring[0].nextDate.slice(0,10) }));
      assert.deepEqual(r.dates, ['2027-12-29','2028-01-29','2028-02-29']);
      assert.equal(r.next, '2028-03-29');
    }));

  test('Y4 Échéance le 29 en 2027 (non bissextile) : 28 février puis retour au 29 mars', () =>
    withApp({ now:'2027-03-15T10:00:00+01:00', data: baseData({ recurring:[ rule({ nextDate: D('2027-01-29'), anchorDay: 29 }) ] }) }, async ({ page }) => {
      const r = await page.evaluate(() => ({
        dates: state.data.transactions.filter(t=>t.recurringId==='r1').map(t=>t.date.slice(0,10)).sort(),
        next: state.data.recurring[0].nextDate.slice(0,10) }));
      assert.deepEqual(r.dates, ['2027-01-29','2027-02-28']);
      assert.equal(r.next, '2027-03-29');
    }));

  test('Y5 Prévision à cheval sur deux années : au moins 12 points, aucune valeur non numérique', () =>
    withApp({ now:'2026-11-20T10:00:00+01:00', data: baseData({
      rolloverEnabled:false, lastRolloverCheck:'2026-10',
      recurring:[ rule({ nextDate: D('2026-12-31'), anchorDay: 31, amount:20 }) ],
      transactions:[
        tx({ type:'income', amount:2000, category:'salaire', date:D('2026-10-01') }),
        tx({ type:'income', amount:2000, category:'salaire', date:D('2026-11-01') }),
        tx({ amount:300, category:'alimentation', date:D('2026-10-12') }),
        tx({ amount:300, category:'alimentation', date:D('2026-11-12') }),
      ],
    })}, async ({ page, errors }) => {
      const f = await page.evaluate(() => { _forecastCache=null; const f = computeForecast(); return { n:f.points.length, ok:f.points.every(p => Number.isFinite(p.value)) }; });
      assert.ok(f.n >= 12, 'au moins 12 points');
      assert.ok(f.ok);
      assert.deepEqual(errors, []);
    }));
});

test.describe('Dates limites : fins de mois, minuit heure de Paris, en-tête', () => {
  const datesOf = (page) => page.evaluate(() => ({
    dates: state.data.transactions.filter(t=>t.recurringId==='r1').map(t=>t.date.slice(0,10)).sort(),
    next: state.data.recurring[0].nextDate.slice(0,10) }));

  test('Y6 Échéance le 31 : 30 novembre, 28 février (2027), retour au 31, sans doublon', () =>
    withApp({ now:'2027-03-02T10:00:00+01:00', data: baseData({ recurring:[ rule({ nextDate: D('2026-10-31'), anchorDay: 31 }) ] }) }, async ({ page, errors }) => {
      const r = await datesOf(page);
      assert.deepEqual(r.dates, ['2026-10-31','2026-11-30','2026-12-31','2027-01-31','2027-02-28']);
      assert.equal(r.next, '2027-03-31');
      assert.deepEqual(errors, []);
    }));

  test('Y7 Démarrage le 1er à 1h05 (heure de Paris) : échéance du 1er générée une seule fois', () =>
    withApp({ now:'2026-12-01T01:05:00+01:00', data: baseData({ recurring:[ rule({ nextDate: D('2026-11-01') }) ] }) }, async ({ page, errors }) => {
      const r = await datesOf(page);
      assert.deepEqual(r.dates, ['2026-11-01','2026-12-01']);
      assert.equal(r.next, '2027-01-01');
      assert.deepEqual(errors, []);
    }));

  test('Y8 Démarrage un 1er avec le mois précédent rempli : chargement sans erreur, remise à zéro des enveloppes', () =>
    withApp({ now:'2027-02-01T08:00:00+01:00', data: baseData({
      budgets:{ alimentation:300 }, rolloverEnabled:false, lastRolloverCheck:'2027-0',
      transactions:[
        tx({ amount:250, category:'alimentation', date:D('2027-01-12') }),
        tx({ type:'income', amount:1800, category:'salaire', date:D('2027-01-28') }),
      ],
    })}, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ lim: effectiveLimit('alimentation'), chk: state.data.lastRolloverCheck }));
      assert.equal(r.lim, 300);
      assert.equal(r.chk, '2027-1');
      assert.deepEqual(errors, []);
    }));

  test('Y9 En-tête : pas de barre d’état « black-translucent » (flou iOS 26), mode plein écran conservé', () =>
    withApp({ now:NOW_SEPT, data: baseData() }, async ({ page }) => {
      const m = await page.evaluate(() => ({
        style: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]'),
        capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content }));
      assert.equal(m.style, null);
      assert.equal(m.capable, 'yes');
    }));

  test('Y10 En-tête : marge anti-flou Liquid Glass réservée à l’app installée iPhone, 0 ailleurs', () =>
    withApp({ now:NOW_SEPT, data: baseData() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => {
        const css = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules]; } catch(e){ return []; } })
          .map(x => x.cssText).join('\n');
        const header = document.querySelector('.header');
        return {
          clear: getComputedStyle(document.documentElement).getPropertyValue('--top-clear').trim(),
          backdropH: document.querySelector('.statusbar-backdrop').getBoundingClientRect().height,
          padTop: header ? getComputedStyle(header).paddingTop : null,
          hasRule: /display-mode:\s*standalone/.test(css) && /--top-clear:\s*44px/.test(css),
        };
      });
      assert.equal(r.clear, '0px');
      assert.equal(r.backdropH, 0);
      assert.equal(r.padTop, '14px');
      assert.ok(r.hasRule);
      assert.deepEqual(errors, []);
    }));
});

test.describe('Jour d’une récurrence', () => {
  const NOW_OCT = '2026-10-25T10:00:00+01:00';
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solde-budget-data-v1')));
  const setDay = (page, id, day) => page.evaluate(({ id, day }) => {
    state.recurringModalOpen = true; rerender();
    const el = document.querySelector(`[data-recur-day="${id}"]`);
    el.value = String(day);
    el.dispatchEvent(new Event('change'));
  }, { id, day });

  test('J1 Décaler du 22 au 30 : prochaine échéance le 30 du même mois, sans transaction en plus', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ nextDate:D('2026-11-22'), anchorDay:22 }) ] }) }, async ({ page, errors }) => {
      await setDay(page, 'r1', 30);
      const d = await stored(page);
      assert.equal(d.recurring[0].nextDate, D('2026-11-30'));
      assert.equal(d.recurring[0].anchorDay, 30);
      assert.equal(d.transactions.length, 0);
      assert.deepEqual(errors, []);
    }));

  test('J2 Jour 31 : recalé au 30 en novembre puis 31 en décembre', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ nextDate:D('2026-11-22'), anchorDay:22 }) ] }) }, async ({ page }) => {
      await setDay(page, 'r1', 31);
      const r = (await stored(page)).recurring[0];
      assert.equal(r.nextDate, D('2026-11-30'));
      const dec = await page.evaluate((r) => addPeriod(r.nextDate, r.frequency, r.anchorDay).toISOString(), r);
      assert.equal(dec, D('2026-12-31'));
    }));

  test('J3 Les échéances modifiées ou ignorées suivent le nouveau jour', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ nextDate:D('2026-11-22'), anchorDay:22, exceptions:{
      [String(new Date(D('2026-11-22')).getTime())]: { amount:18 },
      [String(new Date(D('2026-12-22')).getTime())]: { skip:true },
    } }) ] }) }, async ({ page }) => {
      await setDay(page, 'r1', 28);
      const ex = (await stored(page)).recurring[0].exceptions;
      assert.deepEqual(Object.keys(ex).sort(), [String(new Date(D('2026-11-28')).getTime()), String(new Date(D('2026-12-28')).getTime())].sort());
      assert.equal(ex[String(new Date(D('2026-11-28')).getTime())].amount, 18);
    }));

  test('J3b Une échéance modifiée seulement en montant suit aussi le nouveau jour ; une date choisie à la main est gardée', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ nextDate:D('2026-11-22'), anchorDay:22, exceptions:{
      [String(new Date(D('2026-11-22')).getTime())]: { amount:18, date:D('2026-11-22') },
      [String(new Date(D('2026-12-22')).getTime())]: { amount:20, date:D('2026-12-03') },
    } }) ] }) }, async ({ page }) => {
      await setDay(page, 'r1', 15);
      const ex = (await stored(page)).recurring[0].exceptions;
      assert.equal(ex[String(new Date(D('2026-11-15')).getTime())].date, D('2026-11-15'));
      assert.equal(ex[String(new Date(D('2026-12-15')).getTime())].date, D('2026-12-03'));
    }));

  test('J5 Jour 31 avec une échéance de février 2028 (bissextile) modifiée en montant : recalée au 29, date suivie', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ nextDate:D('2028-02-15'), anchorDay:15, exceptions:{
      [String(new Date(D('2028-02-15')).getTime())]: { amount:18, date:D('2028-02-15') },
    } }) ] }) }, async ({ page }) => {
      await setDay(page, 'r1', 31);
      const r = (await stored(page)).recurring[0];
      assert.equal(r.nextDate, D('2028-02-29'));
      assert.equal(r.anchorDay, 31);
      const ex = r.exceptions[String(new Date(D('2028-02-29')).getTime())];
      assert.equal(ex.amount, 18);
      assert.equal(ex.date, D('2028-02-29'));
    }));

  test('J4 Avancer à un jour déjà passé : l’échéance du mois est générée une seule fois', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ nextDate:D('2026-10-26'), anchorDay:26 }) ] }) }, async ({ page, errors }) => {
      await setDay(page, 'r1', 20);
      const d = await stored(page);
      assert.equal(d.transactions.length, 1);
      assert.equal(d.transactions[0].date, D('2026-10-20'));
      assert.equal(d.recurring[0].nextDate, D('2026-11-20'));
      assert.deepEqual(errors, []);
    }));

  test('J5 « Annuler » rétablit l’ancien jour', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ nextDate:D('2026-11-22'), anchorDay:22 }) ] }) }, async ({ page }) => {
      await setDay(page, 'r1', 30);
      await page.evaluate(() => document.querySelector('[data-toast-undo]').click());
      const r = (await stored(page)).recurring[0];
      assert.equal(r.nextDate, D('2026-11-22'));
      assert.equal(r.anchorDay, 22);
    }));

  test('J6 Pas de sélecteur de jour pour une récurrence hebdomadaire', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ frequency:'weekly', nextDate:D('2026-10-30') }) ] }) }, async ({ page }) => {
      const n = await page.evaluate(() => { state.recurringModalOpen = true; rerender(); return document.querySelectorAll('[data-recur-day]').length; });
      assert.equal(n, 0);
    }));
  const setAmount = (page, id, v) => page.evaluate(({ id, v }) => {
    state.recurringModalOpen = true; rerender();
    const el = document.querySelector(`[data-recur-amount="${id}"]`);
    el.value = v;
    el.dispatchEvent(new Event('change'));
  }, { id, v });

  test('J7 Montant modifiable (virgule acceptée), passé et échéances modifiées inchangés, annulable', () =>
    withApp({ now:NOW_OCT, data: baseData({
      transactions:[ tx({ id:'t1', amount:1200, category:'salaire', type:'income', date:D('2026-10-05'), recurringId:'r1' }) ],
      recurring:[ rule({ type:'income', category:'salaire', amount:1200, nextDate:D('2026-11-05'), anchorDay:5,
        exceptions:{ [String(new Date(D('2026-12-05')).getTime())]: { amount:900 } } }) ] }) }, async ({ page, errors }) => {
      await setAmount(page, 'r1', '1 050,50');
      let d = await stored(page);
      assert.equal(d.recurring[0].amount, 1050.5);
      assert.equal(d.transactions[0].amount, 1200);
      assert.equal(Object.values(d.recurring[0].exceptions)[0].amount, 900);
      await page.evaluate(() => document.querySelector('[data-toast-undo]').click());
      d = await stored(page);
      assert.equal(d.recurring[0].amount, 1200);
      assert.deepEqual(errors, []);
    }));

  test('J8 Montant invalide refusé', () =>
    withApp({ now:NOW_OCT, data: baseData({ recurring:[ rule({ amount:65, nextDate:D('2026-11-30'), anchorDay:30 }) ] }) }, async ({ page }) => {
      await setAmount(page, 'r1', 'abc');
      await setAmount(page, 'r1', '0');
      assert.equal((await stored(page)).recurring[0].amount, 65);
    }));
});

test.describe('Solde après enveloppes', () => {
  const NOW_OCT = '2026-10-25T10:00:00+01:00';
  const data = (extra={}) => baseData(Object.assign({
    transactions:[
      tx({ id:'s', type:'income', amount:3000, category:'salaire', date:D('2026-10-01') }),
      tx({ id:'c', amount:200, category:'alimentation', date:D('2026-10-10') }),
      tx({ id:'i', amount:100, category:'impx', date:D('2026-10-28') }),
    ],
    customCategories:[ { id:'impx', type:'expense', label:'Impôts test', color:'#8B7FD6' } ],
    budgets:{ alimentation:500, transport:100, impx:100, epargne:999 },
    recurring:[ rule({ id:'rv', type:'income', category:'salaire', amount:1000, nextDate:D('2026-11-05'), anchorDay:5 }) ],
    rolloverEnabled:false, lastRolloverCheck:'2026-9',
  }, extra));

  test('E1 Mois en cours (calcul) : Reste moins tout ce qui reste dans les enveloppes, dépense connue non comptée deux fois', () =>
    withApp({ now:NOW_OCT, data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => { _forecastCache=null; const s = computeMonthStats(); return { bal:s.bal, after:s.balAfterEnv }; });
      assert.equal(r.bal, 2700);
      assert.ok(Math.abs(r.after - (2700 - 300 - 100)) < 0.01, String(r.after));   // alimentation 300 + transport 100 (impôts déjà connus)
      assert.deepEqual(errors, []);
    }));

  test('E2 Enveloppe dépassée : ne retire rien de plus', () =>
    withApp({ now:NOW_OCT, data: data({ transactions:[
      tx({ id:'s', type:'income', amount:3000, category:'salaire', date:D('2026-10-01') }),
      tx({ id:'c', amount:700, category:'alimentation', date:D('2026-10-10') }) ] }) }, async ({ page }) => {
      const r = await page.evaluate(() => { _forecastCache=null; const s = computeMonthStats(); return { bal:s.bal, after:s.balAfterEnv }; });
      assert.equal(r.bal, 2300);
      assert.ok(Math.abs(r.after - (2300 - 100 - 100)) < 0.01, String(r.after));   // transport 100 + impôts 100 (alimentation dépassée)
    }));

  test('E3 Prévisionnel : enveloppes des mois suivants en cumul + tout le reste des enveloppes du mois en cours', () =>
    withApp({ now:NOW_OCT, data: data() }, async ({ page }) => {
      const p = await page.evaluate(() => { _forecastCache=null; const f = computeForecast(); return f.points.slice(0,2); });
      const rest = 400;
      assert.equal(p[0].value, 3700);
      assert.ok(Math.abs(p[0].afterEnv - (3700 - rest - 700)) < 0.01);
      assert.ok(Math.abs(p[1].afterEnv - (p[1].value - rest - 700 - 700)) < 0.01);
    }));

  test('E3b Premier comme dernier jour : tout le reste des enveloppes du mois en cours pèse sur la fin de mois', () => (async () => {
    for(const [now, share] of [['2026-11-01T10:00:00+01:00', 1], ['2026-11-30T10:00:00+01:00', 1]]){
      await withApp({ now, data: baseData({ budgets:{ alimentation:600 },
        transactions:[ tx({ id:'s', type:'income', amount:3000, category:'salaire', date:D('2026-11-01') }) ] }) }, async ({ page }) => {
        const r = await page.evaluate(() => { _forecastCache=null; const f = computeForecast(); return { v:f.points[0].value, a:f.points[0].afterEnv, now:f.envNow }; });
        assert.ok(Math.abs(r.now - 600*share) < 0.01, JSON.stringify(r));
        assert.ok(Math.abs(r.a - (r.v - 600*share - 600)) < 0.01, JSON.stringify(r));
      });
    }
  })());

  test('E5 Mois futur : solde de fin = solde au 1er + mois en bref (enveloppes comprises)', () =>
    withApp({ now:NOW_OCT, data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => { state.viewY = 2026; state.viewM = 10; _forecastCache=null; const s = computeMonthStats(); _forecastCache=null;
        return { bal:s.bal, start:s.startBal, net: s.income - s.expense - s.savedThisMonth + s.adjustments, pt: computeForecast().points[0].afterEnv }; });
      assert.equal(r.bal, r.pt);
      assert.ok(Math.abs(r.start + r.net - r.bal) < 0.01, JSON.stringify(r));
      assert.deepEqual(errors, []);
    }));

  test('E4 La case « Après enveloppes » n’est plus affichée sur l’accueil', () =>
    withApp({ now:NOW_OCT, data: data() }, async ({ page }) => {
      const n = await page.evaluate(() => document.querySelectorAll('[data-after-env]').length);
      assert.equal(n, 0);
    }));
});

test.describe('Catégorie d’une récurrence', () => {
  const NOW_OCT = '2026-10-26T10:00:00+01:00';
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solde-budget-data-v1')));
  const data = () => baseData({
    customCategories:[ { id:'assur', type:'expense', label:'Assurance', color:'#7C89A6' } ],
    transactions:[ tx({ id:'t1', amount:154, category:'transport', date:D('2026-10-08'), recurringId:'r1' }) ],
    recurring:[ rule({ amount:154, category:'transport', nextDate:D('2026-11-08'), anchorDay:8 }) ],
  });
  const setCat = (page, v) => page.evaluate((v) => {
    state.recurringModalOpen = true; rerender();
    const el = document.querySelector('[data-recur-cat="r1"]');
    el.value = v; el.dispatchEvent(new Event('change'));
  }, v);

  test('K1 Changer la catégorie : la règle change, le passé non, annulable', () =>
    withApp({ now:NOW_OCT, data: data() }, async ({ page, errors }) => {
      await setCat(page, 'assur');
      let d = await stored(page);
      assert.equal(d.recurring[0].category, 'assur');
      assert.equal(d.transactions[0].category, 'transport');
      const prev = await page.evaluate(() => recurringPreviewForMonth(2026, 10).find(e=>e.ruleId==='r1').category);
      assert.equal(prev, 'assur');
      await page.evaluate(() => document.querySelector('[data-toast-undo]').click());
      d = await stored(page);
      assert.equal(d.recurring[0].category, 'transport');
      assert.deepEqual(errors, []);
    }));

  test('K2 Le sélecteur ne propose ni épargne ni virement', () =>
    withApp({ now:NOW_OCT, data: data() }, async ({ page }) => {
      const opts = await page.evaluate(() => { state.recurringModalOpen = true; rerender();
        return [...document.querySelectorAll('[data-recur-cat="r1"] option')].map(o=>o.value); });
      assert.ok(opts.includes('assur') && opts.includes('transport'));
      assert.ok(!opts.includes('epargne') && !opts.includes('virement'));
    }));
});

test.describe('Nom d’une récurrence', () => {
  test('N1 Renommer une récurrence change la règle, pas les transactions passées', () =>
    withApp({ now: NOW_SEPT, data: baseData({ recurring:[ rule({ id:'rn', note:'Assurance Macif', nextDate: D('2026-09-20') }) ],
      transactions:[ tx({ id:'old', amount:15, category:'abonnements', note:'Assurance Macif', recurringId:'rn', date:D('2026-08-20') }) ] }) }, async ({ page, errors }) => {
      await page.evaluate(() => { state.recurringModalOpen = true; rerender(); });
      const input = page.locator('[data-recur-note="rn"]');
      await input.fill('Assurance MAIF'); await input.dispatchEvent('change');
      const d = await page.evaluate(() => ({ rule: state.data.recurring[0].note, old: state.data.transactions.find(t=>t.id==='old').note }));
      assert.equal(d.rule, 'Assurance MAIF');
      assert.equal(d.old, 'Assurance Macif');
      assert.deepEqual(errors, []);
    }));
});

test.describe('Catégories retirées', () => {
  test('C1 Une catégorie de base retirée n’est plus proposée ni en enveloppe', () =>
    withApp({ now: NOW_SEPT, data: baseData({ budgets:{ transport:80, loisirs:100 }, retiredCategories:['transport'] }) }, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ cats: catsForType('expense').map(c=>c.id), env: envelopeStatus(2026,8).rows.map(x=>x.id), label: catInfo('transport').label }));
      assert.ok(!r.cats.includes('transport'));
      assert.ok(r.cats.includes('loisirs'));
      assert.deepEqual(r.env, ['loisirs']);
      assert.equal(r.label, 'Transport');
      assert.deepEqual(errors, []);
    }));
});

test.describe('Nouvelle page d’accueil', () => {
  const NOW = '2026-11-12T10:00:00+01:00';
  const data = () => baseData({
    budgets:{ alimentation:500, loisirs:100, transport:80 },
    transactions:[
      tx({ id:'s', type:'income', amount:3000, category:'salaire', date:D('2026-11-01') }),
      tx({ id:'a', amount:200, category:'alimentation', date:D('2026-11-05') }),
      tx({ id:'t', amount:100, category:'transport', date:D('2026-11-06') }),
      tx({ id:'m', amount:154, category:'transport', date:D('2026-11-08'), recurringId:'rm' }),
    ],
    recurring:[ rule({ id:'rm', amount:154, category:'transport', nextDate:D('2026-12-08'), anchorDay:8 }),
                rule({ id:'ri', type:'income', amount:50, category:'salaire', note:'Revenu test', nextDate:D('2026-11-15'), anchorDay:15 }),
                rule({ id:'rc', amount:20, category:'abonnements', note:'Charge test', nextDate:D('2026-11-18'), anchorDay:18 }) ],
    goals:[ { id:'g1', name:'Objectif test', target:1000, current:250, color:'#6FA287', accountId:'main' } ],
  });

  test('A1 Solde de fin de mois seul (sans libellé en double) ; enveloppes sans les récurrences', () =>
    withApp({ now:NOW, data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => {
        const s = computeMonthStats(); const env = envelopeStatus(2026, 10);
        const app = document.getElementById('app').innerHTML;
        return { bal:s.bal, after:s.balAfterEnv, rem:env.remaining, tr:env.rows.find(x=>x.id==='transport'),
          hasReste: app.includes('Fin de mois') && !!document.querySelector('.home-end') && !app.includes('Reste estimé'), hasAfter: !document.querySelector('[data-after-env]'),
          envCard: !!document.querySelector('[data-envelopes]'), goal: !app.includes('Objectif test') };   // carte objectifs masquée par défaut (24/11/2026)
      });
      assert.equal(r.tr.spent, 100);
      assert.equal(r.tr.over, 20);
      assert.equal(r.rem, 300 + 100);
      assert.ok(Math.abs(r.after - (r.bal - 300 - 100)) < 0.01, String(r.after));
      assert.ok(r.hasReste && r.hasAfter && r.envCard && r.goal);
      assert.deepEqual(errors, []);
    }));

  test('A1 bis « Fin de mois · estimé » affiche le solde enveloppes déduites (mois en cours)', () =>
    withApp({ now:NOW, data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => {
        const s = computeMonthStats(); const f = computeForecast();
        return { after: s.balAfterEnv, shown: displayedEndOfMonth(f, state.viewY, state.viewM),
          txt: document.querySelector('.home-end').textContent };
      });
      assert.ok(Math.abs(r.shown - r.after) < 0.01);
      assert.equal(r.txt.replace(/\D/g,''), String(Math.round(Math.abs(r.after)*100)));   // au centime, sans animation (04/12/2026)
      assert.deepEqual(errors, []);
    }));

  test('A1 ter Mes enveloppes : le reste de chaque enveloppe est le montant mis en avant', () =>
    withApp({ now:NOW, data: data() }, async ({ page }) => {
      const vals = await page.$$eval('[data-envelopes] [data-env-left]', els => els.map(e => e.textContent.replace(/\s/g,'')));
      assert.ok(vals.includes('−20,00€'), vals.join('|'));
    }));

  test('A1 quater Mes enveloppes : seulement le nom et le reste de chaque enveloppe (ni total, ni libellés, ni dépensé / limite)', () =>
    withApp({ now:NOW, data: data() }, async ({ page }) => {
      const r = await page.evaluate(() => {
        const card = document.querySelector('[data-envelopes]');
        const e = envelopeStatus(state.viewY, state.viewM);
        return { txt: card.textContent, n: card.querySelectorAll('[data-env-left]').length, rows: e.rows.length,
                 total: !!card.querySelector('[data-env-total]') };
      });
      assert.equal(r.n, r.rows);
      assert.equal(r.total, false);
      assert.match(r.txt, /^\s*Il me reste/);                         // titre explicite (04/12/2026)
      const names = await page.$$eval('[data-envelopes] [data-env-pad]', els => els.map(e => e.textContent.trim().split(/\s{2,}|\n/)[0]));
      assert.deepEqual(names, [...names].sort((a,b)=>a.localeCompare(b,'fr')));   // même ordre que l'onglet Enveloppes
      assert.doesNotMatch(r.txt, /Reste au total|Reste à dépenser|Dépassée|Pleine|Pas encore entamées| \/ /);
    }));

  test('A1 septies Mes enveloppes : pas de flèche ni de liste déroulante, toute la ligne ajoute une dépense', () =>
    withApp({ now:NOW, data: data() }, async ({ page, errors }) => {
      assert.equal(await page.$$eval('[data-envelopes] .env-chev', els => els.length), 0);
      assert.equal(await page.$$eval('[data-env-toggle]', els => els.length), 0);
      await page.evaluate(() => document.querySelector('[data-envelopes] [data-env-pad="transport"]').click());   // pavé, comme l'onglet Enveloppes
      assert.equal(await page.evaluate(() => !!state.envPadOpen), true);
      assert.deepEqual(errors, []);
    }));

  test('A1 sexies Mes enveloppes : plus de lien « Mettre de côté » (une seule règle, le dernier jour du mois)', () =>
    withApp({ now:NOW, data: data() }, async ({ page }) => {
      const n = await page.$$eval('[data-envelopes] [data-allocate-remaining]', els => els.length);
      assert.equal(n, 0);
    }));

  test('A4 bis Le mois en bref : même calcul ce mois-ci et le mois prochain (enveloppes comprises)', () =>
    withApp({ now:NOW, data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => {
        const at = (y, m) => { state.viewY = y; state.viewM = m; _forecastCache = null; rerender(); const s = computeMonthStats();
          return { left: s.startBal + s.income - s.expense - s.savedThisMonth, end: s.isFuture ? s.bal : s.balAfterEnv, env: envelopeStatus(y, m).remaining }; };
        return { nov: at(2026, 10), dec: at(2026, 11) };
      });
      assert.ok(r.nov.env > 0);
      assert.ok(Math.abs(r.nov.left - r.nov.end) < 1, JSON.stringify(r.nov));
      assert.ok(Math.abs(r.dec.left - r.dec.end) < 1, JSON.stringify(r.dec));
      assert.deepEqual(errors, []);
    }));

  test('A4 Le mois en bref : solde au 1er = fin du mois précédent', () =>
    withApp({ now:'2026-11-27T10:00:00+01:00', data: baseData({
      budgets:{ alimentation:500 },
      transactions:[
        tx({ id:'o', type:'income', amount:1000, category:'salaire', date:D('2026-10-01') }),
        tx({ id:'oe', amount:1250, category:'alimentation', date:D('2026-10-05') }),
        tx({ id:'s', type:'income', amount:3000, category:'salaire', date:D('2026-11-01') }),
        tx({ id:'aj', type:'income', amount:20, category:'ajustement', date:D('2026-11-20') }),
      ],
      recurring:[ rule({ id:'fin', amount:30, category:'abonnements', note:'Fin de mois', nextDate:D('2026-11-29'), anchorDay:29 }),
                  rule({ id:'dec', amount:40, category:'abonnements', note:'Debut decembre', nextDate:D('2026-12-03'), anchorDay:3 }) ],
    }) }, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ start: computeMonthStats().startBal, line: !!document.querySelector('[data-month-start]') }));
      assert.equal(r.start, -250);
      assert.equal(r.line, false);   // ligne retiree de l'accueil (demande du 25/11)
      assert.deepEqual(errors, []);
    }));

  test('A2 Plus de cadre des échéances sur l’accueil ; alerte découvert seule si besoin', () =>
    withApp({ now:NOW, data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ watch: !!document.querySelector('[data-watch]'), od: !!document.querySelector('[data-overdraft]') }));
      assert.equal(r.watch, false);
      assert.equal(r.od, false);
      assert.deepEqual(errors, []);
    }));

  test('A3 Les derniers mois sont dans l’onglet Transactions, plus sur l’accueil', () =>
    withApp({ now:NOW, data: data() }, async ({ page }) => {
      const r = await page.evaluate(() => { const dash = /trend-scroll|hbars/.test(renderDashboard()); state.txTrendOpen = true; renderTransactions(); const tx = _panelSheet.includes('class="trend-rows"'); state.txTrendOpen = false; return { dash, tx }; });   // depuis le 04/12/2026 : dans la feuille de la tuile « Gagné »
      assert.equal(r.dash, false);
      assert.equal(r.tx, true);
    }));
});

test.describe('Mois en bref : épargne prévue', () => {
  test('B1 Virement auto vers un objectif pas encore passé : compté en épargne prévue, pas en dépense ; Reste inchangé', () =>
    withApp({ now:'2026-11-03T10:00:00+01:00', data: baseData({
      transactions:[ tx({ id:'s', type:'income', amount:3000, category:'salaire', date:D('2026-11-01') }) ],
      goals:[ { id:'g1', name:'Objectif test', target:5000, current:0, color:'#6FA287', accountId:'main' } ],
      goalTransfers:[ { id:'gt', goalId:'g1', amount:500, frequency:'monthly', nextDate:D('2026-11-09'), anchorDay:9 } ],
    }) }, async ({ page, errors }) => {
      const r = await page.evaluate(() => { const s = computeMonthStats(); return { exp:s.expense, saved:s.savedThisMonth, bal:s.bal }; });
      assert.equal(r.exp, 0);
      assert.equal(r.saved, 500);
      assert.equal(r.bal, 2500);
      assert.deepEqual(errors, []);
    }));

  test('B2 Virement auto déjà passé : compté une seule fois en épargne, jamais en dépense ; un retrait d’épargne le réduit', () =>
    withApp({ now:'2026-11-12T10:00:00+01:00', data: baseData({
      transactions:[
        tx({ id:'s', type:'income', amount:3000, category:'salaire', date:D('2026-11-01') }),
        tx({ id:'e', amount:500, category:'epargne', date:D('2026-11-09') }),
        tx({ id:'r', type:'income', amount:100, category:'epargne_retour', date:D('2026-11-10') }),
      ],
      goals:[ { id:'g1', name:'Objectif test', target:5000, current:400, color:'#6FA287', accountId:'main' } ],
      goalTransfers:[ { id:'gt', goalId:'g1', amount:500, frequency:'monthly', nextDate:D('2026-12-09'), anchorDay:9 } ],
    }) }, async ({ page, errors }) => {
      const r = await page.evaluate(() => { const s = computeMonthStats(); return { exp:s.expense, saved:s.savedThisMonth, planned:s.plannedSaving }; });
      assert.equal(r.planned, 0);
      assert.equal(r.exp, 0);
      assert.equal(r.saved, 400);
      assert.deepEqual(errors, []);
    }));

  test('B3 Mois futur : le virement auto est de l’épargne prévue, les dépenses ne contiennent que les vraies charges', () =>
    withApp({ now:'2026-11-12T10:00:00+01:00', data: baseData({
      recurring:[ rule({ amount:20, category:'abonnements', nextDate:D('2026-12-18'), anchorDay:18 }) ],
      goals:[ { id:'g1', name:'Objectif test', target:5000, current:0, color:'#6FA287', accountId:'main' } ],
      goalTransfers:[ { id:'gt', goalId:'g1', amount:300, frequency:'monthly', nextDate:D('2026-12-09'), anchorDay:9 } ],
    }) }, async ({ page, errors }) => {
      const r = await page.evaluate(() => { state.viewY = 2026; state.viewM = 11; const s = computeMonthStats(); return { exp:s.expense, saved:s.savedThisMonth, fut:s.isFuture }; });
      assert.equal(r.fut, true);
      assert.equal(r.exp, 20);
      assert.equal(r.saved, 300);
      assert.deepEqual(errors, []);
    }));
});

test.describe('Virement Shine aligné sur « Vers le commun »', () => {
  const NOW = '2026-10-30T11:00:00+01:00';
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solde-budget-data-v1')));
  const data = (extra={}) => baseData(Object.assign({
    customCategories:[ { id:'shc', type:'income', label:'Activité (Shine)', color:'#5FB4C4' } ],
    recurring:[ rule({ id:'vs', type:'income', category:'shc', note:'Virement Shine', amount:1000, nextDate:D('2026-11-05'), anchorDay:5 }) ],
    caTracker:{ target:4100, rate:0.375, months:{ '2026-10':4047 }, perso:{}, floor:1700, urssaf:0.23, persoBase:153, moto:697, motoEnd:'2027-08', shineMonths:{} },
  }, extra));
  // Saisie « Déjà reçu » : solde avant Skoot + versement net + remboursement moto attendus (seule saisie appliquée).
  const saveShine = (page, v) => page.evaluate((v) => { state.tab='goals'; state.viewY = 2026; state.viewM = 9; rerender();
    const ct = state.data.caTracker; const n = parseFloat(v) + (ct.months['2026-10']||0) * ct.rate * (1 - ct.urssaf) + ('2026-11' <= ct.motoEnd ? ct.moto : 0);
    document.getElementById('shineInput').value = String(Math.round(n*100)/100).replace('.', ',');
    document.getElementById('shineAfterInput').value = '1'; document.getElementById('shineMotoInput').value = '1'; document.querySelector('[data-save-shine]').click(); }, v);

  test('V1 Solde Shine saisi : la récurrence prend le montant « Vers le commun » ; changer le plancher la recalcule', () =>
    withApp({ now:NOW, data: data() }, async ({ page, errors }) => {
      await saveShine(page, '1409');
      let d = await stored(page);
      const p = await page.evaluate(() => shineTransferPlan(2026, 10).commun);
      assert.equal(p, 720);
      assert.equal(d.recurring[0].amount, 720);
      assert.equal(d.caTracker.shineRuleId, 'vs');
      await page.evaluate(() => { state.tab='goals'; state.viewY = 2026; state.viewM = 10; rerender(); document.getElementById('caFloorInput').value = '1500'; document.querySelector('[data-save-ca-transfer-settings]').click(); });
      d = await stored(page);
      assert.equal(d.recurring[0].amount, 920);
      assert.deepEqual(errors, []);
    }));

  test('V2 Rien à virer ce mois-ci : l’échéance du mois est ignorée, la règle garde son montant', () =>
    withApp({ now:NOW, data: data() }, async ({ page }) => {
      await saveShine(page, '100');
      const d = await stored(page);
      const r = d.recurring[0];
      assert.equal(r.amount, 1000);
      assert.equal(r.exceptions[String(new Date(D('2026-11-05')).getTime())].skip, true);
      await saveShine(page, '1409');
      const r2 = (await stored(page)).recurring[0];
      assert.equal(r2.amount, 720);
      assert.ok(!r2.exceptions[String(new Date(D('2026-11-05')).getTime())]);
    }));

  test('V3 CA du mois de référence non saisi : la récurrence ne bouge pas', () =>
    withApp({ now:NOW, data: data({ caTracker:{ enabled:true, target:4100, rate:0.375, months:{}, perso:{}, floor:1700, urssaf:0.23, persoBase:153, moto:697, motoEnd:'2027-08', shineMonths:{} } }) }, async ({ page }) => {
      await saveShine(page, '1409');
      assert.equal((await stored(page)).recurring[0].amount, 1000);
    }));

  test('V5 Solde d’un mois déjà passé ressaisi : le montant de la récurrence pour les mois suivants ne bouge pas', () =>
    withApp({ now:'2026-12-05T11:00:00+01:00', data: data({ caTracker:{ target:4100, rate:0.375, months:{ '2026-10':4047, '2026-11':4047 }, perso:{}, floor:1700, urssaf:0.23, persoBase:153, moto:697, motoEnd:'2027-08', shineMonths:{ '2026-12':{ amount:1409, after:false, date:'2026-12-03' } } } }) }, async ({ page, errors }) => {
      await saveShine(page, '1209');
      const d = await stored(page);
      assert.equal(d.recurring[0].amount, 1000);
      assert.deepEqual(Object.keys(d.caTracker.shineMonths).sort(), ['2026-11', '2026-12']);
      assert.deepEqual(errors, []);
    }));
});

test.describe('Rappel de sauvegarde les jours de sauvegarde', () => {
  const many = () => Array.from({length:6}, (_,i)=> tx({ id:'x'+i, amount:10, category:'loisirs', date:D('2026-10-0'+(i+1)) }));
  const shown = (page) => page.evaluate(() => !!document.querySelector('[data-export-backup]'));
  const cases = [
    ['2026-11-05T19:00:00+01:00', true,  'le 5'],
    ['2026-11-04T19:00:00+01:00', true,  'un mercredi'],
    ['2026-11-30T19:00:00+01:00', true,  'le dernier jour du mois'],
    ['2026-11-06T19:00:00+01:00', false, 'un vendredi ordinaire'],
  ];
  for(const [now, expected, label] of cases){
    test(`R1 Sauvegarde de 2 jours : bouton ${expected?'affiché':'masqué'} ${label}`, () =>
      withApp({ now, data: baseData({ transactions: many(), lastExportDate: new Date(new Date(now).getTime() - 2*86400000).toISOString() }) }, async ({ page, errors }) => {
        assert.equal(await shown(page), expected);
        assert.deepEqual(errors, []);
      }));
  }
  test('R2 Déjà sauvegardé aujourd’hui ou « Plus tard » touché : plus de bouton ce jour-là', () =>
    withApp({ now:'2026-11-05T19:00:00+01:00', data: baseData({ transactions: many(), lastExportDate: '2026-11-05T08:00:00.000Z' }) }, async ({ page }) => {
      assert.equal(await shown(page), false);
    }).then(() => withApp({ now:'2026-11-05T19:00:00+01:00', data: baseData({ transactions: many(), lastExportDate: '2026-11-03T08:00:00.000Z' }) }, async ({ page }) => {
      await page.evaluate(() => document.querySelector('[data-snooze-export]').click());
      assert.equal(await shown(page), false);
    })));
});


test.describe('Enveloppes : prorata de février et menu des dépenses', () => {
  test('P1 Février (28 et 29 jours) : tout le reste des enveloppes, quel que soit le jour', () => (async () => {
    const cas = [
      ['2027-02-01T10:00:00+01:00', 1], ['2027-02-28T10:00:00+01:00', 1],
      ['2028-02-01T10:00:00+01:00', 1], ['2028-02-28T10:00:00+01:00', 1], ['2028-02-29T10:00:00+01:00', 1],
    ];
    for(const [now, share] of cas){
      await withApp({ now, data: baseData({ budgets:{ alimentation:600 } }) }, async ({ page, errors }) => {
        const r = await page.evaluate(() => { _forecastCache=null; return computeForecast().envNow; });
        assert.ok(Math.abs(r - 600*share) < 0.01, now + ' → ' + r);
        assert.deepEqual(errors, []);
      });
    }
  })());

});

test.describe('Soldes Shine par mois : mois passés, ancien format et changement d’année', () => {
  const ct = (extra={}) => Object.assign({ target:4100, rate:0.375, months:{}, perso:{}, floor:1700, urssaf:0.23, persoBase:153, moto:697, motoEnd:'2027-08', shineMonths:{} }, extra);
  const data = (caTracker, nextDate = D('2026-11-05')) => baseData({
    customCategories:[ { id:'shc', type:'income', label:'Activité (Shine)', color:'#5FB4C4' } ],
    recurring:[ rule({ id:'vs', type:'income', category:'shc', note:'Virement Shine', amount:1000, nextDate, anchorDay:5 }) ],
    caTracker,
  });
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solde-budget-data-v1')));
  const occ = (s) => String(new Date(D(s)).getTime());
  // y/m : mois du CA affiché dans Objectifs (les virements du 5 sont ceux du mois suivant).
  const saveShineFor = (page, y, m, v) => page.evaluate(([y, m, v]) => { state.tab='goals'; state.viewY = y; state.viewM = m; rerender();
    const ct = state.data.caTracker; const payKey = caMonthKey(m === 11 ? y + 1 : y, (m + 1) % 12);
    const n = parseFloat(v) + (ct.months[caMonthKey(y, m)]||0) * ct.rate * (1 - ct.urssaf) + (payKey <= ct.motoEnd ? ct.moto : 0);
    document.getElementById('shineInput').value = String(Math.round(n*100)/100).replace('.', ',');
    document.getElementById('shineAfterInput').value = '1'; document.getElementById('shineMotoInput').value = '1'; document.querySelector('[data-save-shine]').click(); }, [y, m, v]);

  test('SH1 Solde du 5 décembre saisi alors que janvier a déjà le sien : seule l’échéance du 5 décembre prend le montant calculé', () =>
    withApp({ now:'2026-12-02T11:00:00+01:00', data: data(ct({ months:{ '2026-11':4047, '2026-12':4047 }, shineMonths:{ '2027-01':{ amount:1409, after:false, date:'2026-12-02' } } }), D('2026-12-05')) }, async ({ page, errors }) => {
      await saveShineFor(page, 2026, 10, '2409');
      const d = await stored(page);
      const commun = await page.evaluate(() => shineTransferPlan(2026, 11).commun);
      assert.ok(commun > 0);
      assert.equal(d.recurring[0].amount, 1000);
      assert.deepEqual(d.recurring[0].exceptions[occ('2026-12-05')], { amount: commun });
      assert.ok(!d.recurring[0].exceptions[occ('2027-01-05')]);
      assert.deepEqual(errors, []);
    }));

  test('SH2 Mois antérieur au dernier solde, rien à virer : son échéance est ignorée, la règle garde son montant', () =>
    withApp({ now:'2026-12-02T11:00:00+01:00', data: data(ct({ months:{ '2026-11':4047, '2026-12':4047 }, shineMonths:{ '2027-01':{ amount:1409, after:false, date:'2026-12-02' } } }), D('2026-12-05')) }, async ({ page, errors }) => {
      await saveShineFor(page, 2026, 10, '100');
      const r = (await stored(page)).recurring[0];
      assert.equal(r.amount, 1000);
      assert.deepEqual(r.exceptions[occ('2026-12-05')], { skip:true });
      assert.deepEqual(errors, []);
    }));

  test('SH3 Ancien solde unique saisi le 20 décembre, versement pas reçu : rattaché à janvier de l’année suivante', () =>
    withApp({ now:'2026-12-20T10:00:00+01:00', data: data(ct({ shineMonths:undefined, shine:{ amount:1500, after:false, date:'2026-12-20' } })) }, async ({ page, errors }) => {
      const c = await page.evaluate(() => state.data.caTracker);
      assert.equal('shine' in c, false);
      assert.deepEqual(c.shineMonths, { '2027-01':{ amount:1500, after:false, date:'2026-12-20' } });
      assert.deepEqual(errors, []);
    }));

  test('SH4 Ancien solde : le 5 même ou versement déjà reçu, il reste sur le mois saisi', () => (async () => {
    for(const [snap, key] of [
      [{ amount:1200, after:false, date:'2026-12-05' }, '2026-12'],
      [{ amount:1200, after:true,  date:'2026-12-28' }, '2026-12'],
      [{ amount:1200, after:false, date:'2026-12-31' }, '2027-01'],
    ]){
      await withApp({ now:'2027-01-02T10:00:00+01:00', data: data(ct({ shineMonths:undefined, shine:snap })) }, async ({ page, errors }) => {
        assert.deepEqual(Object.keys(await page.evaluate(() => state.data.caTracker.shineMonths)), [key], snap.date);
        assert.deepEqual(errors, []);
      });
    }
  })());

  test('SH5 29 février 2028 : ancien solde rattaché à mars, calcul de mars avec le CA de février', () =>
    withApp({ now:'2028-02-29T21:00:00+01:00', data: data(ct({ months:{ '2028-02':4000 }, motoEnd:'2027-08', shineMonths:undefined, shine:{ amount:1800, after:false, date:'2028-02-29' } })) }, async ({ page, errors }) => {
      const r = await page.evaluate(() => { const p = shineTransferPlan(2028, 2); return { keys:Object.keys(state.data.caTracker.shineMonths), key:p.key, caY:p.caY, caM:p.caM, hasCa:p.hasCa, moto:p.motoActive }; });
      assert.deepEqual(r, { keys:['2028-03'], key:'2028-03', caY:2028, caM:1, hasCa:true, moto:false });
      assert.deepEqual(errors, []);
    }));

  test('SH6 CA de décembre enregistré : le virement du 5 janvier suivant est recalculé (changement d’année)', () =>
    withApp({ now:'2026-12-31T22:00:00+01:00', data: data(ct({ months:{ '2026-11':4047 }, shineMonths:{ '2026-12':{ amount:1409, after:false, date:'2026-12-03' }, '2027-01':{ amount:4500, after:true, date:'2026-12-31' } } })) }, async ({ page, errors }) => {
      await page.evaluate(() => { state.tab='goals'; state.viewY = 2026; state.viewM = 11; rerender();
        document.getElementById('caInput').value = '4000'; document.querySelector('[data-save-ca]').click(); });
      const d = await stored(page);
      const commun = await page.evaluate(() => shineTransferPlan(2027, 0).commun);
      assert.equal(d.caTracker.months['2026-12'], 4000);
      assert.ok(commun > 0);
      assert.equal(d.recurring[0].amount, commun);
      assert.deepEqual(errors, []);
    }));
});

/* ============ Relevé LCL (CSV) et 1re échéance PRÉVU : dates limites ============ */
test.describe('Relevé LCL : fins de mois, changement d’année, heure de Paris', () => {
  // Relevé fictif au format LCL (solde d'ouverture, opérations, solde de clôture).
  const CSV = [
    '31/12/2026;1000,00;;00000 000000X',
    '02/01/2027;-41,90;Carte;;CB  SUPERMARCHE  1234  31/12/26;;0;Divers',   // achat du 31/12, débité le 2/01
    '04/01/2027;-75,00;Prélèvement;;PRLV SEPA ENERGIE TEST;;;',
    '05/01/2027;-9,99;Carte;;CB  LIBRAIRIE  05/01/27;;0;Divers',
    '05/01/2027;873,11;;00000 000000X',
  ].join('\r\n');
  const data = () => baseData({ transactions:[
    tx({ id:'start', type:'income', amount:1000, category:'ajustement', date:D('2026-12-30') }),
    tx({ id:'cse', amount:42, category:'courses', note:'Courses', date:D('2026-12-31') }),          // arrondi à 42
    tx({ id:'nrj', amount:75, category:'logement', note:'Énergie', date:D('2026-12-23') }),         // saisi 12 jours avant
  ] });

  test('LC1 Lecture : achat carte du 31/12 débité le 2/01 → daté du 31 décembre ; prélèvement à la date du relevé ; soldes lus', () =>
    withApp({ now:'2027-01-06T00:30:00+01:00', data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate((csv) => { const p = parseLclCsv(csv);
        const loc = (iso) => { const d = new Date(iso); return [d.getFullYear(), d.getMonth()+1, d.getDate()]; };
        return { opening:p.opening.amount, closing:p.closing.amount, n:p.ops.length, op:p.ops.map(o=>[loc(o.opDate), loc(o.date), o.amount]) }; }, CSV);
      assert.deepEqual(r, { opening:1000, closing:873.11, n:3, op:[
        [[2026,12,31], [2027,1,2], -41.9],
        [[2027,1,4], [2027,1,4], -75],
        [[2027,1,5], [2027,1,5], -9.99] ] });
      // 29 février dans le libellé d'un achat carte (année bissextile) : date conservée.
      const leap = await page.evaluate(() => { const d = new Date(parseLclCsv('01/03/2028;-3,50;Carte;;CB  CAFE  29/02/28;;0;Divers').ops[0].opDate); return [d.getFullYear(), d.getMonth()+1, d.getDate()]; });
      assert.deepEqual(leap, [2028,2,29]);
      assert.equal(await page.evaluate(() => parseLclCsv('aucune ligne utile')), null);
      assert.deepEqual(errors, []);
    }));

  test('LC2 Rapprochement à cheval sur l’année : arrondi corrigé, saisie 12 jours avant recalée, manquante ajoutée au bon mois, solde = clôture', () =>
    withApp({ now:'2027-01-06T00:30:00+01:00', data: data() }, async ({ page, errors }) => {
      const r = await page.evaluate((csv) => {
        const p = parseLclCsv(csv), res = reconcileBank(p, 'main');
        applyBankImport({ result:res, accountId:'main', fix:{}, add:{ [res.missing[0]]:'loisirs' } });
        const get = id => state.data.transactions.find(t=>t.id===id);
        const added = state.data.transactions.filter(t=>t.bankRef && !['cse','nrj'].includes(t.id));
        const loc = (iso) => { const d = new Date(iso); return [d.getFullYear(), d.getMonth()+1, d.getDate()]; };
        const again = reconcileBank(parseLclCsv(csv), 'main');
        return { missing:res.missing.length, cse:get('cse').amount, nrjDate:loc(get('nrj').date),
          added: added.map(t=>[t.note, t.amount, t.category, loc(t.date)]),
          bal: Math.round(appBalanceAt(p.closing.date, 'main')*100)/100,
          again: { already:again.already, matches:again.matches.length, missing:again.missing.length } };
      }, CSV);
      assert.equal(r.missing, 1);
      assert.equal(r.cse, 41.9);                                  // arrondi corrigé, reste en décembre
      assert.deepEqual(r.nrjDate, [2027,1,4]);                    // recalé sur la date du prélèvement
      assert.deepEqual(r.added, [['Librairie', 9.99, 'loisirs', [2027,1,5]]]);
      assert.equal(r.bal, 873.11);
      assert.deepEqual(r.again, { already:3, matches:0, missing:0 }); // ré-import : aucun doublon
      assert.deepEqual(errors, []);
    }));

  test('LC3 Appli rechargée après l’import (1er du mois à 0h30) : démarrage sans erreur, liens bancaires conservés', async () => {
    let saved;
    await withApp({ now:'2027-01-06T00:30:00+01:00', data: data() }, async ({ page }) => {
      saved = await page.evaluate((csv) => { const res = reconcileBank(parseLclCsv(csv), 'main');
        applyBankImport({ result:res, accountId:'main', fix:{}, add:{} }); return JSON.parse(localStorage.getItem('solde-budget-data-v1')); }, CSV);
    });
    await withApp({ now:'2027-02-01T00:30:00+01:00', data: saved }, async ({ page, errors }) => {
      const n = await page.evaluate(() => state.data.transactions.filter(t=>t.bankRef).length);
      assert.equal(n, 2);
      assert.deepEqual(errors, []);
    });
  });
});

test.describe('1re échéance future : PRÉVU jusqu’à sa date (création et données existantes)', () => {
  const abo = (date) => tx({ id:'f', amount:20, category:'abonnements', note:'Abo test', date:D(date), recurringId:'r1' });
  const open = (now, txs, nextDate, anchorDay) => openApp({ now, data: baseData({ transactions:txs, recurring:[ rule({ id:'r1', amount:20, nextDate:D(nextDate), anchorDay }) ] }) });
  const snap = (page) => page.evaluate(() => ({ tx: state.data.transactions.map(t=>t.id+'@'+t.date.slice(0,10)).sort(), next: state.data.recurring[0].nextDate.slice(0,10) }));

  test('PV1 Données existantes : seule échéance enregistrée en avance (31 janvier, règle au 28 février) → remise en PRÉVU au 31', async () => {
    const app = await open('2026-11-24T00:30:00+01:00', [abo('2027-01-31')], '2027-02-28', 31);
    try{
      assert.deepEqual(await snap(app.page), { tx:[], next:'2027-01-31' });
      assert.deepEqual(app.errors, []);
    } finally { await app.close(); }
  });

  test('PV2 Rien n’est touché : échéance du jour même (0h30 heure de Paris), ou règle avec un historique', async () => {
    let app = await open('2026-11-24T00:30:00+01:00', [abo('2026-11-24')], '2026-12-24', 24);
    try{ assert.deepEqual(await snap(app.page), { tx:['f@2026-11-24'], next:'2026-12-24' }); assert.deepEqual(app.errors, []); } finally { await app.close(); }
    app = await open('2026-11-24T00:30:00+01:00', [abo('2026-12-10'), tx({ id:'p', amount:20, category:'abonnements', date:D('2026-10-10'), recurringId:'r1' })], '2027-01-10', 10);
    try{ assert.deepEqual(await snap(app.page), { tx:['f@2026-12-10', 'p@2026-10-10'], next:'2027-01-10' }); assert.deepEqual(app.errors, []); } finally { await app.close(); }
  });

  test('PV3 Récurrence créée pour le 29 février 2028 : PRÉVU, puis une seule transaction ce jour-là (1h05, comme Y7), prochaine au 29 mars', async () => {
    let app = await openApp({ now:'2028-02-10T21:00:00+01:00', data: baseData() });
    let saved;
    try{
      const { page } = app;
      await page.evaluate(() => { txFormState = { type:'expense', category:'abonnements', date:'2028-02-29', recurring:true, frequency:'monthly', note:'Abo bissextile', amount:'12', editingId:null, photo:null, accountId:'main' }; state.txAdvancedOpen = true; setState({ modal:'addTx' }); });
      await page.fill('#txAmount', '12').catch(()=>{});
      await page.evaluate(() => { txFormState.amount = 12; document.querySelector('[data-submit-tx]').click(); });
      const r = await page.evaluate(() => ({ n: state.data.transactions.length, rules: state.data.recurring.map(r=>[r.note, r.nextDate.slice(0,10), r.anchorDay]) }));
      assert.deepEqual(r, { n:0, rules:[['Abo bissextile', '2028-02-29', 29]] });
      assert.deepEqual(app.errors, []);
      saved = await page.evaluate(() => state.data);
    } finally { await app.close(); }
    app = await openApp({ now:'2028-02-29T01:05:00+01:00', data: saved });
    try{
      const r = await app.page.evaluate(() => ({ tx: state.data.transactions.filter(t=>t.note==='Abo bissextile').map(t=>t.date.slice(0,10)), next: state.data.recurring[0].nextDate.slice(0,10) }));
      assert.deepEqual(r, { tx:['2028-02-29'], next:'2028-03-29' });
      assert.deepEqual(app.errors, []);
    } finally { await app.close(); }
  });
});

test.describe('Retrait d’épargne rattaché à un objectif : récurrences, fins de mois, 29 février', () => {
  const goalsOf = (current) => [{ id:'g2', name:'Réserve test', target:5000, current, color:'#7FB685', accountId:'main' }];
  // Saisie par le formulaire (comme PV3) : revenu « Retrait d’épargne » pris sur l’objectif g2.
  const submitWithdraw = (page, o) => page.evaluate((o) => {
    txFormState = { type:'income', category:'epargne_retour', date:o.date, recurring:!!o.recurring, frequency:'monthly', note:'Retrait test', amount:String(o.amount), editingId:null, photo:null, accountId:'main', goalId:'g2' };
    state.txAdvancedOpen = true; setState({ modal:'addTx' });
    txFormState.amount = o.amount; document.querySelector('[data-submit-tx]').click();
  }, o);
  const snap = (page) => page.evaluate(() => ({ goal: state.data.goals[0].current,
    tx: state.data.transactions.filter(t=>t.category==='epargne_retour').map(t=>t.date.slice(0,10)+'/'+t.amount+'/'+(t.goalId||'-')).sort() }));

  test('RE1 Retrait mensuel créé le 31 janvier : l’échéance du 28 février (2027) baisse aussi l’objectif', async () => {
    let app = await openApp({ now:'2027-01-31T21:00:00+01:00', data: baseData({ goals: goalsOf(3000) }) });
    let saved;
    try{
      await submitWithdraw(app.page, { date:'2027-01-31', amount:300, recurring:true });
      assert.deepEqual(await snap(app.page), { goal:2700, tx:['2027-01-31/300/g2'] });
      assert.equal(await app.page.evaluate(() => state.data.recurring[0].nextDate.slice(0,10)), '2027-02-28');
      assert.deepEqual(app.errors, []);
      saved = await app.page.evaluate(() => state.data);
    } finally { await app.close(); }
    app = await openApp({ now:'2027-03-01T08:00:00+01:00', data: saved });   // 1er du mois, mois précédent rempli
    try{
      assert.deepEqual(await snap(app.page), { goal:2400, tx:['2027-01-31/300/g2', '2027-02-28/300/g2'] });
      assert.equal(await app.page.evaluate(() => state.data.recurring[0].nextDate.slice(0,10)), '2027-03-31');
      assert.deepEqual(app.errors, []);
    } finally { await app.close(); }
  });

  test('RE2 Changement d’année : retrait du 31 décembre puis du 31 janvier ; l’objectif ne passe jamais sous zéro', async () => {
    let app = await openApp({ now:'2026-12-31T23:30:00+01:00', data: baseData({ goals: goalsOf(500) }) });
    let saved;
    try{
      await submitWithdraw(app.page, { date:'2026-12-31', amount:300, recurring:true });
      assert.deepEqual(await snap(app.page), { goal:200, tx:['2026-12-31/300/g2'] });
      saved = await app.page.evaluate(() => state.data);
    } finally { await app.close(); }
    app = await openApp({ now:'2027-02-01T10:00:00+01:00', data: saved });
    try{
      assert.deepEqual(await snap(app.page), { goal:0, tx:['2026-12-31/300/g2', '2027-01-31/300/g2'] });
      assert.deepEqual(app.errors, []);
    } finally { await app.close(); }
  });

  test('RE3 Retrait ponctuel le 29 février 2028 (0h30, heure de Paris) : montant modifié, l’objectif suit l’écart', async () => {
    await withApp({ now:'2028-02-29T00:30:00+01:00', data: baseData({ goals: goalsOf(1000) }) }, async ({ page, errors }) => {
      await submitWithdraw(page, { date:'2028-02-29', amount:250 });
      assert.deepEqual(await snap(page), { goal:750, tx:['2028-02-29/250/g2'] });
      const id = await page.evaluate(() => state.data.transactions[0].id);
      await page.evaluate((id) => openEditTx(id), id);
      await page.fill('#txAmount', '400');
      await page.click('[data-submit-tx]');
      assert.deepEqual(await snap(page), { goal:600, tx:['2028-02-29/400/g2'] });
      assert.deepEqual(errors, []);
    });
  });
});

/* ============ Défis du mois : changement d'année, 29 février, heure de Paris, anciennes données ============ */
test.describe('Défis du mois : fins de mois, changement d’année, 29 février, heure de Paris', () => {
  const st = (page, c, y, m) => page.evaluate(({ c, y, m }) => { const s = challengeStatus(c, y, m); return { won:s.won, lost:s.lost, past:s.past }; }, { c, y, m });
  const capAutres = { kind:'cap', cat:'autres_d', limit:150 };

  test('DF1 Défi de décembre : pas encore réussi le 31 à 23h30, réussi le 1er janvier à 0h30 (heure de Paris) ; dépense du 31 comptée en décembre', async () => {
    const data = baseData({ budgets:{ autres_d:150 }, rolloverEnabled:false, challenges:{ '2026-12':[capAutres] },
      transactions:[ tx({ amount:100, category:'autres_d', date:D('2026-12-31') }), tx({ amount:60, category:'autres_d', date:D('2027-01-01') }) ] });
    await withApp({ now:'2026-12-31T23:30:00+01:00', data: Object.assign({}, data, { lastRolloverCheck:'2026-11' }) }, async ({ page, errors }) => {
      assert.deepEqual(await st(page, capAutres, 2026, 11), { won:false, lost:false, past:false });
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2027-01-01T00:30:00+01:00', data: Object.assign({}, data, { lastRolloverCheck:'2026-11' }) }, async ({ page, errors }) => {
      assert.deepEqual(await st(page, capAutres, 2026, 11), { won:true, lost:false, past:true });
      assert.equal(await page.evaluate(() => challengeStreak()), 1);
      assert.deepEqual(errors, []);
    });
  });

  test('DF2 Janvier : défi proposé d’après décembre de l’année d’avant ; série comptée sur deux années, jamais avant décembre 2026', async () => {
    await withApp({ now:'2027-01-10T10:00:00+01:00', data: baseData({ budgets:{ autres_d:150, loisirs:100 }, rolloverEnabled:false, lastRolloverCheck:'2027-0',
      transactions:[ tx({ amount:130, category:'loisirs', date:D('2026-12-20') }), tx({ amount:20, category:'autres_d', date:D('2026-12-05') }),
        tx({ amount:20, category:'autres_d', date:D('2026-11-05') }) ],
      challenges:{ '2026-11':[{ kind:'green' }], '2026-12':[{ kind:'cap', cat:'autres_d', limit:150 }] } }) }, async ({ page, errors }) => {
      const p = await page.evaluate(() => { const c = proposeChallenge(2027, 0); return { kind:c.kind, cat:c.cat, limit:c.limit }; });
      assert.deepEqual(p, { kind:'cap', cat:'loisirs', limit:100 });
      assert.equal(await page.evaluate(() => challengeStreak()), 1);          // novembre 2026 non compte
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2027-02-01T00:30:00+01:00', data: baseData({ budgets:{ autres_d:150, loisirs:100 }, rolloverEnabled:false, lastRolloverCheck:'2027-0',
      transactions:[ tx({ amount:20, category:'autres_d', date:D('2026-12-05') }), tx({ amount:40, category:'loisirs', date:D('2027-01-31') }) ],
      challenges:{ '2026-12':[{ kind:'cap', cat:'autres_d', limit:150 }], '2027-01':[{ kind:'green' }, { kind:'reste', min:50 }] } }) }, async ({ page, errors }) => {
      assert.equal(await page.evaluate(() => challengeStreak()), 2);
      assert.deepEqual(errors, []);
    });
  });

  test('DF3 Février 2028 (29 jours) : dépense du 29 comptée, défi « reste » jugé au 1er mars à 0h30 seulement', async () => {
    const reste = { kind:'reste', min:50 };
    const data = baseData({ budgets:{ loisirs:100 }, rolloverEnabled:false, challenges:{ '2028-02':[reste] },
      transactions:[ tx({ amount:30, category:'loisirs', date:D('2028-02-10') }), tx({ amount:25, category:'loisirs', date:D('2028-02-29') }) ] });
    await withApp({ now:'2028-02-29T23:00:00+01:00', data: Object.assign({}, data, { lastRolloverCheck:'2028-1' }) }, async ({ page, errors }) => {
      assert.deepEqual(await st(page, reste, 2028, 1), { won:false, lost:true, past:false });   // reste 45 < 50
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2028-03-01T00:30:00+01:00', data: Object.assign({}, data, { lastRolloverCheck:'2028-1' }) }, async ({ page, errors }) => {
      assert.deepEqual(await st(page, reste, 2028, 1), { won:false, lost:true, past:true });
      assert.equal(await page.evaluate(() => challengeStreak()), 0);
      assert.deepEqual(errors, []);
    });
  });

  test('DF4 Anciennes données : objet seul, « aucun défi », genres retirés, plus de 2 défis, mois sans choix', async () => {
    await withApp({ now:'2027-03-15T10:00:00+01:00', data: baseData({ budgets:{ autres_d:150 }, rolloverEnabled:false, lastRolloverCheck:'2027-2',
      challenges:{ '2026-12':{ kind:'cap', cat:'autres_d', limit:150 }, '2027-01':{ kind:'none' },
        '2027-02':[{ kind:'nospend', days:10 }, { kind:'green' }, { kind:'cap', cat:'autres_d', limit:120 }, { kind:'reste', min:20 }] } }) }, async ({ page, errors }) => {
      const r = await page.evaluate(() => [[2026, 11], [2027, 0], [2027, 1], [2027, 2]].map(([y, m]) => currentChallenges(y, m).map(c=>c.kind)));
      assert.deepEqual(r, [['cap'], [], ['green', 'cap'], ['green']]);
      assert.equal(await page.evaluate(() => challengeStreak()), 0);
      assert.deepEqual(errors, []);
    });
  });
});

/* ============ Projection des enveloppes au rythme du mois (14/12/2026) : fins de mois, 29 février, heure de Paris ============ */
test.describe('Projection « Il me reste » au rythme du mois : fins de mois, 29 février, heure de Paris', () => {
  const proj = (page, r, y, m) => page.evaluate(({ r, y, m }) => envProjection(r, y, m), { r, y, m });

  test('EP1 Février 2028 (29 jours) : dès le 1er, au moins 7 jours au diviseur (15/12/2026), le 7 = 14/7×29, et le 29 = dépensé', async () => {
    const data = baseData({ rolloverEnabled:false, lastRolloverCheck:'2028-1' });
    await withApp({ now:'2028-02-06T23:30:00+01:00', data }, async ({ page, errors }) => {
      assert.equal(await proj(page, { limit:100, spent:14 }, 2028, 1), 58);           // le 6 : 14 / 7 × 29 (pas 14 / 6)
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2028-02-01T00:30:00+01:00', data }, async ({ page, errors }) => {
      assert.equal(await proj(page, { limit:100, spent:14 }, 2028, 1), 58);           // le 1er : 14 / 7 × 29, pas 14 × 29
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2028-02-07T00:30:00+01:00', data }, async ({ page, errors }) => {
      assert.equal(await proj(page, { limit:100, spent:14 }, 2028, 1), 58);           // 14 / 7 × 29
      assert.equal(await proj(page, { limit:100, spent:14 }, 2028, 0), null);         // mois passé
      assert.equal(await proj(page, { limit:100, spent:0 }, 2028, 1), null);          // rien dépensé
      assert.equal(await proj(page, { limit:100, spent:101 }, 2028, 1), null);        // déjà dépassée
      assert.equal(await proj(page, { limit:0, spent:10 }, 2028, 1), null);           // sans limite
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2028-02-29T23:30:00+01:00', data }, async ({ page, errors }) => {
      assert.equal(await proj(page, { limit:100, spent:58 }, 2028, 1), 58);
      assert.deepEqual(errors, []);
    });
  });

  test('EP2 Changement d’année : 31 décembre à 23h30 = dépensé ; 1er janvier à 0h30, plus rien pour décembre ni pour janvier', async () => {
    const data = baseData({ rolloverEnabled:false, lastRolloverCheck:'2026-11' });
    await withApp({ now:'2026-12-31T23:30:00+01:00', data }, async ({ page, errors }) => {
      assert.equal(await proj(page, { limit:200, spent:155 }, 2026, 11), 155);
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2027-01-01T00:30:00+01:00', data }, async ({ page, errors }) => {
      assert.equal(await proj(page, { limit:200, spent:155 }, 2026, 11), null);
      assert.equal(Math.round(await proj(page, { limit:200, spent:20 }, 2027, 0)), 89);   // 20 / 7 × 31 dès le 1er
      assert.deepEqual(errors, []);
    });
  });

  test('EP3 Février 2027 (28 jours), accueil : barre hachurée corail au-delà de la limite, verte en dessous, rien pour une enveloppe dépassée', () =>
    withApp({ now:'2027-02-14T10:00:00+01:00', data: baseData({ budgets:{ loisirs:100, alimentation:400, autres_d:50 }, rolloverEnabled:false, lastRolloverCheck:'2027-1',
      transactions:[ tx({ amount:70, category:'loisirs', date:D('2027-02-10') }), tx({ amount:140, category:'alimentation', date:D('2027-02-03') }),
        tx({ amount:60, category:'autres_d', date:D('2027-02-12') }), tx({ amount:90, category:'loisirs', date:D('2027-01-31') }) ] }) }, async ({ page, errors }) => {
      const bars = await page.evaluate(() => Object.fromEntries(['loisirs', 'alimentation', 'autres_d'].map(id => {
        const p = document.querySelector(`[data-env-pad="${id}"] [data-env-proj]`);
        return [id, p ? { w:p.style.width, coral:/coral/.test(p.getAttribute('style')) } : null];
      })));
      assert.deepEqual(bars, {
        loisirs: { w:'100%', coral:true },          // 70 / 14 × 28 = 140 > 100 (dépense du 31 janvier non comptée)
        alimentation: { w:'70%', coral:false },     // 140 / 14 × 28 = 280 sur 400
        autres_d: null,                             // 60 > 50 : déjà dépassée
      });
      assert.deepEqual(errors, []);
    }));
});

/* ============ Verdict des objectifs (14/12/2026) : tolérance de 20 €, « hors surplus » ============ */
test.describe('Verdict des objectifs : tolérance de 20 €, « hors surplus », fin de mois', () => {
  const verdict = (page, id) => page.evaluate((id) => {
    const g = state.data.goals.find(x=>x.id===id); const f = goalForecast(g);
    return { gap: f.gap, text: goalVerdict(g, f, 'mars 2027').replace(/<[^>]+>/g, '').replace(/\s/g, ' ') };
  }, id);
  const goals = (cur) => [
    { id:'gp', name:'Voyage Pérou', target:1000, current:cur, deadline:D('2027-03-31'), accountId:'main' },
    { id:'gv', name:'Vélo', target:1000, current:cur, deadline:D('2027-03-31'), accountId:'main' },
  ];

  test('GV1 Il manque 20 € : objectif tenu, affiché à la cible ; 21 € : « il manquera 21 € », « hors surplus » pour le seul objectif qui reçoit le surplus', async () => {
    await withApp({ now:'2027-02-28T23:30:00+01:00', data: baseData({ goals: goals(980), rolloverEnabled:false, lastRolloverCheck:'2027-1' }) }, async ({ page, errors }) => {
      const p = await verdict(page, 'gp');
      assert.equal(p.gap, -20);
      assert.match(p.text, /En mars 2027 : ≈ 1 000 € · objectif tenu/);
      assert.doesNotMatch(p.text, /hors surplus/);
      assert.deepEqual(errors, []);
    });
    await withApp({ now:'2027-02-28T23:30:00+01:00', data: baseData({ goals: goals(979), rolloverEnabled:false, lastRolloverCheck:'2027-1' }) }, async ({ page, errors }) => {
      const p = await verdict(page, 'gp'), v = await verdict(page, 'gv');
      assert.match(p.text, /≈ 979 € hors surplus · il manquera 21 €/);
      assert.match(v.text, /≈ 979 € · il manquera 21 €/);
      assert.doesNotMatch(v.text, /hors surplus/);
      assert.deepEqual(errors, []);
    });
  });

  test('GV2 Surplus envoyé au commun : plus aucun « hors surplus »', () =>
    withApp({ now:'2027-03-01T00:30:00+01:00', data: baseData({ goals: goals(500), caTracker:{ surplusGoal:'commun' }, rolloverEnabled:false, lastRolloverCheck:'2027-2' }) }, async ({ page, errors }) => {
      const p = await verdict(page, 'gp');
      assert.match(p.text, /≈ 500 € · il manquera 500 €/);
      assert.doesNotMatch(p.text, /hors surplus/);
      assert.deepEqual(errors, []);
    }));
});

/* ============ « Fichier du mois » et carte compacte des défis (19/12/2026) : fins de mois, 29 février, heure de Paris ============ */
test.describe('Fichier du mois et carte des défis : changement de mois, d’année, 29 février, heure de Paris', () => {
  const synchro = { 'solde-sync-config': JSON.stringify({ url:'https://fake.supabase.co', foyer:'f', session:{ access_token:'x' }, key:'k', role:'principal' }) };
  const cinq = ym => Array.from({ length:6 }, (_, i) => tx({ amount:10 + i, category:'alimentation', date:D(`${ym}-1${i}`) }));
  const rappel = (now, extra) => withAppValue({ now, storage:synchro, data: baseData(Object.assign({ transactions:cinq('2026-11') }, extra)) });
  async function withAppValue(opts){
    let v; await withApp(opts, async ({ page, errors }) => { v = await page.evaluate(() => exportReminderMsg()); assert.deepEqual(errors, []); });
    return v;
  }

  test('FM1 Changement d’année : fichier fait le 31 décembre à 23h30 → rien à refaire en décembre ; en janvier, rappel le 5 à 0h30, pas le 4 à 23h30', async () => {
    const x = { lastExportDate:'2026-12-31T22:30:00.000Z' };
    assert.equal(await rappel('2026-12-31T23:45:00+01:00', x), null);
    assert.equal(await rappel('2027-01-04T23:30:00+01:00', x), null);
    assert.equal(await rappel('2027-01-05T00:30:00+01:00', x), 'Fichier du mois');
  });

  test('FM2 Fichier fait le 1er février à 0h30 (encore le 31 janvier en UTC) : il compte pour février ; un fichier de février de l’année d’avant ne compte pas', async () => {
    assert.equal(await rappel('2027-02-06T10:00:00+01:00', { lastExportDate:'2027-01-31T23:30:00.000Z' }), null);
    assert.equal(await rappel('2028-02-06T10:00:00+01:00', { lastExportDate:'2027-02-10T10:00:00.000Z' }), 'Fichier du mois');
  });

  test('FM3 Fichier fait le 29 février 2028 : rien ce jour-là, rappel le 5 mars ; « Plus tard » jusqu’au 7 inclus', async () => {
    const x = { lastExportDate:'2028-02-29T10:00:00.000Z' };
    assert.equal(await rappel('2028-02-29T20:00:00+01:00', x), null);
    assert.equal(await rappel('2028-03-05T10:00:00+01:00', x), 'Fichier du mois');
    const plusTard = Object.assign({ exportReminderSnooze:'2028-03-07' }, x);
    assert.equal(await rappel('2028-03-07T23:30:00+01:00', plusTard), null);
    assert.equal(await rappel('2028-03-08T00:30:00+01:00', plusTard), 'Fichier du mois');
  });

  test('DF5 Carte compacte chez Julie : « en bonne voie » le 31 décembre à 23h30, « réussi » le 1er janvier à 0h30 ; perdu, à surveiller', async () => {
    const carte = async (now, depense) => {
      let t;
      await withApp({ now, storage:{ 'solde-simple':'1' }, data: baseData({ budgets:{ autres_d:150 }, rolloverEnabled:false, lastRolloverCheck:'2026-11',
        challenges:{ '2026-12':[{ kind:'cap', cat:'autres_d', limit:150 }] }, transactions:[ tx({ amount:depense, category:'autres_d', date:D('2026-12-31') }) ] }) }, async ({ page, errors }) => {
        await page.evaluate(() => setState({ tab:'budgets', monthlyRecapOpen:false, viewY:2026, viewM:11 }));
        t = await page.textContent('.challenge-card');
        assert.deepEqual(errors, []);
      });
      return t;
    };
    assert.match(await carte('2026-12-31T23:30:00+01:00', 30), /1 défi en bonne voie/);
    assert.match(await carte('2026-12-31T23:30:00+01:00', 120), /1 défi à surveiller/);      // 80 % pile
    assert.match(await carte('2026-12-31T23:30:00+01:00', 151), /1 défi perdu/);
    assert.match(await carte('2027-01-01T00:30:00+01:00', 150), /Défi réussi, bravo/);         // limite pile : tenu
    assert.match(await carte('2027-01-01T00:30:00+01:00', 151), /1 défi perdu/);
  });
});
