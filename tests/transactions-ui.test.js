// Onglet Transactions refait au style de l'accueil. Données fictives.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp, closeBrowser, baseData } = require('./harness');

test.after(closeBrowser);
const D = (s) => new Date(s + 'T00:00:00.000Z').toISOString();
const tx = (o) => Object.assign({ id:Math.random().toString(36).slice(2), type:'expense', accountId:'main', note:'' }, o);

test('T1 Transactions : tuiles du mois justes même passées masquées, recherche qui garde le focus', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({
    lastRolloverCheck:'2026-9',
    recurring:[{ id:'r1', type:'expense', amount:15, category:'abonnements', note:'Abo test', frequency:'monthly', accountId:'main', nextDate:D('2026-10-25') }],
    transactions:[
      tx({ amount:2000, type:'income', category:'salaire', note:'Salaire', date:D('2026-10-01') }),
      tx({ amount:688, category:'alimentation', note:'Costco', date:D('2026-10-20') }),
      tx({ amount:60, category:'transport', note:'Essence', date:D('2026-10-21') }),
    ],
  }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="transactions"]');
    let sum = await page.textContent('.env-page');
    assert.match(sum, /Revenus\s*2\s000,00\s€\s*1 à ce jour/);
    assert.match(sum, /Dépenses\s*748,00\s€\s*2 à ce jour/);
    assert.match(sum, /Gagné ce mois\s*· estimé\s*\+1\s237,00\s€/);   // 2 000 − 748 − 15 d'abonnement prévu
    assert.match(sum, /Entrées à venir\s*—/);
    assert.match(sum, /Sorties à venir\s*−15,00\s€/);
    assert.equal(await page.$('#txSearch'), null);                   // la recherche est derrière la loupe
    assert.equal(await page.$('.tx-list-card'), null);               // la liste est repliée
    await page.click('[data-toggle-txsearch]');
    await page.click('#txSearch');
    await page.keyboard.type('Cost');
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'txSearch');
    sum = await page.textContent('.env-page');
    assert.match(sum, /Selon ta recherche[\s\S]*−688,00\s€/);
    assert.match(sum, /Dépenses\s*688,00\s€/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T2 Dépenses du mois : même total sur l’accueil, dans Transactions et sur la ligne du mois', async () => {
  const D = (s) => new Date(s + 'T00:00:00.000Z').toISOString();
  const app = await openApp({ now:'2026-11-15T10:00:00+01:00', data: baseData({
    budgets:{ alimentation:600 }, lastRolloverCheck:'2026-10',
    recurring:[{ id:'r1', type:'expense', amount:100, category:'abonnements', note:'Abo test', frequency:'monthly', accountId:'main', nextDate:'2026-11-25T00:00:00.000Z' }],
    transactions:[
      { id:'i1', type:'income', amount:3000, category:'salaire', note:'', accountId:'main', date:D('2026-11-01') },
      { id:'e1', type:'expense', amount:200, category:'alimentation', note:'', accountId:'main', date:D('2026-11-05') },
      { id:'s1', type:'expense', amount:500, category:'epargne', note:'Épargne', accountId:'main', date:D('2026-11-09') },
    ],
  }) });
  const { page, errors } = app;
  const num = s => Number(String(s).replace(/[^\d]/g, ''));
  try{
    const stats = await page.evaluate(() => { const s = computeMonthStats(); return { expense: Math.round(s.expense), up: Math.round(s.expenseUpcoming) }; });
    await page.click('[data-tab="transactions"]');
    const tiles = await page.$$eval('.tx-tile .mono', els => els.map(e => e.textContent));
    const paid = num(tiles[1]) / 100, up = stats.up;
    assert.equal(paid, 200);                                  // l'épargne n'est pas une dépense
    assert.equal(paid + up, stats.expense);                   // payé + à venir = dépenses de l'accueil
    await page.click('[data-txtrend]');                          // la tuile « Gagné » ouvre les derniers mois
    const chart = (await page.textContent('.trend-rows')).replace(/\s+/g,' ');   // ligne du mois : revenus − mêmes dépenses
    const net = 3000 - stats.expense;
    assert.equal(num(tiles[3]) / 100, up);                     // Sorties à venir = à venir de l'accueil
    assert.equal(num(await page.textContent('.tx-big')) / 100, net);   // grande carte Gagné = estimé du graphique
    assert.match(chart, new RegExp(`Novembre\\s*· estimé \\+${net.toLocaleString('fr-FR').replace(/\s/g,'\\s')}\\s€`));
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T3 Onglet Accueil : revient toujours au mois en cours, en haut, enveloppes refermées', async () => {
  const app = await openApp({ now:'2026-11-21T10:00:00+01:00', data: baseData({ budgets:{ alimentation:600 }, lastRolloverCheck:'2026-10',
    transactions:[{ id:'e1', type:'expense', amount:200, category:'alimentation', note:'', accountId:'main', date:D('2026-11-05') }] }) });
  const { page, errors } = app;
  try{
    await page.evaluate(() => { state.viewY = 2027; state.viewM = 2; state.envOpen = 'alimentation'; rerender(); });
    await page.click('.tabbar [data-tab="dashboard"]');                 // déjà sur l'accueil
    await page.waitForTimeout(50);
    let st = await page.evaluate(() => ({ y: state.viewY, m: state.viewM, env: state.envOpen, sy: window.scrollY }));
    assert.deepEqual(st, { y:2026, m:10, env:null, sy:0 });
    await page.click('.tabbar [data-tab="budgets"]');
    await page.evaluate(() => { state.viewM = 0; state.viewY = 2027; rerender(); });
    await page.click('.tabbar [data-tab="dashboard"]');
    st = await page.evaluate(() => ({ tab: state.tab, y: state.viewY, m: state.viewM }));
    assert.deepEqual(st, { tab:'dashboard', y:2026, m:10 });
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T4 Ajout depuis une enveloppe de l’accueil : la page reste en place', async () => {
  const many = Array.from({length:8}, (_,i)=>({ id:'x'+i, type:'expense', amount:10, category:'alimentation', note:'', accountId:'main', date:D('2026-11-0'+(i+1)) }));
  const app = await openApp({ now:'2026-11-21T10:00:00+01:00', data: baseData({ budgets:{ alimentation:600, loisirs:100, transport:100, sante:100, shopping:100 }, lastRolloverCheck:'2026-10', transactions: many }) });
  const { page, errors } = app;
  try{
    await page.setViewportSize({ width:390, height:600 });
    const y0 = 0;                                                     // page fixe : rien ne défile
    await page.evaluate(() => document.querySelector('[data-envelopes] [data-env-pad="alimentation"]').click());
    for(const k of ['1','2']) await page.click(`[data-pad-key="${k}"]`);
    await page.click('[data-envpad-add]');
    await page.waitForTimeout(450);
    assert.equal(await page.evaluate(() => state.envPadOpen), false);
    assert.equal(await page.evaluate(() => state.data.transactions.filter(t => t.amount===12).length), 1);
    assert.equal(await page.evaluate(() => window.scrollY), y0);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T5 Transactions : une carte résumé, la liste s’ouvre dans une feuille par-dessus et se referme', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({ lastRolloverCheck:'2026-9',
    recurring:[{ id:'r1', type:'expense', amount:15, category:'abonnements', note:'Abo test', frequency:'monthly', accountId:'main', nextDate:D('2026-10-25') }],
    transactions:[
      tx({ id:'s', amount:2000, type:'income', category:'salaire', note:'Salaire', date:D('2026-10-01') }),
      tx({ id:'c', amount:688, category:'alimentation', note:'Costco', date:D('2026-10-20') }),
    ] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="transactions"]');
    assert.equal(await page.$('.tx-list-card'), null);
    await page.click('[data-txlist="income"]');
    let txt = await page.textContent('.tx-list-card');
    assert.match(txt, /Salaire/); assert.doesNotMatch(txt, /Costco/);
    assert.ok(await page.$('.panel-sheet.panel-tx'));                  // feuille par-dessus la carte
    await page.click('.panel-sheet [data-txlist="upcoming"]');
    txt = await page.textContent('.tx-list-card');
    assert.match(txt, /Abo test/); assert.doesNotMatch(txt, /Costco|Salaire/);
    await page.click('.panel-sheet [data-txlist="all"]');
    txt = await page.textContent('.tx-list-card');
    assert.match(txt, /Costco/); assert.match(txt, /Salaire/);
    await page.click('[data-close-x-panel="tx"]');                    // la croix referme
    assert.equal(await page.$('.tx-list-card'), null);
    // La loupe ouvre la feuille avec la recherche
    await page.click('[data-toggle-txsearch]');
    await page.fill('#txSearch', 'Costco');
    txt = await page.textContent('.tx-list-card');
    assert.match(txt, /Costco/); assert.doesNotMatch(txt, /Salaire/);
    await page.click('[data-close-x-panel="tx"]');
    // Toucher un mois des derniers mois (tuile « Gagné ») y emmène et referme la feuille
    await page.click('[data-txtrend]');
    await page.click('[data-trend-month="2026-8"]');
    assert.deepEqual(await page.evaluate(() => [state.viewY, state.viewM, !!state.txTrendOpen]), [2026, 8, false]);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T6 Accueil : changer de mois (flèches, Aujourd’hui) remet la page en haut, enveloppes refermées', async () => {
  const app = await openApp({ now:'2026-11-21T10:00:00+01:00', data: baseData({ budgets:{ alimentation:600, loisirs:100, transport:100, sante:100, shopping:100 }, lastRolloverCheck:'2026-10',
    transactions:[{ id:'e1', type:'expense', amount:200, category:'alimentation', note:'', accountId:'main', date:D('2026-11-05') }] }) });
  const { page, errors } = app;
  try{
    await page.setViewportSize({ width:390, height:600 });
    for(const sel of ['[data-move="1"]', '[data-move="-1"]', '[data-goto-today]']){
      await page.evaluate(() => { state.envOpen = 'alimentation'; rerender(); });
      if(sel === '[data-goto-today]') await page.evaluate(() => { state.viewM = 0; state.viewY = 2027; rerender(); });
      await page.click(sel);
      await page.waitForTimeout(80);
      assert.deepEqual(await page.evaluate(() => ({ sy: window.scrollY, env: state.envOpen })), { sy:0, env:null }, sel);
    }
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T7 Clavier ouvert : la fenêtre de saisie se colle en haut de la zone visible', async () => {
  const app = await openApp({ now:'2026-11-21T10:00:00+01:00', data: baseData({}) });
  const { page, errors } = app;
  try{
    await page.setViewportSize({ width:390, height:844 });
    await page.waitForTimeout(200);   // laisse passer le « resize » de la zone visible avant de simuler le clavier
    await page.evaluate(() => setState({ recalOpen:true, recalInput:'' }));
    const pos = await page.evaluate(() => { const o=document.querySelector('.modal-overlay'); return getComputedStyle(o).alignItems; });
    assert.ok(['flex-end','flow-end'].includes(pos), pos);            // sans clavier : en bas (selon la version de Chromium)
    await page.evaluate(() => { const h=document.documentElement; h.classList.add('kb-open'); h.style.setProperty('--vvh','480px'); h.style.setProperty('--vvt','0px'); });
    const r = await page.evaluate(() => { const o=document.querySelector('.modal-overlay'), sh=document.querySelector('.modal-sheet'); return { a:getComputedStyle(o).alignItems, h:Math.round(o.getBoundingClientRect().height), top:Math.round(sh.getBoundingClientRect().top), bottom:Math.round(sh.getBoundingClientRect().bottom) }; });
    assert.ok(['flex-start','flow-start'].includes(r.a), r.a);
    assert.equal(r.h, 480);
    assert.equal(r.top, 0);
    assert.ok(r.bottom <= 480, JSON.stringify(r));                     // rien sous le clavier
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T8 Récurrence créée avec une 1re date future : PRÉVU jusqu’à sa date ; anciennes données remises en PRÉVU', async () => {
  const app = await openApp({ now:'2026-11-22T21:00:00+01:00', data: baseData({
    recurring:[{ id:'rr', type:'expense', amount:15, category:'epargne', note:'', frequency:'monthly', accountId:'main', nextDate:'2026-12-30T00:00:00.000Z', anchorDay:30 }],
    transactions:[{ id:'tf', type:'expense', amount:15, category:'epargne', note:'', accountId:'main', date:'2026-11-30T00:00:00.000Z', recurringId:'rr' }] }) });
  const { page, errors } = app;
  try{
    const r = await page.evaluate(() => ({ n: state.data.transactions.filter(t=>t.recurringId==='rr').length, next: state.data.recurring[0].nextDate.slice(0,10) }));
    assert.deepEqual(r, { n:0, next:'2026-11-30' });
    await page.click('[data-tab="transactions"]');
    await page.click('[data-txlist="upOut"]');
    assert.match(await page.textContent('.tx-list-card'), /PRÉVU/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T9 Import du relevé LCL : montants arrondis corrigés, saisies groupées retrouvées, manquantes ajoutées, ré-import sans doublon', async () => {
  const csv = [
    '﻿01/11/2026;1000,00;;00594 691922P',
    '02/11/2026;-21,67;Carte;;CB  LIDL     3940    30/10/26;;0;Divers',
    '03/11/2026;1815;Virement;;;VIREMENT MONSIEUR NICOLAS BOEGL;;',
    '03/11/2026;-1000;Virement;;VIR SEPA M NICOLAS BOEGLIN OU M;;;',
    '10/11/2026;-81,39;Virement;;PRLV SEPA FRANCILIANE;;;',
    '10/11/2026;-192,66;;;PRET IMMOBILIER ECH 10/11/26;;;',
    '10/11/2026;-1133,46;;;PRET IMMOBILIER ECH 10/11/26;;;',
    '16/11/2026;-138,42;Carte;;CB  AUX VENDANGES    14/11/26;;0;Divers',
    '19/11/2026;-4,2;;;ASSURANCE MOYEN DE PAIEMENT;;;',
    '21/11/2026;243,2;;00594 691922P',
  ].join('\r\n');
  const fs = require('fs'), path = require('path'), os = require('os');
  const file = path.join(os.tmpdir(), 'releve-test.csv'); fs.writeFileSync(file, csv, 'utf8');
  const tx = (id, amount, note, date, type='expense') => ({ id, type, amount, category:'autres_d', note, accountId:'main', date:D(date) });
  const app = await openApp({ now:'2026-11-23T09:00:00+01:00', data: baseData({ transactions:[
    { id:'start', type:'income', amount:1000, category:'ajustement', note:'', accountId:'main', date:D('2026-10-31') },
    tx('lidl', 22, 'Lidl', '2026-10-30'), tx('sal', 1815, 'Salaire', '2026-11-03', 'income'),
    tx('e1', 500, 'Épargne 1', '2026-11-03'), tx('e2', 500, 'Épargne 2', '2026-11-03'),
    tx('veo', 83, 'Veolia', '2026-11-09'), tx('pret', 1326, 'Prêt', '2026-11-10'),
    tx('vin', 90, 'Vin', '2026-11-14'), tx('cad', 50, 'Cadeau', '2026-11-14') ] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="transactions"]');
    await page.click('[data-toggle-txmore]'); await page.click('[data-open-bankimport]');
    await page.setInputFiles('#bankImportFile', file);
    await page.waitForSelector('[data-apply-bankimport]');
    const txt = (await page.textContent('.bank-import')).replace(/\s+/g,' ');
    assert.match(txt, /Retrouvées 6 À corriger 4 Manquantes 1/);
    assert.match(txt, /Assurance Moyen De Paiement/);
    await page.check('[data-bankadd="7"]');
    await page.click('[data-apply-bankimport]');
    const r = await page.evaluate(() => ({ lidl: state.data.transactions.find(t=>t.id==='lidl').amount, veo: state.data.transactions.find(t=>t.id==='veo').amount,
      pret: state.data.transactions.find(t=>t.id==='pret').amount, vinCad: ['vin','cad'].map(id=>state.data.transactions.find(t=>t.id===id).amount),
      added: state.data.transactions.filter(t=>t.bankRef && !['lidl','sal','e1','e2','veo','pret','vin','cad'].includes(t.id)).map(t=>[t.note, t.amount, t.category]),
      bal: Math.round(appBalanceAt('2026-11-21T00:00:00.000Z','main')*100)/100 }));
    assert.equal(r.lidl, 21.67); assert.equal(r.veo, 81.39); assert.equal(r.pret, 1326.12);
    assert.deepEqual(r.vinCad, [88.42, 50]);                                         // l'écart va sur la plus grosse saisie
    assert.deepEqual(r.added, [['Assurance Moyen De Paiement', 4.2, 'autres_d']]);
    assert.equal(r.bal, 243.2);                                                     // = solde de clôture du relevé
    assert.equal(await page.evaluate(() => state.backupModalOpen), true);            // la sauvegarde du mois est proposée tout de suite
    await page.evaluate(() => setState({ backupModalOpen:false }));
    // Ré-import : tout est déjà là
    await page.click('[data-toggle-txmore]'); await page.click('[data-open-bankimport]');
    await page.setInputFiles('#bankImportFile', file);
    await page.waitForSelector('.bank-import');
    assert.match((await page.textContent('.bank-import')).replace(/\s+/g,' '), /Tout est déjà importé.*Les 8 opérations/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T10 Import : salaire versé en avance gardé au 1er (écart expliqué), allers-retours mis à part', async () => {
  const csv = [
    '﻿01/11/2026;500,00;;00594 691922P',
    '09/11/2026;-1000;Virement;;VIR SEPA CODEVI NICOLAS ET;;;',
    '13/11/2026;1000;Virement;;VIR MLLE JULIE CEPITELLI;;;',
    '26/11/2026;2300;Virement;;VIREMENT SALAIRE JULIE;;;',
    '30/11/2026;2800,00;;00594 691922P',
  ].join('\r\n');
  const fs = require('fs'), path = require('path'), os = require('os');
  const file = path.join(os.tmpdir(), 'releve-test-2.csv'); fs.writeFileSync(file, csv, 'utf8');
  const app = await openApp({ now:'2026-12-01T09:00:00+01:00', data: baseData({ transactions:[
    { id:'start', type:'income', amount:500, category:'ajustement', note:'', accountId:'main', date:D('2026-10-31') },
    { id:'jul', type:'income', amount:2300, category:'salaire', note:'Salaire Julie', accountId:'main', date:D('2026-12-01') } ] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="transactions"]');
    await page.click('[data-toggle-txmore]'); await page.click('[data-open-bankimport]');
    await page.setInputFiles('#bankImportFile', file);
    await page.waitForSelector('[data-apply-bankimport]');
    const txt = (await page.textContent('.bank-import')).replace(/\s+/g,' ');
    assert.match(txt, /Retrouvées 1 À corriger 0 Manquantes 0/);
    assert.match(txt, /Allers-retours\s*1/);
    assert.doesNotMatch(txt, /date →/);
    assert.match(txt, /dont versé en avance \(mois suivant\)\s*\+2 300,00/);
    assert.match(txt, /Écart restant\s*0 €/);
    await page.click('[data-apply-bankimport]');
    const d = await page.evaluate(() => state.data.transactions.find(t=>t.id==='jul').date);
    assert.equal(new Date(d).getDate(), 1);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T8 Transactions au style des Enveloppes : tuiles, mois passé / futur, « À vérifier » à la place des dernières opérations', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({ lastRolloverCheck:'2026-9',
    transactions:[
      tx({ id:'s', amount:2000, type:'income', category:'salaire', note:'Salaire', date:D('2026-10-01') }),
      tx({ id:'c', amount:688, category:'alimentation', note:'Costco', date:D('2026-10-20') }),
      tx({ id:'o', amount:50, category:'alimentation', note:'Marché', date:D('2026-09-10') }),
    ] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="transactions"]');
    assert.equal(await page.$$eval('.tx-tile', els => els.length), 4);
    // Plus de liste d'opérations (doublon des dernières dépenses d'Enveloppes) : seulement ce qui est à vérifier.
    assert.equal(await page.$('.env-recent [data-swipe-row]'), null);
    assert.match(await page.textContent('.env-recent'), /À vérifier\s*Tout est en ordre/);
    await page.evaluate(() => setState({ viewY: 2026, viewM: 8 }));
    assert.match(await page.textContent('.env-page'), /Gagné sur le mois[\s\S]*Dépenses\s*50,00\s€\s*1 sur le mois/);
    await page.evaluate(() => setState({ viewY: 2026, viewM: 11 }));
    assert.match(await page.textContent('.env-page'), /0 rien encore/);
    assert.match(await page.textContent('.env-recent'), /Tout est en ordre/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T11 Import du relevé de décembre le 1er janvier : salaire de janvier versé le 31/12 reconnu en avance (changement d’année)', async () => {
  const csv = [
    '﻿01/12/2026;500,00;;00594 691922P',
    '31/12/2026;2300;Virement;;VIREMENT SALAIRE JULIE;;;',
    '31/12/2026;2800,00;;00594 691922P',
  ].join('\r\n');
  const fs = require('fs'), path = require('path'), os = require('os');
  const file = path.join(os.tmpdir(), 'releve-test-3.csv'); fs.writeFileSync(file, csv, 'utf8');
  const app = await openApp({ now:'2027-01-01T09:00:00+01:00', data: baseData({ transactions:[
    { id:'start', type:'income', amount:500, category:'ajustement', note:'', accountId:'main', date:D('2026-11-30') },
    { id:'jul', type:'income', amount:2300, category:'salaire', note:'Salaire Julie', accountId:'main', date:D('2027-01-01') } ] }) });
  const { page, errors } = app;
  try{
    await page.evaluate(() => { state.data.lastMonthlyRecap = '2027-01'; });
    if(await page.$('[data-close-x-monthlyrecap]')) await page.click('[data-close-x-monthlyrecap]');
    await page.click('[data-tab="transactions"]');
    await page.click('[data-toggle-txmore]'); await page.click('[data-open-bankimport]');
    await page.setInputFiles('#bankImportFile', file);
    await page.waitForSelector('[data-apply-bankimport]');
    const txt = (await page.textContent('.bank-import')).replace(/\s+/g,' ');
    assert.match(txt, /Retrouvées 1 À corriger 0 Manquantes 0/);
    assert.match(txt, /dont versé en avance \(mois suivant\)\s*\+2 300,00/);
    assert.match(txt, /Écart restant\s*0 €/);
    await page.click('[data-apply-bankimport]');
    const d = await page.evaluate(() => state.data.transactions.find(t=>t.id==='jul').date);
    assert.equal(new Date(d).getFullYear(), 2027);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T12 Import en un geste : récurrences en morceaux, restes en tête-à-tête, catégorie apprise, recalage des centimes', async () => {
  const csv = [
    '31/10/2026;1000,00;;00594 691922P',
    '01/11/2026;20;Virement;;;VIR.PERMANENT BOEGLIN;;',
    '08/11/2026;20;Virement;;;VIR.PERMANENT BOEGLIN;;',
    '19/11/2026;-4,2;;;ASSURANCE MOYEN DE PAIEMENT;;;',
    '25/11/2026;-12,2;Virement;;COTISATION MENSUELLE CARTE 4865;;;',
    '30/11/2026;-18,38;Carte;;TOTAL OPTION SYSTEM\' EPARGNE;;0;Divers',
    '20/11/2026;-30,6;Carte;;CB  Obypay ffc8817f- 18/11/26;;0;Divers',
    '30/11/2026;974,62;;00594 691922P',
  ].join('\n');
  const app = await openApp({ now:'2026-12-01T09:00:00+01:00', data: baseData({ transactions:[
    { id:'start', type:'income', amount:1022, category:'ajustement', note:'', accountId:'main', date:D('2026-10-31') },
    { id:'tel', type:'income', amount:40, category:'autres_i', note:'Remboursement tels', accountId:'main', date:D('2026-11-03'), recurringId:'r1' },
    { id:'visa', type:'expense', amount:17, category:'autres_d', note:'Carte Visa & assurance', accountId:'main', date:D('2026-11-22'), recurringId:'r2' },
    { id:'arr', type:'expense', amount:15, category:'epargne', note:'Arrondis', accountId:'main', date:D('2026-11-30'), recurringId:'r3' },
    // un resto deja importe le mois dernier sous le meme libelle bancaire : la categorie est apprise
    { id:'old', type:'expense', amount:22, category:'alimentation', note:'Resto', accountId:'main', date:D('2026-10-12'), bankRef:'14/10/2026|-22|CB  Obypay aa11bb22- 12/10/26' },
  ] }) });
  const { page, errors } = app;
  try{
    const r = await page.evaluate((csv) => {
      const parsed = parseLclCsv(csv); const imp = prefillBankImport({ accountId:'main', result: reconcileBank(parsed, 'main'), closing: parsed.closing, fix:{}, add:{} });
      setState({ bankImport: imp });
      return { m: imp.result.matches.map(m=>[m.txIds.join('+'), m.ops.length, m.diff, !!m.loose]), missing: imp.result.missing.length, add: Object.values(imp.add), txt: document.querySelector('.bank-import').innerText };
    }, csv);
    assert.deepEqual(r.m.find(x=>x[0]==='tel'), ['tel', 2, 0, false]);
    assert.deepEqual(r.m.find(x=>x[0]==='visa'), ['visa', 2, 0.6, false]);
    assert.deepEqual(r.m.find(x=>x[0]==='arr'), ['arr', 1, -3.38, true]);
    assert.equal(r.missing, 1); assert.deepEqual(r.add, ['alimentation']);
    assert.match(r.txt, /Tout est prêt/);
    await page.click('.bank-import [data-apply-bankimport]');
    const after = await page.evaluate(() => ({ bal: Math.round(appBalanceAt('2026-11-30T00:00:00.000Z','main')*100)/100, adj: state.data.transactions.filter(t=>t.category==='ajustement' && t.id!=='start').length, arr: state.data.transactions.find(t=>t.id==='arr').amount }));
    assert.equal(after.arr, 18.38);
    assert.equal(after.bal, 974.62);
    assert.equal(after.adj, 0);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T13 Import : un petit écart restant (< 5 €) est recalé automatiquement à la date de clôture, un gros non', async () => {
  for(const [closing, expectAdj] of [['951,23', [1.23]], ['970,00', []]]){
    const csv = ['31/10/2026;1000,00;;00594 691922P', '10/11/2026;-50;Carte;;CB  LIDL 08/11/26;;0;Divers', `30/11/2026;${closing};;00594 691922P`].join('\n');
    const app = await openApp({ now:'2026-12-01T09:00:00+01:00', data: baseData({ transactions:[
      { id:'start', type:'income', amount:1000, category:'ajustement', note:'', accountId:'main', date:D('2026-10-31') },
      { id:'lidl', type:'expense', amount:50, category:'alimentation', note:'Lidl', accountId:'main', date:D('2026-11-08') } ] }) });
    try{
      await app.page.evaluate((csv) => { const p = parseLclCsv(csv); setState({ bankImport: prefillBankImport({ accountId:'main', result: reconcileBank(p,'main'), closing: p.closing, fix:{}, add:{} }) }); }, csv);
      await app.page.click('.bank-import [data-apply-bankimport]');
      const adj = await app.page.evaluate(() => state.data.transactions.filter(t=>t.category==='ajustement' && t.id!=='start').map(t=>(t.type==='income'?1:-1)*t.amount));
      assert.deepEqual(adj, expectAdj);
      assert.deepEqual(app.errors, []);
    } finally { await app.close(); }
  }
});

test('T14 Import : un montant rond à 4 jours (virement 25 € à une fille) ne vole pas une saisie sans rapport ; 52,40 € chez le docteur = 25 + 29 saisis', async () => {
  const csv = ['31/10/2026;1000,00;;00594 691922P', '27/11/2026;-52,4;Carte;;CB  DR ANCER BAHDJA  26/11/26;;0;Divers', '30/11/2026;-25;Virement;;VIR INST Wero CLOE B;;;', '30/11/2026;922,6;;00594 691922P'].join('\n');
  const app = await openApp({ now:'2026-12-01T09:00:00+01:00', data: baseData({ transactions:[
    { id:'start', type:'income', amount:1000, category:'ajustement', note:'', accountId:'main', date:D('2026-10-31') },
    { id:'m1', type:'expense', amount:25, category:'autres_d', note:'Médoc Sunny', accountId:'main', date:D('2026-11-26') },
    { id:'m2', type:'expense', amount:29, category:'autres_d', note:'Médoc Sunny', accountId:'main', date:D('2026-11-26') } ] }) });
  try{
    const r = await app.page.evaluate((csv) => { const res = reconcileBank(parseLclCsv(csv), 'main'); return { m: res.matches.map(m=>[m.txIds.sort().join('+'), m.diff]), missing: res.missing.map(i=>res.ops[i].amount) }; }, csv);
    assert.deepEqual(r.m, [['m1+m2', 1.6]]);
    assert.deepEqual(r.missing, [-25]);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});

test('T15 Catégories proposées : à l’import (libellé jamais vu), confirmées d’un geste depuis l’accueil ; à la saisie d’après la note', async () => {
  const csv = ['31/10/2026;1000,00;;00594 691922P', '30/11/2026;-25;Virement;;VIR INST Wero CLOE B;;;', '30/11/2026;975,00;;00594 691922P'].join('\n');
  const app = await openApp({ now:'2026-12-01T09:00:00+01:00', data: baseData({ transactions:[
    { id:'start', type:'income', amount:1000, category:'ajustement', note:'', accountId:'main', date:D('2026-10-31') },
    { id:'n1', type:'expense', amount:100, category:'loisirs', note:'Noël Cloé', accountId:'main', date:D('2026-09-21'), bankRef:'21/09/2026|-100|VIR INST Wero PAUL F' },
    { id:'p1', type:'expense', amount:20, category:'autres_d', note:'Pharmacie', accountId:'main', date:D('2026-10-20') } ] }) });
  const { page, errors } = app;
  try{
    await page.evaluate((csv) => { const p = parseLclCsv(csv); setState({ bankImport: prefillBankImport({ accountId:'main', result: reconcileBank(p,'main'), closing: p.closing, fix:{}, add:{} }) }); }, csv);
    assert.match(await page.textContent('.bank-import'), /catégorie proposée/);
    await page.click('.bank-import [data-apply-bankimport]');
    await page.evaluate(() => setState({ backupModalOpen:false }));
    const t = await page.evaluate(() => state.data.transactions.find(t=>t.note==='Wero Cloe B'));
    assert.equal(t.category, 'loisirs'); assert.equal(t.review, true);          // « Cloé » → la catégorie de « Noël Cloé »
    assert.match(await page.textContent('[data-review-open]'), /Catégories à confirmer\s*1 opération importée/);
    await page.click('[data-review-open]');
    await page.click(`[data-review-cat="${t.id}"][data-cat="autres_d"]`);
    const after = await page.evaluate((id) => state.data.transactions.find(t=>t.id===id), t.id);
    assert.equal(after.category, 'autres_d'); assert.equal(after.review, undefined);
    assert.equal(await page.$('[data-review-open]'), null);
    // saisie : la note propose la catégorie tant qu'on n'en a pas choisi une
    await page.evaluate(() => { txFormState = { type:'expense', category:EXPENSE_CATS[0].id, date:localYMD(new Date()), recurring:false, frequency:'monthly', note:'', amount:'', editingId:null, photo:null, accountId:'main' }; state.txAdvancedOpen = true; setState({ modal:'addTx' }); });
    await page.type('#txNote', 'Pharmacie');
    assert.equal(await page.evaluate(() => txFormState.category), 'autres_d');
    assert.match(await page.textContent('#txCatHint'), /Catégorie proposée : Autres/);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'txNote');
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('T16 Import : un ancien groupe qui ne colle plus libère la saisie en trop ; pain 3 € + 1 € = 3,80 € plutôt que 3 € seul ; pas de mélange épargne + courses', async () => {
  const csv = ['30/11/2026;1000,00;;00594 691922P', '01/12/2026;-3,8;Carte;;CB  MAISON SAUNIER   30/11/26;;0;Divers', '01/12/2026;996,2;;00594 691922P'].join('\n');
  const app = await openApp({ now:'2026-12-06T09:00:00+01:00', data: baseData({ transactions:[
    { id:'start', type:'income', amount:1021.38, category:'ajustement', note:'', accountId:'main', date:D('2026-11-01') },
    { id:'p3', type:'expense', amount:3, category:'alimentation', note:'Pain', accountId:'main', date:D('2026-11-30'), bankRef:"30/11/2026|-18.38|TOTAL OPTION SYSTEM' EPARGNE#0" },
    { id:'p1', type:'expense', amount:1, category:'alimentation', note:'Pain', accountId:'main', date:D('2026-11-30') },
    { id:'arr', type:'expense', amount:18.38, category:'epargne', note:'Arrondis', accountId:'main', date:D('2026-11-30'), bankRef:"30/11/2026|-18.38|TOTAL OPTION SYSTEM' EPARGNE#1" } ] }) });
  try{
    const r = await app.page.evaluate((csv) => { const res = reconcileBank(parseLclCsv(csv), 'main'); return res.matches.map(m=>[m.txIds.sort().join('+'), m.diff]); }, csv);
    assert.deepEqual(r, [['p1+p3', 0.2]]);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});

test('T9 À vérifier : remplace « Dernières opérations », signale catégorie, échéance absente et montant changé, puis « Tout est en ordre »', async () => {
  const D = (s) => new Date(s + 'T00:00:00.000Z').toISOString();
  const app = await openApp({ now:'2026-12-18T10:00:00+01:00', data: baseData({
    lastRolloverCheck:'2026-11',
    recurring:[
      { id:'rp', type:'expense', amount:980, category:'logement', note:'Prêt test', frequency:'monthly', accountId:'main', nextDate:D('2027-01-10'), anchorDay:10 },
      { id:'re', type:'expense', amount:82, category:'abonnements', note:'Électricité test', frequency:'monthly', accountId:'main', nextDate:D('2027-01-12'), anchorDay:12 },
    ],
    transactions:[
      tx({ id:'p1', amount:980, category:'logement', note:'Prêt test', date:D('2026-12-10'), recurringId:'rp' }),
      tx({ id:'e1', amount:96, category:'abonnements', note:'Électricité test', date:D('2026-12-12'), recurringId:'re', bankRef:'12/12/2026|-96|PRLV EDF' }),
      tx({ id:'a1', amount:35, category:'alimentation', note:'Amazon test', date:D('2026-12-16'), bankRef:'16/12/2026|-35|CB AMAZON', review:true }),
    ],
  }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="transactions"]');
    let txt = await page.textContent('.env-page');
    assert.doesNotMatch(txt, /Dernières opérations/);
    assert.match(txt, /À vérifier\s*3/);
    assert.match(txt, /1 catégorie à confirmer/);
    assert.match(txt, /Prêt test pas vu sur le relevé/);
    assert.match(txt, /Électricité test a changé\s*96,00\s€ au lieu de 82,00\s€/);
    await page.click('[data-chk-seen="p1"]');
    await page.click('[data-chk-amt-rule="e1"]');
    const r = await page.evaluate(() => ({ amt: state.data.recurring.find(r=>r.id==='re').amount, ok: state.data.transactions.find(t=>t.id==='p1').bankOk }));
    assert.deepEqual(r, { amt:96, ok:true });
    await page.evaluate(() => { state.data.transactions.forEach(t=>delete t.review); saveData(state.data); rerender(); });
    txt = await page.textContent('.env-page');
    assert.match(txt, /Tout est en ordre/);
    assert.match(txt, /1 prélèvement vu sur le relevé/);
    assert.ok(await page.$('.chk-ok svg'));
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});
