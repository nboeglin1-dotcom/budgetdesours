// Onglet Budgets refait au style de l'accueil. Données fictives.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp, closeBrowser, baseData } = require('./harness');

test.after(closeBrowser);
const D = (s) => new Date(s + 'T00:00:00.000Z').toISOString();
const tx = (o) => Object.assign({ id:Math.random().toString(36).slice(2), type:'expense', accountId:'main', note:'' }, o);

test('B1 Budgets : total avec tuiles, limite modifiable, détail, sans bouton Dépense', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({
    budgets:{ alimentation:300, loisirs:100 }, lastRolloverCheck:'2026-9',
    transactions:[
      tx({ id:'a', amount:120, category:'alimentation', date:D('2026-10-05') }),
      tx({ id:'b', amount:130, category:'loisirs', date:D('2026-10-08') }),
    ],
  }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="budgets"]');
    const total = await page.textContent('.budgets-total-card');
    assert.match(total, /Reste à dépenser[\s\S]*150,00\s€/);
    assert.match(total, /sur 400\s€ · 11 jours · ≈ 14\s€\/jour/);   // 150 € sur 11 jours (21 → 31 oct.)
    assert.equal(await page.$eval('.env-total-bar .catbar-fill', e => e.style.width), '63%');   // 250 / 400
    assert.equal(await page.$$eval('.env-page [data-envlist]', els => els.map(e => e.textContent.trim()).join('|')), 'Régler');   // filtres seulement dans la feuille « Régler »
    const tiles = await page.$$eval('.env-tile', els => els.map(e => e.textContent.replace(/\s+/g,' ')));
    assert.equal(tiles.length, 2);
    assert.ok(tiles.some(t => /Loisirs −30,00\s€ dépassé de 30\s€/.test(t)));   // cases en reste (05/12/2026)
    assert.ok(tiles.some(t => /Alimentation 180,00\s€ restants sur 300\s€/.test(t)));
    assert.equal(await page.$('.budget-card'), null);                 // détail replié par défaut
    await page.click('[data-envlist="all"]');
    const cards = await page.$$eval('.budget-card', els => els.map(e => e.textContent));
    assert.ok(cards.some(t => /Dépassée de 30\s€/.test(t)));
    await page.click('[data-edit-budget="alimentation"]');
    await page.fill('#budgetInput-alimentation', '350');
    await page.click('[data-save-budget="alimentation"]');
    assert.equal(await page.evaluate(() => state.data.budgets.alimentation), 350);
    await page.click('[data-toggle-budget-detail="loisirs"]');
    assert.equal(await page.evaluate(() => state.expandedBudgetCat), 'loisirs');
    // Plus de bouton « Dépense » sur les cartes : l'ajout passe par l'accueil et le bouton +.
    assert.equal(await page.$('.budget-card [data-quick-tx-cat]'), null);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B2 Budgets : cartes = enveloppes, rien d’autre, onglet « Enveloppes »', async () => {
  const app = await openApp({ now:'2026-11-21T10:00:00+01:00', data: baseData({
    budgets:{ alimentation:750, loisirs:150 }, lastRolloverCheck:'2026-10',
    recurring:[{ id:'tf', type:'expense', amount:178, category:'logement', note:'Taxe test', frequency:'monthly', accountId:'main', nextDate:'2026-12-15T00:00:00.000Z' }],
    transactions:[
      tx({ amount:417, category:'alimentation', date:D('2026-11-05') }),
      tx({ amount:108, category:'loisirs', date:D('2026-11-08') }),
      tx({ amount:1000, category:'epargne', date:D('2026-11-03'), note:'Virement auto' }),
      tx({ amount:228, category:'logement', date:D('2026-11-20'), note:'Impôts' }),
      tx({ amount:100, category:'shopping', date:D('2026-11-21'), note:'Cadeau' }),
    ],
  }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="budgets"]');
    const total = await page.textContent('.budgets-total-card');
    assert.match(total, /375,00\s€/);              // 900 − (417 + 108), sans épargne, impôts ni cadeau hors enveloppe
    assert.match(total, /sur 900\s€/);
    assert.equal(await page.$$eval('.env-tile', els => els.length), 2);
    await page.click('[data-envlist="all"]');
    assert.equal(await page.$$eval('.budget-card', els => els.length), 2);
    assert.equal(await page.$('[data-toggle-budget-detail="epargne"]'), null);
    assert.equal(await page.$('[data-toggle-budget-detail="logement"]'), null);
    assert.equal(await page.$('[data-toggle-budget-detail="shopping"]'), null);
    assert.equal(await page.$('.budgets-offenv-card'), null);              // plus de carte « Dépenses ponctuelles »
    assert.match(await page.textContent('.tabbar'), /Enveloppes/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B3 Nouvelle catégorie avec une limite : elle devient tout de suite une enveloppe', async () => {
  const app = await openApp({ now:'2026-11-22T10:00:00+01:00', data: baseData({ budgets:{ alimentation:600 }, lastRolloverCheck:'2026-10' }) });
  const { page, errors } = app;
  try{
    await page.evaluate(() => { newCatFormState = { color: COLORS.slate, type:'expense', label:'', editingId:null }; state.categoryModalOpen = true; rerender(); });
    await page.fill('#newCatLabel', 'Coiffeur');
    await page.fill('#newCatLimit', '40');
    await page.click('[data-newcat-color]');                 // changer la couleur ne perd pas la saisie
    assert.equal(await page.inputValue('#newCatLabel'), 'Coiffeur');
    assert.equal(await page.inputValue('#newCatLimit'), '40');
    await page.click('[data-submit-newcat]');
    const r = await page.evaluate(() => { const c = state.data.customCategories.find(c=>c.label==='Coiffeur'); return { limit: state.data.budgets[c.id] }; });
    assert.equal(r.limit, 40);
    await page.click('.tabbar [data-tab="budgets"]');
    assert.match(await page.textContent('#app'), /Coiffeur/);   // nouvelle enveloppe visible, même sans dépense
    // Sans limite : pas d'enveloppe
    await page.evaluate(() => { newCatFormState = { color: COLORS.slate, type:'expense', label:'', editingId:null }; state.categoryModalOpen = true; rerender(); });
    await page.fill('#newCatLabel', 'Cadeaux');
    await page.click('[data-submit-newcat]');
    const r2 = await page.evaluate(() => { const c = state.data.customCategories.find(c=>c.label==='Cadeaux'); return state.data.budgets[c.id]; });
    assert.equal(r2, undefined);
    // Revenu : pas de champ limite
    await page.evaluate(() => { newCatFormState = { color: COLORS.slate, type:'income', label:'', editingId:null }; state.categoryModalOpen = true; rerender(); });
    assert.equal(await page.$('#newCatLimit'), null);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B4 Plus de + flottant : + dans la carte de Transactions, nouvelle enveloppe depuis « Régler »', async () => {
  const app = await openApp({ now:'2026-11-22T10:00:00+01:00', data: baseData({ budgets:{ alimentation:600 }, lastRolloverCheck:'2026-10' }) });
  const { page, errors } = app;
  try{
    await page.click('.tabbar [data-tab="transactions"]');
    assert.equal(await page.$('.fab-add'), null);           // le + est dans la carte du haut, plus flottant
    await page.click('.tab-add'); await page.click('.add-menu [data-open="addTx"][data-tx-type="expense"]');   // un seul + au centre de la barre d'onglets (05/12/2026)
    assert.equal(await page.evaluate(() => state.modal), 'addTx');
    await page.evaluate(() => { state.modal = null; rerender(); });
    await page.click('.tabbar [data-tab="budgets"]');
    assert.equal(await page.$('.fab-add'), null);           // plus de + flottant : la création passe par « Régler »
    await page.click('.budgets-total-card [data-envlist="all"]');
    await page.click('.panel-env .env-new-btn');
    assert.equal(await page.evaluate(() => state.categoryModalOpen), true);
    assert.ok(await page.$('#newCatLimit'));               // catégorie de dépense, avec le champ limite
    await page.evaluate(() => { state.categoryModalOpen = false; rerender(); });
    await page.click('.tabbar [data-tab="goals"]');
    assert.equal(await page.$('.fab-add'), null);           // pas de + flottant dans Objectifs
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B5 Fenêtre Catégories : Dépenses / Revenus, toucher une ligne pour la modifier (limite, couleur, suppression)', async () => {
  const app = await openApp({ now:'2026-11-22T10:00:00+01:00', data: baseData({ budgets:{ alimentation:600 }, lastRolloverCheck:'2026-10',
    customCategories:[{ id:'cad', label:'Cadeaux', color:'#7C89A6', type:'expense' }, { id:'rem', label:'Remboursement', color:'#8B7FD6', type:'income' }] }) });
  const { page, errors } = app;
  try{
    await page.click('.tabbar [data-tab="budgets"]');
    assert.equal(await page.$('.budgets-total-card [data-open-managecat]'), null);   // plus dans la carte : dans « Régler »
    await page.click('.budgets-total-card [data-envlist="all"]');
    await page.click('.panel-env [data-open-managecat]');
    assert.equal(await page.$('.panel-env'), null);
    let txt = await page.textContent('.modal-sheet');
    assert.match(txt, /Alimentation\s*Enveloppe\s*600\s€/);
    assert.match(txt, /Cadeaux/);
    assert.doesNotMatch(txt, /Remboursement|Dépôt sur épargne|Virement entre comptes/);
    await page.click('[data-managecat-type="income"]');
    assert.match(await page.textContent('.modal-sheet'), /Remboursement/);
    await page.click('[data-managecat-type="expense"]');
    // Catégorie de base : nom non modifiable, limite modifiable
    await page.click('[data-open-catedit="alimentation"]');
    assert.equal(await page.$('#newCatLabel[type="hidden"]') !== null, true);
    assert.equal(await page.$('[data-del-cat]'), null);
    await page.fill('#newCatLimit', '800');
    await page.click('[data-submit-newcat]');
    assert.equal(await page.evaluate(() => state.data.budgets.alimentation), 800);
    // Catégorie perso : bouton supprimer
    await page.click('[data-open-catedit="cad"]');
    await page.click('[data-del-cat="cad"]');
    assert.equal(await page.evaluate(() => state.data.customCategories.some(c=>c.id==='cad')), false);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B6 Enveloppes : « Régler » ouvre Toutes / À surveiller / Dépassées dans une feuille par-dessus', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({
    budgets:{ alimentation:300, loisirs:100, transport:100 }, lastRolloverCheck:'2026-9',
    transactions:[
      tx({ amount:120, category:'alimentation', date:D('2026-10-05') }),   // 40 %
      tx({ amount:130, category:'loisirs', date:D('2026-10-08') }),        // dépassée
      tx({ amount:85, category:'transport', date:D('2026-10-09') }),       // 85 % : à surveiller
    ] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="budgets"]');
    const ids = () => page.$$eval('[data-toggle-budget-detail]', els => els.map(e => e.dataset.toggleBudgetDetail).sort());
    await page.click('.budgets-total-card [data-envlist="all"]');      // « Régler » ouvre la feuille par-dessus
    assert.ok(await page.$('.panel-sheet.panel-env'));
    assert.equal((await ids()).length, 3);
    await page.click('.panel-sheet [data-envlist="over"]');
    assert.deepEqual(await ids(), ['loisirs']);
    await page.click('.panel-sheet [data-envlist="watch"]');
    assert.deepEqual(await ids(), ['loisirs', 'transport']);
    await page.click('.panel-sheet [data-envlist="all"]');
    assert.equal((await ids()).length, 3);
    assert.ok(await page.evaluate(() => document.body.classList.contains('panel-open')));   // la page derrière ne défile plus
    await page.click('[data-close-x-panel="env"]');
    assert.equal(await page.$('.panel-sheet'), null);
    assert.deepEqual(await ids(), []);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B7 Rappel de sauvegarde : après 25 modifications ou un import de relevé, sans attendre le jour prévu ; remis à zéro à la sauvegarde', async () => {
  // Mardi 24/11 : pas un jour de sauvegarde, dernière sauvegarde la veille
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', data: baseData({ lastExportDate:'2026-11-23T08:00:00.000Z',
    transactions: Array.from({length:6}, (_,i)=>tx({ amount:10, category:'alimentation', date:D('2026-11-1'+i) })) }) });
  const { page, errors } = app;
  try{
    assert.equal(await page.$('[data-export-backup]'), null);
    await page.evaluate(() => { for(let i=0;i<25;i++) mutateData(d=>{ d.transactions[0].amount += 1; }); rerender(); });
    assert.match(await page.textContent('#app'), /Sauvegarde\s*25 changements/);
    await page.evaluate(() => { mutateData(d=>{ d.lastExportDate = new Date().toISOString(); }); rerender(); });
    assert.equal(await page.evaluate(() => state.data.changesSinceExport), 0);
    assert.equal(await page.$('[data-export-backup]'), null);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B8 Ours de l’accueil : humeur selon la fin de mois et le coussin, avec une phrase', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', data: baseData({ caTracker:{ enabled:true }, transactions:[tx({ type:'income', amount:100, category:'salaire', date:D('2026-11-02') }), tx({ amount:151, category:'autres_d', date:D('2026-11-03') })] }) });
  const { page, errors } = app;
  try{
    const r = await page.evaluate(() => [-51, 0, 300, 500, 900].map(e => [bearMoodFromEnd(e), bearLineFromEnd(e, false)]));
    assert.deepEqual(r.map(x=>x[0]), ['worried','neutral','neutral','content','happy']);
    assert.match(r[0][1], /51\s€ à trouver d'ici le 30/);
    assert.match(r[2][1], /200\s€ sous ton coussin de 500\s€/);
    assert.match(await page.textContent('.bear-line'), /51\s€ à trouver/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B9 Accueil : la case Aujourd’hui donne le solde du jour, la carte la fin de mois (plus de bascule au toucher)', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', data: baseData({ budgets:{ alimentation:300 }, lastRolloverCheck:'2026-10',
    transactions:[tx({ type:'income', amount:1000, category:'salaire', date:D('2026-11-02') }), tx({ amount:100, category:'alimentation', date:D('2026-11-03') })] }) });
  const { page, errors } = app;
  try{
    assert.equal(await page.$('[data-toggle-baltoday]'), null);
    assert.match(await page.textContent('.home-balance'), /Fin de mois\s*700,00\s€/);   // − 200 restant dans l'enveloppe
    assert.match(await page.textContent('[data-home-tile="transactions"]'), /Aujourd’hui\s*900,00\s€\s*solde du compte/);   // 1 000 − 100
    // mêmes chiffres que Transactions (mêmes noms = mêmes chiffres)
    const home = await page.$$eval('.home-tile .mono', els => els.map(e => e.textContent));
    await page.click('.tabbar [data-tab="transactions"]');
    // Gagné de l'accueil = grande carte de Transactions (05/12/2026 : « Solde à ce jour » retiré, doublon d'Aujourd'hui)
    assert.equal(await page.textContent('.tx-summary-card .tx-big'), home[2]);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B10 Ours sans activité suivie (budget d’un enfant) : pas de coussin, il sourit dès qu’on est dans le vert', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', data: baseData({ transactions:[tx({ type:'income', amount:300, category:'salaire', date:D('2026-11-02') }), tx({ amount:240, category:'autres_d', date:D('2026-11-03') })] }) });
  const { page, errors } = app;
  try{
    const r = await page.evaluate(() => [-20, 60, 250].map(e => [bearMoodFromEnd(e), bearLineFromEnd(e, false)]));
    assert.deepEqual(r.map(x=>x[0]), ['worried','content','happy']);
    assert.match(r[1][1], /Dans le vert : \+60\s€ de marge/);
    assert.equal(await page.$('.bear-line'), null);                     // dans le vert : pas de phrase qui répète le chiffre (04/12/2026)
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B11 Accueil : la page tient au-dessus des onglets sur tout écran, les enveloppes défilent si besoin', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', data: baseData({ budgets:{ alimentation:600, loisirs:150, transport:100, sante:100, shopping:100, autres_d:150 }, lastRolloverCheck:'2026-10',
    transactions:[tx({ type:'income', amount:2000, category:'salaire', date:D('2026-11-02') }), tx({ amount:100, category:'alimentation', date:D('2026-11-03') })] }) });
  const { page, errors } = app;
  try{
    for(const h of [932, 800, 740]){
      await page.setViewportSize({ width:430, height:h }); await page.evaluate(() => rerender()); await page.waitForTimeout(150);
      const r = await page.evaluate(() => { const sc = document.querySelector('[data-envelopes] .env-scroll'); return { bottom: sc.getBoundingClientRect().bottom, top: document.querySelector('.tabbar').getBoundingClientRect().top, rows: sc.querySelectorAll('[data-env-pad]').length, sy: (window.scrollTo(0,300), window.scrollY) }; });
      assert.ok(r.bottom <= r.top, `${h} : ${JSON.stringify(r)}`);
      assert.equal(r.rows, 6); assert.equal(r.sy, 0);
    }
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B12 Pages fixes : aucun onglet ne défile, tout tient au-dessus de la barre d’onglets', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: baseData({ budgets:{ alimentation:600 }, lastRolloverCheck:'2026-10',
    goals:[{ id:'g1', name:'Pérou', target:10000, current:1500, color:'#6FA287', accountId:'main' }],
    transactions:[tx({ type:'income', amount:2000, category:'salaire', date:D('2026-11-02') })] }) });
  const { page, errors } = app;
  try{
    await page.setViewportSize({ width:430, height:840 });
    for(const tab of ['dashboard','transactions','budgets','goals']){
      await page.click(`.tabbar [data-tab="${tab}"]`); await page.evaluate(() => rerender()); await page.waitForTimeout(120);
      const r = await page.evaluate(() => { const cards = [...document.querySelectorAll('#app .page > .card, #app .page > .env-page, #app .page > .home-wrap')]; const last = cards[cards.length-1];
        window.scrollTo(0, 500);
        return { ov: getComputedStyle(document.body).overflowY, sy: window.scrollY, bottom: last.getBoundingClientRect().bottom, tab: document.querySelector('.tabbar').getBoundingClientRect().top }; });
      assert.equal(r.ov, 'hidden', tab);
      assert.equal(r.sy, 0, tab);
      assert.ok(r.bottom <= r.tab, `${tab} : ${JSON.stringify(r)}`);
    }
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B13 Enveloppes : toucher une enveloppe ouvre le pavé, Ajouter crée la dépense du jour', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({
    budgets:{ alimentation:300, loisirs:100 }, lastRolloverCheck:'2026-9',
    transactions:[
      tx({ id:'a', amount:120, category:'alimentation', note:'Costco', date:D('2026-10-05') }),
      tx({ id:'a2', amount:30.5, category:'alimentation', note:'Boulangerie', date:D('2026-10-12') }),
      tx({ id:'b', amount:130, category:'loisirs', note:'Cinéma', date:D('2026-10-08') }),
    ] }) });
  const { page, errors } = app;
  try {
    await page.click('[data-tab="budgets"]');
    const recent = await page.textContent('.env-recent');
    assert.match(recent, /Boulangerie[\s\S]*Cinéma[\s\S]*Costco/);          // les plus récentes en haut
    await page.click('[data-env-pad="alimentation"]');
    assert.ok(await page.$('.env-pad'));
    assert.match(await page.textContent('.env-pad'), /reste 149,50\s€/);
    assert.ok(await page.$eval('[data-envpad-add]', b => b.disabled));      // rien tapé : bouton inactif
    for(const k of ['4','2','del','5',',','9','0','1']) await page.click(`[data-pad-key="${k}"]`);   // 45,90 (3e décimale refusée)
    assert.match(await page.textContent('.env-pad-amount'), /45,90\s€/);
    await page.fill('#envPadNote', 'Marché');
    await page.click('[data-envpad-add]');
    assert.equal(await page.$('.env-pad'), null);
    const t = await page.evaluate(() => state.data.transactions[0]);
    assert.equal(t.amount, 45.9); assert.equal(t.category, 'alimentation'); assert.equal(t.note, 'Marché');
    assert.equal(t.date, '2026-10-21T00:00:00.000Z');
    assert.match(await page.textContent('.budgets-total-card'), /73,60\s€/);
    assert.match(await page.textContent('.env-recent'), /^\s*Dernières dépenses\s*Marché/);
    // Même montant le même jour : confirmation demandée
    await page.click('[data-env-pad="alimentation"]');
    for(const k of ['4','5',',','9']) await page.click(`[data-pad-key="${k}"]`);
    await page.click('[data-envpad-add]');
    assert.match(await page.textContent('.env-pad'), /identique/);
    await page.click('[data-close-x-envpad]');
    assert.equal(await page.$('.env-pad'), null);
    assert.equal(await page.evaluate(() => state.data.transactions.filter(x => x.amount===45.9).length), 1);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B14 Enveloppes : la flèche d’une tuile déplie le détail du mois à la place des dernières dépenses', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({
    budgets:{ alimentation:300, loisirs:100 }, lastRolloverCheck:'2026-9',
    transactions:[
      tx({ id:'a', amount:120, category:'alimentation', note:'Costco', date:D('2026-10-05') }),
      tx({ id:'a2', amount:30.5, category:'alimentation', note:'Boulangerie', date:D('2026-10-12') }),
      tx({ id:'b', amount:130, category:'loisirs', note:'Cinéma', date:D('2026-10-08') }),
    ] }) });
  const { page, errors } = app;
  try {
    await page.click('[data-tab="budgets"]');
    assert.equal(await page.$('.env-detail'), null);
    await page.click('.env-tile-chev[data-envtab-open="alimentation"]');
    assert.equal(await page.$('.env-pad'), null);                      // la flèche n'ouvre pas le pavé
    const d = await page.textContent('.env-detail');
    assert.match(d, /Alimentation[\s\S]*Boulangerie[\s\S]*30,50[\s\S]*Costco[\s\S]*120,00/);
    assert.doesNotMatch(d, /Cinéma/);
    assert.equal(await page.$('.env-recent'), null);
    await page.click('.env-tile-chev[data-envtab-open="alimentation"]');  // replie
    assert.equal(await page.$('.env-detail'), null);
    assert.ok(await page.$('.env-recent'));
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B15 Enveloppes : dernières dépenses en liste qui défile dans sa zone, la page reste fixe', async () => {
  const many = Array.from({ length:12 }, (_, i) => tx({ id:'m'+i, amount:10+i, category: i%2 ? 'alimentation' : 'loisirs', note:'Achat '+i, date:D(`2026-10-${String(2+i).padStart(2,'0')}`) }));
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', storage:{ 'solde-ui-prefs':'{}' }, data: baseData({
    budgets:{ alimentation:300, loisirs:100, autres_d:150, transport:100 }, lastRolloverCheck:'2026-9', transactions: many }) });
  const { page, errors } = app;
  try {
    for(const [w,h] of [[393,852],[430,932]]){
      await page.setViewportSize({ width:w, height:h });
      await page.click('.tabbar [data-tab="budgets"]'); await page.evaluate(() => rerender()); await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const sc = document.querySelector('.env-recent .env-scroll'), grid = document.querySelector('.env-grid'), title = document.querySelector('.env-recent .section-title');
        window.scrollTo(0, 400); sc.scrollTop = 200;
        return { rows: sc.querySelectorAll('.env-recent-row').length, scrolls: sc.scrollHeight > sc.clientHeight, scTop: sc.scrollTop, sy: window.scrollY,
          gap: title.getBoundingClientRect().top - grid.getBoundingClientRect().bottom,
          bottom: sc.getBoundingClientRect().bottom, tab: document.querySelector('.tabbar').getBoundingClientRect().top };
      });
      assert.equal(r.rows, 12, `${w}`);
      assert.ok(r.scrolls && r.scTop > 0, `${w} ${JSON.stringify(r)}`);
      assert.equal(r.sy, 0);
      assert.ok(r.gap >= 20, `${w} ${JSON.stringify(r)}`);      // espace net entre les tuiles et la liste
      assert.ok(r.bottom <= r.tab, `${w} ${JSON.stringify(r)}`);
    }
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B16 Pavé : reste après en direct, Hier, Annuler juste après l’ajout', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({
    budgets:{ alimentation:100 }, lastRolloverCheck:'2026-9',
    transactions:[ tx({ id:'a', amount:80, category:'alimentation', note:'Costco', date:D('2026-10-05') }) ] }) });
  const { page, errors } = app;
  try {
    await page.click('[data-tab="budgets"]');
    await page.click('[data-env-pad="alimentation"]');
    assert.match(await page.textContent('.env-pad-left'), /^reste 20,00\s€$/);
    for(const k of ['2','5']) await page.click(`[data-pad-key="${k}"]`);
    assert.match(await page.textContent('.env-pad-left'), /reste après : −5,00\s€/);   // passe dans le rouge
    assert.ok(await page.$eval('[data-pad-day="today"]', b => b.classList.contains('active')));
    await page.click('[data-pad-day="yesterday"]');
    await page.click('[data-envpad-add]');
    const t = await page.evaluate(() => state.data.transactions[0]);
    assert.equal(t.amount, 25); assert.equal(t.date, '2026-10-20T00:00:00.000Z');
    assert.match(await page.textContent('.toast'), /Dépense ajoutée\s*Annuler/);
    await page.click('[data-toast-undo]');
    assert.equal(await page.evaluate(() => state.data.transactions.length), 1);
    assert.equal(await page.evaluate(() => state.data.transactions[0].id), 'a');
    // nouvelle ouverture : retour sur Aujourd'hui
    await page.click('[data-env-pad="alimentation"]');
    assert.ok(await page.$eval('[data-pad-day="today"]', b => b.classList.contains('active')));
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B17 Enveloppes : supprimer une dépense depuis la liste (glisser), avec Annuler', async () => {
  const app = await openApp({ now:'2026-10-21T10:00:00+02:00', data: baseData({
    budgets:{ alimentation:300 }, lastRolloverCheck:'2026-9',
    transactions:[ tx({ id:'a', amount:120, category:'alimentation', note:'Costco', date:D('2026-10-05') }),
                   tx({ id:'b', amount:30, category:'alimentation', note:'Marché', date:D('2026-10-12') }) ] }) });
  const { page, errors } = app;
  try {
    await page.click('[data-tab="budgets"]');
    assert.equal(await page.$$eval('.env-recent [data-swipe-row]', els => els.length), 2);
    await page.$eval('.env-recent [data-del-tx="b"]', b => b.click());       // bouton révélé par le glissement
    assert.deepEqual(await page.evaluate(() => state.data.transactions.map(t => t.id)), ['a']);
    assert.match(await page.textContent('.env-tile'), /180,00\s€\s*restants sur 300/);
    await page.click('[data-toast-undo]');
    assert.equal(await page.evaluate(() => state.data.transactions.length), 2);
    // même chose dans le détail d'une enveloppe
    await page.click('.env-tile-chev[data-envtab-open="alimentation"]');
    await page.$eval('.env-detail [data-del-tx="a"]', b => b.click());
    assert.deepEqual(await page.evaluate(() => state.data.transactions.map(t => t.id)), ['b']);
    // un clic (souris) sur une ligne ouvre la dépense
    await page.click('.env-detail [data-view-tx-click="b"]');
    assert.equal(await page.evaluate(() => state.modal), 'addTx');
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B18 Accueil avec activité : cases Prélèvement (prochaine sortie) et Pour le Pérou (fin de mois − coussin)', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', data: baseData({ caTracker:{ enabled:true, months:{ '2026-11':3000 }, day5:{ '2026-11':{ skip:true } } },
    goals:[{ id:'p', name:'Voyage au Pérou', target:10000, current:1500, color:'#5FB4C4', accountId:'main' }],
    recurring:[{ id:'r1', type:'expense', amount:40, category:'abonnements', note:'Free internet', frequency:'monthly', accountId:'main', nextDate:D('2026-11-28'), anchorDay:28 },
               { id:'r2', type:'expense', amount:12, category:'abonnements', note:'Plus tard', frequency:'monthly', accountId:'main', nextDate:D('2026-11-29'), anchorDay:29 }],
    transactions:[tx({ type:'income', amount:1000, category:'salaire', date:D('2026-11-02') })] }) });
  const { page, errors } = app;
  try{
    assert.match(await page.textContent('[data-home-tile="upcoming"]'), /Prélèvement\s*−40,00\s€\s*Free internet · 28 nov\./);
    const end = await page.evaluate(() => displayedEndOfMonth(computeForecast(), state.viewY, state.viewM));
    const amt = Math.max(0, Math.floor((end - 500) / 10) * 10);
    const fr = n => new Intl.NumberFormat('fr-FR',{minimumFractionDigits:2}).format(n).replace(/\s/g,'\\s');
    const diff0 = await page.evaluate(e => fmt0(e - 500), end);   // écart exact à l'euro (le versement, lui, est arrondi : amt)
    assert.ok(amt >= 0);
    assert.match(await page.textContent('.home-tile[data-home-tile="surplus"]'), /Pérou\s*1\s500\s€\s*sur 10\s000\s€/);   // en cours de mois : l'avancée du Pérou (13/12/2026)   // écart de fin novembre au coussin, estimé, versé le 5 décembre
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B20 Accueil épuré : Fin de mois avec l’écart au coussin, Il me reste en lignes avec une barre par enveloppe', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', data: baseData({ caTracker:{ enabled:true }, budgets:{ alimentation:300, loisirs:100 }, lastRolloverCheck:'2026-10',
    transactions:[tx({ type:'income', amount:1500, category:'salaire', date:D('2026-11-02') }), tx({ amount:100, category:'alimentation', date:D('2026-11-03') }), tx({ amount:120, category:'loisirs', date:D('2026-11-04') })] }) });
  const { page, errors } = app;
  try{
    // fin de mois = 1 500 − 100 − 120 − 200 restant en Alimentation = 1 080 → 580 au-dessus du coussin
    // barre en couleurs (11/12/2026) : les 200 restants sont libres (la fin de mois tient déjà le coussin)
    assert.match(await page.textContent('.home-balance'), /Fin de mois\s*1\s080,00\s€/);
    assert.match(await page.textContent('.home-legend'), /^\s*Encore 200\s€ à dépenser sans toucher au coussin\s*$/);
    assert.equal(await page.$('.home-balance .catbar-track'), null);            // plus de barre dans la case
    assert.match(await page.textContent('.home-env'), /^\s*Il me reste\s*Alimentation/);           // plus de total : les lignes seules
    const g = await page.$$eval('.home-env .env-gauge > [data-env-spent]', els => els.map(e => [e.style.width, e.style.background]));
    // projection hachurée au rythme du mois (14/12/2026) : Alimentation seulement (Loisirs déjà dépassée)
    const pr = await page.$$eval('.home-env [data-env-proj]', els => els.map(e => e.style.width));
    assert.deepEqual(pr, ['42%']);
    assert.deepEqual(g.map(x => x[0]), ['33%', '100%']);                       // Alimentation 100/300, Loisirs dépassée
    assert.match(g[1][1], /coral/);
    await page.evaluate(() => { state.data.caTracker.communCushion = 1500; rerender(); });
    // coussin de 1 500 : les 200 restants sont tous « dans le coussin », rien de libre
    assert.match(await page.textContent('.home-legend'), /^\s*Coussin entamé de 220\s€ même sans autre dépense\s*$/);   // 1 280 si on s'arrête là
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B21 Remboursement rattaché à une enveloppe : il diminue la dépense de l’enveloppe (3 places, 1 remboursée)', async () => {
  const app = await openApp({ now:'2026-12-06T12:00:00+01:00', data: baseData({ budgets:{ loisirs:150 }, lastRolloverCheck:'2026-11',
    transactions:[tx({ type:'income', amount:2000, category:'salaire', date:D('2026-12-01') }), tx({ id:'sp', amount:190.99, category:'loisirs', note:'Spectacle', date:D('2026-12-02') }), tx({ id:'rb', type:'income', amount:63, category:'autres_i', note:'Place ami', date:D('2026-12-03') })] }) });
  const { page, errors } = app;
  try{
    assert.match(await page.textContent('.home-env'), /Loisirs\s*−40,99\s€/);
    await page.evaluate(() => openEditTx('rb'));
    await page.click('[data-tx-refund="loisirs"]');
    await page.click('[data-submit-tx]');
    assert.equal(await page.evaluate(() => state.data.transactions.find(t => t.id === 'rb').refundEnv), 'loisirs');
    assert.match(await page.textContent('.home-env'), /Loisirs\s*22,01\s€/);
    await page.click('.tabbar [data-tab="budgets"]');
    assert.match(await page.textContent('.env-grid'), /Loisirs\s*22,01\s€\s*restants sur 150\s€/);
    // on peut le détacher
    await page.evaluate(() => openEditTx('rb'));
    await page.click('[data-tx-refund=""]');
    await page.click('[data-submit-tx]');
    assert.equal(await page.evaluate(() => state.data.transactions.find(t => t.id === 'rb').refundEnv), undefined);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B22 Transactions : un remboursement rattaché diminue les dépenses (pas un revenu), Gagné inchangé ; Sorties à venir dit « hors épargne »', async () => {
  const app = await openApp({ now:'2026-12-06T12:00:00+01:00', data: baseData({ budgets:{ loisirs:150 }, lastRolloverCheck:'2026-11',
    transactions:[tx({ type:'income', amount:2000, category:'salaire', date:D('2026-12-01') }), tx({ amount:190.99, category:'loisirs', note:'Spectacle', date:D('2026-12-02') }), tx({ id:'rb', type:'income', amount:63, category:'autres_i', note:'Place ami', date:D('2026-12-03'), refundEnv:'loisirs' })] }) });
  const { page, errors } = app;
  try{
    await page.click('.tabbar [data-tab="transactions"]');
    const grid = await page.textContent('.env-grid');
    assert.match(grid, /Revenus\s*2\s000,00\s€/);
    assert.match(grid, /Dépenses\s*127,99\s€/);
    assert.match(grid, /hors épargne/);
    const g = await page.evaluate(() => monthFigures(2026, 11));
    assert.equal(Math.round((g.inDone - g.outDone) * 100) / 100, 1872.01);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B24 Défis du mois : carte chez Julie seulement, jusqu’à 2 défis (montants seulement) cochés par Nicolas dans « Régler », réussis à la fin du mois', async () => {
  const app = await openApp({ now:'2026-12-06T12:00:00+01:00', data: baseData({ budgets:{ autres_d:150, loisirs:100 }, lastRolloverCheck:'2026-11',
    transactions:[ tx({ amount:177, category:'autres_d', date:D('2026-11-10') }), tx({ amount:40, category:'loisirs', date:D('2026-11-12') }), tx({ amount:30, category:'autres_d', date:D('2026-12-02') }) ] }) });
  const { page, errors } = app;
  try{
    await page.evaluate(() => setState({ tab:'budgets', monthlyRecapOpen:false, modal:null }));
    assert.equal(await page.$('.challenge-card'), null);                    // pas de carte chez Nicolas
    await page.click('[data-envlist="all"]');
    assert.match(await page.textContent('[data-challenge-open]'), /Défis de Julie · décembre\s*Autres sous 150\s€\s*Changer/);
    await page.click('[data-challenge-open]');
    const t = await page.textContent('.panel-challenge');
    assert.match(t, /1\/2 coché/);
    assert.match(t, /Autres a débordé de 27\s€ le mois dernier/);
    assert.match(t, /Au moins 30\s€ de reste au 31/);
    assert.doesNotMatch(t, /sans dépense|passages max/);                       // pas de defi qu'on gagne en ne notant pas
    await page.click('[data-challenge-toggle*="reste"]');
    assert.match(await page.textContent('.panel-challenge'), /2\/2 cochés/);
    await page.click('[data-challenge-toggle*="green"]');                      // un troisieme : refuse
    assert.equal((await page.evaluate(() => state.data.challenges['2026-12'])).length, 2);
    await page.click('[data-challenge-toggle*="autres_d"]');                   // on decoche le premier
    assert.deepEqual(await page.evaluate(() => state.data.challenges['2026-12']), [{ kind:'reste', min:30 }]);
    await page.click('[data-challenge-toggle*="loisirs"]');
    assert.deepEqual(await page.evaluate(() => state.data.challenges['2026-12']), [{ kind:'reste', min:30 }, { kind:'cap', cat:'loisirs', limit:90 }]);
    await page.evaluate(() => { localStorage.setItem('solde-simple','1'); closePanel('challenge'); closePanel('env'); rerender(); });
    const card = await page.textContent('.challenge-card');
    assert.match(card, /Défis de décembre/);
    assert.match(card, /2 défis en bonne voie/);   // carte compacte (19/12/2026) ; le détail est dans le panneau
    assert.equal(await page.$$eval('.challenge-card span[style*="border-radius:50%"]', e => e.length), 2);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
  // anciens defis « jours sans dépense » / « passages max » deja enregistres : ignores
  const app2 = await openApp({ now:'2027-01-02T10:00:00+01:00', storage:{ 'solde-simple':'1' }, data: baseData({ budgets:{ autres_d:150 }, lastRolloverCheck:'2026-12', challenges:{ '2026-12':[{ kind:'cap', cat:'autres_d', limit:150 }, { kind:'count', cat:'autres_d', max:3 }] },
    transactions:[ tx({ amount:30, category:'autres_d', date:D('2026-12-02') }) ] }) });
  try{
    await app2.page.evaluate(() => setState({ tab:'budgets', viewY:2026, viewM:11 }));
    const c2 = await app2.page.textContent('.challenge-card');
    assert.match(c2, /Défis de décembre[\s\S]*1[\s\S]*Défi réussi, bravo/);
    assert.doesNotMatch(c2, /passages/);
    assert.deepEqual(app2.errors, []);
  } finally { await app2.close(); }
});

test('B26 Carte météo : ours selon la fin de mois, barre des enveloppes, ligne selon le cas, mois passé sans barre', async () => {
  const data = baseData({ caTracker:{ enabled:true }, budgets:{ alimentation:600 }, lastRolloverCheck:'2026-11',
    transactions:[tx({ type:'income', amount:1000, category:'salaire', date:D('2026-11-02') }), tx({ amount:700, category:'autres_d', date:D('2026-11-05') }),
      tx({ type:'income', amount:1400, category:'salaire', date:D('2026-12-02') }), tx({ amount:200, category:'alimentation', date:D('2026-12-03') }), tx({ amount:150, category:'autres_d', date:D('2026-12-04') })] });
  const app = await openApp({ now:'2026-12-11T12:00:00+01:00', data });
  const { page, errors } = app;
  try{
    // novembre fini à 300 ; décembre : 300 + 1 400 − 200 − 150 − 400 restants = 950 → au-dessus de 800 : ravi, soleil
    assert.match(await page.textContent('.home-balance'), /Fin de mois\s*950,00\s€/);
    assert.equal(await page.getAttribute('.home-bear .weather-bear', 'data-weather'), 'sun');
    assert.equal(await page.$('.home-weather-cushion'), null);   // plus de trait (15/12/2026)
    assert.ok(await page.$('.home-weather-bar .seg-sure'));   // le bleu : ce qui reste de toute façon
    assert.match(await page.textContent('.home-legend'), /Encore 400\s€ à dépenser sans toucher au coussin/);
    assert.equal(await page.$('.home-legend .leg-cushion'), null);
    // une grosse dépense hors enveloppe : 950 − 700 = 250 → pluie ; 650 si on s'arrête là → 150 possibles avant le coussin
    await page.evaluate(() => { state.data.transactions.push({ id:'x1', type:'expense', amount:700, category:'autres_d', date:new Date('2026-12-10T12:00:00+01:00').toISOString(), accountId:'main', note:'' }); rerender(); });
    assert.equal(await page.getAttribute('.home-bear .weather-bear', 'data-weather'), 'rain');
    assert.match(await page.textContent('.home-legend'), /Encore 150\s€ à dépenser sans toucher au coussin/);   // 650 si on s'arrête là − 500
    // sous zéro même en s'arrêtant là : orage et la phrase de l'ours
    await page.evaluate(() => { state.data.transactions.push({ id:'x2', type:'expense', amount:800, category:'autres_d', date:new Date('2026-12-10T12:00:00+01:00').toISOString(), accountId:'main', note:'' }); rerender(); });
    assert.equal(await page.getAttribute('.home-bear .weather-bear', 'data-weather'), 'storm');
    // −550 tout dépensé, −150 si on s'arrête là : les 400 restants mèneraient tous à découvert
    assert.match(await page.textContent('.home-legend'), /^\s*À découvert de 150\s€ même sans autre dépense\s*$/);
    // mois passé : pas de barre, la phrase de fin de mois
    await page.evaluate(() => setState({ viewY:2026, viewM:10 }));
    assert.equal(await page.$('.home-weather-bar'), null);
    assert.match(await page.textContent('.home-sub'), /Mois fini sous ton coussin de 500\s€/);
    assert.equal(await page.getAttribute('.home-bear .weather-bear', 'data-weather'), 'rain');
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B27 Carte météo sans activité suivie (budget d’un enfant) : pas de trait de coussin, ligne jusqu’à zéro', async () => {
  const app = await openApp({ now:'2026-12-11T12:00:00+01:00', data: baseData({ budgets:{ loisirs:100 }, lastRolloverCheck:'2026-11',
    transactions:[tx({ type:'income', amount:300, category:'salaire', date:D('2026-12-02') }), tx({ amount:40, category:'loisirs', date:D('2026-12-03') })] }) });
  const { page, errors } = app;
  try{
    // 300 − 40 − 60 restants = 200 → ravi, soleil
    assert.equal(await page.getAttribute('.home-bear .weather-bear', 'data-weather'), 'sun');
    assert.equal(await page.$('.home-weather-cushion'), null);
    assert.match(await page.textContent('.home-legend'), /^\s*Encore 60\s€ à dépenser ce mois-ci\s*$/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('B28 Julie : + central (Dépense / Revenu), dépense sur ses enveloppes, revenu déposé dans une enveloppe au-delà de la dépense', async () => {
  const app = await openApp({ now:'2026-12-10T10:00:00+01:00', storage:{ 'solde-simple':'1' }, data: baseData({ budgets:{ loisirs:150, autres_d:100 }, lastRolloverCheck:'2026-12',
    transactions:[ tx({ amount:10, category:'loisirs', date:D('2026-12-02') }) ] }) });
  const { page, errors } = app;
  try{
    assert.equal(await page.$$eval('.tabbar button[data-tab]', e => e.length), 0);
    await page.click('.tab-add');
    const menu = await page.textContent('.add-menu');
    assert.match(menu, /Dépense/); assert.match(menu, /Revenu/); assert.doesNotMatch(menu, /Épargne/);
    await page.click('.add-opt >> nth=0');
    const chips = await page.$$eval('[data-tx-cat-quick]', e => e.map(x => x.dataset.txCatQuick).sort());
    assert.deepEqual(chips, ['autres_d', 'loisirs']);
    await page.click('[data-close-x-tx], .modal-head button').catch(()=>{});
    await page.evaluate(() => setState({ modal:null }));
    await page.click('.tab-add'); await page.click('.add-opt >> nth=1');
    assert.match(await page.textContent('.modal-sheet'), /Dans quelle enveloppe/);
    await page.fill('#txAmount', '25'); await page.fill('#txNote', 'Cadeau');
    await page.click('[data-tx-refund="loisirs"]');
    await page.click('text=Enregistrer');
    const r = await page.evaluate(() => { const t = state.data.transactions.find(x => x.type==='income'); const e = envelopeStatus(2026, 11).rows.find(x => x.id==='loisirs'); return { cat: t.category, env: t.refundEnv, left: e.left }; });
    assert.deepEqual(r, { cat:'autres_i', env:'loisirs', left:165 });   // 150 − 10 + 25
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});
