// Onglet Objectifs, partie « Mon épargne » : cartes refaites au style de l'accueil. Données fictives.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp, closeBrowser, baseData } = require('./harness');

test.after(closeBrowser);

const goals = [
  { id:'g1', name:'Voyage test', target:4000, current:1250, color:'#9B7FD4', accountId:'main', deadline:'2027-07-01T00:00:00.000Z' },
  { id:'g2', name:'Réserve test', target:3000, current:3000, color:'#7FB685', accountId:'main' },
];

test('G1 Cartes d’épargne : total, virements auto par mois, sans ajout ni retrait', async () => {
  const app = await openApp({ now:'2026-10-28T10:00:00+01:00', data: baseData({
    goals, goalTransfers:[{ goalId:'g1', amount:500, frequency:'monthly', nextDate:'2026-11-09T00:00:00.000Z' }],
  }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="goals"]');
    const total = await page.textContent('.goals-total-card');
    assert.match(total, /Déposé ce mois\s*0,00\s€\s*puis 500\s€ le 9 nov\./);   // remplacent « Effort en plus » et « Échéance » (26/12/2026)
    assert.match(total, /Voyage test\s*≈ 5\s250\s€\s*fin juillet, sur 4\s000\s€/);   // 1 250 + 8 × 500, même prévision que le détail
    await page.$eval('.obj-list [data-objpanel="goals"]', b => b.click());   // une ligne ouvre le détail des objectifs
    // Lignes de l'onglet sur une seule ligne (17/12/2026) : le verdict est dans le détail.
    const det = await page.textContent('.goals-detail-card');
    assert.match(det, /objectif tenu/);   // 1 250 + 8 virements de 500 : objectif tenu
    assert.match(det, /Objectif atteint/);
    // Plus d'ajout ni de retrait sur les cartes : ça passe par les boutons − / + de l'accueil.
    assert.equal(await page.$('#goalAmount-g1'), null);
    assert.equal(await page.$('[data-contribute="g1"]'), null);
    assert.equal(await page.$('[data-withdraw="g1"]'), null);
    assert.ok(await page.$('[data-del-goal="g1"]'));
    await page.click('[data-open-goaltransfer="g1"]');
    assert.equal(await page.evaluate(() => state.editingGoalTransferId), 'g1');
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G1b Case de l’objectif principal : même prévision que le détail malgré un gros retrait récent, virements du même jour additionnés', async () => {
  const app = await openApp({ now:'2026-12-26T18:50:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: baseData({
    goals:[{ ...goals[0], name:'Pérou', target:10000, current:2100, deadline:'2027-08-31T00:00:00.000Z', planned:[{ ym:'2027-01', amount:800 }] }, { id:'g3', name:'Réserve', target:5000, current:2000, color:'#7FB685', accountId:'main', deadline:'2027-06-30T00:00:00.000Z' }],
    goalTransfers:[{ id:'r1', goalId:'g1', amount:500, frequency:'monthly', nextDate:'2027-01-09T08:00:00.000Z' }, { id:'r2', goalId:'g3', amount:300, frequency:'monthly', nextDate:'2027-01-09T09:00:00.000Z' }],
    transactions:[{ id:'w', type:'income', category:'epargne_retour', amount:1300, date:'2026-09-25T10:00:00.000Z', goalId:'g1', accountId:'main', note:'' }] }) });
  try{
    await app.page.click('[data-tab="goals"]');
    const total = await app.page.textContent('.goals-total-card');
    assert.match(total, /puis 800\s€ le 9 janv\./);
    assert.match(total, /Pérou\s*≈ 6\s900\s€\s*fin août, sur 10\s000\s€/);   // 2 100 + 8 × 500 + 800
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});

test('G2 Objectifs : Détails, les cases et les lignes ouvrent Chiffre d’aff. / Virements / Objectifs dans une feuille par-dessus', async () => {
  const app = await openApp({ now:'2026-11-22T10:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: baseData({
    caTracker:{ months:{ '2026-11':4000 }, shineMonths:{ '2026-12':{ amount:1600, after:false, date:'2026-11-21' } } },
    goals:[{ id:'g1', name:'Pérou', target:10000, current:1500, color:'#6FA287', accountId:'main' }] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="goals"]');
    const card = await page.textContent('.goals-total-card');
    assert.match(card, /Total épargné[\s\S]*Chiffre d’aff\./);      // épargne en haut, activité dans les cases (05/12/2026)
    assert.match(card, /Pérou/);
    for(const sel of ['.ca-card', '.ca-shine-card', '.goal-card']) assert.equal(await page.$(sel), null);
    await page.click('.obj-tile[data-objpanel="ca"]');                // case Chiffre d'aff. : feuille par-dessus la page
    assert.ok(await page.$('.panel-sheet .ca-card #caInput'));
    assert.equal(await page.$('[data-toggle-shineplan]'), null);
    await page.click('.panel-sheet [data-objpanel="virements"]');     // une partie à la fois
    assert.ok(await page.$('.panel-sheet .ca-shine-card'));
    assert.equal(await page.$('.ca-card'), null);
    await page.click('.panel-sheet [data-objpanel="goals"]');
    assert.ok(await page.$('.panel-sheet .goal-card'));
    await page.click('[data-close-x-panel="obj"]');
    for(const sel of ['.panel-sheet', '.ca-card', '.ca-shine-card', '.goal-card']) assert.equal(await page.$(sel), null);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G3 Sans activité ni objectif : état vide, lien pour suivre une activité, pas de boutons', async () => {
  const app = await openApp({ now:'2026-11-22T10:00:00+01:00', data: baseData({ goals:[] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="goals"]');
    assert.match(await page.textContent('.goals-total-card'), /Pas encore d'objectif/);
    assert.equal(await page.$('[data-objpanel]'), null);
    assert.ok(await page.$('[data-enable-ca]'));
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G4 Prévision : versements prévus comptés, retard en €/mois, surplus de CA', async () => {
  const app = await openApp({ now:'2026-11-22T10:00:00+01:00', data: baseData({
    caTracker:{ months:{ '2026-11':6920 }, shineMonths:{ '2026-12':{ amount:1600, after:false, date:'2026-11-22' } } },
    goalTransfers:[{ goalId:'g1', amount:500, frequency:'monthly', nextDate:'2026-12-09T00:00:00.000Z' }],
    goals:[{ id:'g1', name:'Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main', deadline:'2027-08-01T00:00:00.000Z' }] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="goals"]');
    // 1 515 + 8 × 500 (déc. → juil.) = 5 515 → manque 4 485 sur 9 mois ≈ 500 €/mois
    let card = await page.textContent('.goals-total-card');
    assert.equal(await page.evaluate(() => { const g = state.data.goals[0]; return goalVerdict(g, goalForecast(g), 'août 2027').replace(/<[^>]+>/g, ''); }).then(t => /En août 2027 : ≈ 5\s515\s€ hors surplus · il manquera 4\s485\s€/.test(t)), true);
    // Surplus du 5 = fin de décembre estimée (virement Shine compris) − coussin du commun (500 €)
    assert.match(card, /atteint · \+2\s820\s€/);
    const commun = await page.evaluate(() => shineTransferPlan(2026, 11).commun);
    const endDec = await page.evaluate(() => displayedEndOfMonth(computeForecast(), 2026, 11));
    const fr = n => new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, '\\s');
    const sp = Math.max(0, Math.floor((endDec - 500) / 10) * 10);
    assert.match(card, sp >= 10 ? new RegExp(`Virements du 5\\s*≈ ${fr(sp)},00\\s€\\s*surplus à verser`) : /Virements du 5\s*—\s*pas de surplus/);
    await page.evaluate(() => setState({ goalDeadlineModalId:'g1' }));
    await page.fill('#goalPlanLabel', '13e mois');
    await page.fill('#goalPlanAmount', '800');
    await page.fill('#goalPlanMonth', '2027-01');
    await page.click('[data-add-goalplan="g1"]');
    await page.fill('#goalPlanAmount', '800');
    await page.fill('#goalPlanMonth', '2027-07');
    await page.click('[data-add-goalplan="g1"]');
    assert.equal(await page.evaluate(() => state.data.goals[0].planned.length), 2);
    assert.match(await page.textContent('#goalDeadlinePreview'), /auto 4\s000\s*prévus 1\s600\s*manque 2\s885[\s\S]*≈ 330\s€\/mois de plus sur 9 mois/);
    await page.evaluate(() => setState({ goalDeadlineModalId:null }));
    assert.match(await page.evaluate(() => { const g = state.data.goals[0]; return goalVerdict(g, goalForecast(g), 'août 2027'); }), /il manquera 2\s885\s€/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G5 Versements prévus arrivés : rappel sur l’accueil, « C’est fait » fait monter l’objectif (bascule depuis un autre objectif)', async () => {
  const app = await openApp({ now:'2027-06-03T10:00:00+02:00', data: baseData({
    goals:[
      { id:'g1', name:'Voyage au Pérou', target:10000, current:6000, color:'#6FA287', accountId:'main', deadline:'2027-08-31T00:00:00.000Z',
        planned:[{ ym:'2027-06', amount:447, label:'Bascule de précaution' }, { ym:'2027-07', amount:800, label:'13e mois' }] },
      { id:'g2', name:'Épargne de Précaution', target:5000, current:5447, color:'#9B7FD4', accountId:'main' } ] }) });
  const { page, errors } = app;
  try{
    const card = await page.textContent('.planned-due-card');
    assert.match(card, /Bascule de précaution/);
    assert.doesNotMatch(card, /13e mois/);                     // juillet : pas encore
    assert.equal(await page.inputValue('#plannedSrc-g1-0'), 'goal:g2');
    const txBefore = await page.evaluate(() => state.data.transactions.length);
    await page.click('[data-planned-done="g1"]');
    const r = await page.evaluate(() => ({ p: state.data.goals[0].current, c: state.data.goals[1].current, n: state.data.goals[0].planned.length, tx: state.data.transactions.length }));
    assert.deepEqual(r, { p: 6447, c: 5000, n: 1, tx: txBefore });
    assert.equal(await page.$('.planned-due-card'), null);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G6 Liste « Le 5 » sur l’accueil : virements du mois, surplus au-dessus du coussin, versement, puis disparaît', async () => {
  const app = await openApp({ now:'2026-12-05T10:00:00+01:00', data: baseData({
    caTracker:{ months:{ '2026-11':5000 }, shineMonths:{ '2026-12':{ amount:1600, after:false, date:'2026-12-05' } } },
    goals:[{ id:'g1', name:'Voyage au Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main', deadline:'2027-08-31T00:00:00.000Z' }] }) });
  const { page, errors } = app;
  try{
    assert.match(await page.textContent('.day5-banner'), /Le 5 décembre[\s\S]*CA de novembre/);
    await page.click('[data-day5-open]');
    const card = await page.textContent('.panel-day5');
    assert.match(card, /Le 5 décembre/);
    assert.match(card, /Relevé du commun de novembre, CA final/);
    const plan = await page.evaluate(() => shineTransferPlan(2026, 11));
    const fr = n => new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, '\\s');
    assert.match(card, new RegExp(`Vers le LCL commun${fr(plan.commun)}\\s€`));
    const sp = await page.evaluate(() => day5Surplus());
    assert.equal(Number(await page.inputValue('#day5Amt')), sp.amount);
    assert.equal(sp.amount, Math.max(0, Math.floor((sp.end - 500) / 10) * 10));
    await page.click('[data-day5-check="update"]');
    await page.click('[data-day5-check="transfers"]');
    await page.fill('#day5Amt', '250');
    await page.click('[data-pay-surplus="2026-12"]');
    assert.equal(await page.evaluate(() => state.data.goals[0].current), 1765);
    assert.equal(await page.$('.day5-card'), null);                 // tout est fait
    assert.equal(await page.$('.day5-banner'), null);
    // Objectifs (novembre) : le surplus du 5 déc. apparaît comme versé
    await page.evaluate(() => setState({ toast:null, tab:'goals', viewY:2026, viewM:10 }));
    assert.match(await page.textContent('.surplus-box'), /Surplus versé\s*250,00\s€/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G7 « Le 5 » : « Rien ce mois-ci » valide l’étape, pas de liste avant décembre 2026 ni sans activité', async () => {
  let app = await openApp({ now:'2026-12-06T10:00:00+01:00', data: baseData({
    caTracker:{ months:{ '2026-11':4000 }, day5:{ '2026-12':{ update:true, transfers:true } } },
    goals:[{ id:'g1', name:'Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main' }] }) });
  try{
    await app.page.click('[data-day5-open]');
    await app.page.click('[data-day5-check="skip"]');
    assert.equal(await app.page.$('.day5-card'), null);
    assert.equal(await app.page.$('.day5-banner'), null);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
  app = await openApp({ now:'2026-11-22T10:00:00+01:00', data: baseData({ caTracker:{ months:{ '2026-11':4000 } } }) });
  try{ assert.equal(await app.page.$('.day5-banner'), null); } finally { await app.close(); }
  app = await openApp({ now:'2026-12-05T10:00:00+01:00', data: baseData({}) });
  try{ assert.equal(await app.page.$('.day5-banner'), null); } finally { await app.close(); }
});

test('G8 Objectifs de même couleur : couleurs différentes au chargement, et la pastille permet d’en choisir une', async () => {
  const app = await openApp({ now:'2026-11-22T10:00:00+01:00', data: baseData({
    goals:[{ id:'g1', name:'Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main' },
           { id:'g2', name:'Précaution', target:5000, current:1947, color:'#6FA287', accountId:'main' }] }) });
  const { page, errors } = app;
  try{
    const cols = await page.evaluate(() => state.data.goals.map(g=>g.color));
    assert.notEqual(cols[0].toLowerCase(), cols[1].toLowerCase());
    await page.click('[data-tab="goals"]');
    await page.click('.panel-sheet [data-goalcolor-open="g2"]');
    await page.click('.panel-sheet [data-goalcolor-set="g2"][data-color="#D6829F"]');
    assert.equal(await page.evaluate(() => state.data.goals[1].color), '#D6829F');
    await page.reload();
    assert.equal(await page.evaluate(() => state.data.goals[1].color), '#D6829F');   // pas de réattribution
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G9 Dépôt sur épargne récurrent rattaché à un objectif (arrondis) : PRÉVU, puis l’objectif monte à sa date ; compté dans la prévision', async () => {
  const goals = [{ id:'g1', name:'Voyage au Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main', deadline:'2027-08-31T00:00:00.000Z' }];
  let app = await openApp({ now:'2026-11-22T21:00:00+01:00', data: baseData({ goals }) });
  try{
    const { page } = app;
    const before = await page.evaluate(() => goalForecast(state.data.goals[0]).projected);
    await page.evaluate(() => { txFormState = { type:'expense', category:'epargne', date:'2026-11-30', recurring:true, frequency:'monthly', note:'Arrondis LCL', amount:'', editingId:null, photo:null, accountId:'main' }; state.txAdvancedOpen = true; setState({ modal:'addTx' }); });
    await page.click('[data-tx-goal="g1"]');
    await page.evaluate(() => { txFormState.amount = 15; });
    await page.fill('#txAmount', '15').catch(()=>{});
    await page.evaluate(() => document.querySelector('[data-submit-tx]').click());
    const r = await page.evaluate(() => ({ rule: state.data.recurring.find(r=>r.goalId==='g1'), cur: state.data.goals[0].current, tx: state.data.transactions.filter(t=>t.goalId==='g1').length }));
    assert.ok(r.rule, 'règle rattachée');
    assert.equal(r.rule.nextDate.slice(0,10), '2026-11-30');
    assert.equal(r.cur, 1515);                 // pas encore passé
    assert.equal(r.tx, 0);
    const after = await page.evaluate(() => goalForecast(state.data.goals[0]).projected);
    assert.equal(after - before, 15 * 10);     // 30 nov → 30 août : 10 échéances
    assert.deepEqual(app.errors, []);
    const data = await page.evaluate(() => state.data);
    await app.close();
    app = await openApp({ now:'2026-11-30T21:00:00+01:00', data });
    const r2 = await app.page.evaluate(() => ({ cur: state.data.goals[0].current, tx: state.data.transactions.filter(t=>t.goalId==='g1').length }));
    assert.deepEqual(r2, { cur:1530, tx:1 });
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});

test('G10 Récurrence existante des arrondis (15 €, sans objectif) : rattachée une fois au Pérou', async () => {
  const app = await openApp({ now:'2026-11-22T22:00:00+01:00', data: baseData({
    goals:[{ id:'g1', name:'Voyage au Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main' }],
    recurring:[{ id:'rr', type:'expense', amount:15, category:'epargne', note:'', frequency:'monthly', accountId:'main', nextDate:'2026-11-30T00:00:00.000Z', anchorDay:30 },
               { id:'big', type:'expense', amount:300, category:'epargne', note:'Autre', frequency:'monthly', accountId:'main', nextDate:'2026-11-30T00:00:00.000Z', anchorDay:30 }] }) });
  try{
    const r = await app.page.evaluate(() => state.data.recurring.map(r=>[r.goalId||null, r.note, r.amount, r.anchorDay, r.nextDate.slice(0,10)]));
    assert.deepEqual(r, [['g1','Arrondis LCL',15,30,'2026-11-30'], [null,'Autre',300,30,'2026-11-30'], ['g1','Arrondis LCL',15,15,'2026-12-15']]);   // 2e échéance le 15
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});

test('G11 Arrondis supprimés avant le rattachement : les deux échéances (15 et 30) sont recréées vers le Pérou, une fois', async () => {
  const app = await openApp({ now:'2026-11-22T22:00:00+01:00', data: baseData({ arrondisLinked:true, arrondisTwice:true, arrondisV2:false,
    goals:[{ id:'g1', name:'Voyage au Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main' }], recurring:[] }) });
  try{
    const r = await app.page.evaluate(() => state.data.recurring.map(r=>[r.note, r.amount, r.anchorDay, r.nextDate.slice(0,10), r.goalId]));
    assert.deepEqual(r, [['Arrondis LCL',15,15,'2026-12-15','g1'], ['Arrondis LCL',15,30,'2026-11-30','g1']]);
    await app.page.click('[data-tab="transactions"]');
    await app.page.click('[data-txlist="upOut"]');
    assert.match(await app.page.textContent('.tx-list-card'), /Arrondis LCL\s*PRÉVU/);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});

test('G12 Chiffre d’affaires : pastille de couleur comme un objectif, la couleur se change et colore la barre', async () => {
  const app = await openApp({ now:'2026-11-24T12:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: baseData({
    caTracker:{ months:{ '2026-11':3000 } }, goals:[{ id:'g1', name:'Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main' }] }) });
  const { page, errors } = app;
  try{
    await page.click('[data-tab="goals"]');
    await page.click('.obj-tile[data-objpanel="ca"]');                 // la pastille est dans la fenêtre du CA (05/12/2026)
    await page.click('.panel-sheet [data-cacolor-open]');
    await page.click('[data-cacolor-set="#8B7FD6"]');
    assert.equal(await page.evaluate(() => state.data.caTracker.color), '#8B7FD6');
    const bar = await page.evaluate(() => getComputedStyle(document.querySelector('.panel-sheet .ca-card .catbar-fill')).backgroundColor);
    assert.equal(bar, 'rgb(139, 127, 214)');
    const dot = await page.evaluate(() => getComputedStyle(document.querySelector('.obj-tile[data-objpanel="ca"] span[style*="border-radius:50%"]')).backgroundColor);
    assert.equal(dot, 'rgb(139, 127, 214)');                           // la case du CA prend la couleur aussi
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G13 Retrait d’épargne saisi en revenu : on choisit l’objectif et il baisse', async () => {
  const app = await openApp({ now:'2026-11-30T15:00:00+01:00', data: baseData({ goals }) });
  const { page, errors } = app;
  try{
    await page.click('.tab-add'); await page.click('.add-menu [data-open="addTx"][data-tx-type="income"]');
    await page.fill('#txAmount', '300');
    await page.selectOption('#txCategorySelect', 'epargne_retour');
    await page.waitForSelector('[data-tx-goal="g2"]');
    assert.match(await page.textContent('.modal-sheet'), /De quel objectif \?/);
    await page.click('[data-tx-goal="g2"]');
    await page.click('[data-submit-tx]');
    const r = await page.evaluate(()=>({ cur: state.data.goals.find(g=>g.id==='g2').current,
      tx: state.data.transactions.find(t=>t.category==='epargne_retour') }));
    assert.equal(r.cur, 2700);
    assert.equal(r.tx.goalId, 'g2');
    assert.equal(r.tx.amount, 300);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G14 « Le 5 » : pas de carte du 1er au 3, elle arrive le 4', async () => {
  const data = baseData({ caTracker:{ months:{ '2026-11':4000 } } });
  let app = await openApp({ now:'2026-12-01T08:00:00+01:00', data });
  try{ assert.equal(await app.page.$('.day5-banner'), null); assert.deepEqual(app.errors, []); } finally { await app.close(); }
  app = await openApp({ now:'2026-12-04T08:00:00+01:00', data });
  try{ assert.ok(await app.page.$('.day5-banner')); } finally { await app.close(); }
});

test('G15 « Le 5 » : visible avant le 4 si Skoot a déjà payé (solde Shine saisi « Déjà reçu »)', async () => {
  const app = await openApp({ now:'2026-12-01T18:30:00+01:00', data: baseData({ caTracker:{ months:{ '2026-11':5204 }, shineMonths:{ '2026-12':{ amount:3200, after:true, date:'2026-12-01' } } } }) });
  try{ assert.ok(await app.page.$('.day5-banner')); assert.deepEqual(app.errors, []); } finally { await app.close(); }
});

test('G16 « Le 5 » : bandeau compact qui déplie la liste ; « Rien ce mois-ci » coche le rond, et on peut le décocher', async () => {
  const app = await openApp({ now:'2026-12-05T10:00:00+01:00', data: baseData({
    caTracker:{ months:{ '2026-11':4000 }, day5:{ '2026-12':{ update:true } } },
    goals:[{ id:'g1', name:'Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main' }] }) });
  const { page, errors } = app;
  try{
    const banner = await page.textContent('.day5-banner');
    assert.match(banner, /À faire : virements/);
    assert.equal(await page.$$eval('.day5-banner .day5-steps .on', e=>e.length), 1);
    assert.equal(await page.$('.panel-day5'), null);
    await page.click('[data-day5-open]');
    await page.click('[data-day5-check="skip"]');
    assert.ok(await page.$('.panel-day5 [data-day5-check="skip"]'));          // rond coché, toujours là
    await page.click('.panel-day5 [data-day5-check="skip"]');                   // décocher
    assert.match(await page.textContent('.panel-day5'), /Rien ce mois-ci/);
    await page.click('[data-close-x-panel="day5"]');
    assert.equal(await page.$('.panel-day5'), null);
    assert.ok(await page.$('.day5-banner'));
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G17 Virement Shine déjà enregistré le 5 à l’ancien montant : la saisie du CA le remet au bon montant', async () => {
  const app = await openApp({ now:'2027-01-05T09:00:00+01:00', data: baseData({}) });
  const { page, errors } = app;
  try{
    const r = await page.evaluate(() => {
      const d = JSON.parse(JSON.stringify(state.data));
      d.recurring = [{ id:'shv', type:'income', amount:1010, category:'salaire', note:'Virement Shine', frequency:'monthly', nextDate:'2027-02-05T00:00:00.000Z', anchorDay:5, accountId:'main' }];
      d.transactions.push({ id:'posted', type:'income', amount:1010, category:'salaire', note:'Virement Shine', date:new Date(2027,0,5,8).toISOString(), accountId:'main', recurringId:'shv' });
      d.caTracker = Object.assign({}, d.caTracker || {}, { rate:0.375, floor:1500, urssaf:0.23, persoBase:220, moto:697, motoEnd:'2027-08', communNeed:370, communCushion:500,
        months:{ '2026-12':4300 }, shineMonths:{ '2027-01':{ amount:3600, after:true, date:'2027-01-04' } }, shineRuleId:'shv' });
      const plan = shineTransferPlan(2027, 0, d);
      const out = syncShineRecurring(d, '2027-01');
      return { commun: plan && plan.commun, out, posted: d.transactions.find(t=>t.id==='posted').amount, rule: d.recurring[0].amount };
    });
    assert.ok(r.commun > 0 && r.commun !== 1010, JSON.stringify(r));
    assert.equal(r.posted, r.commun);      // l'operation deja passee suit le calcul
    assert.equal(r.rule, r.commun);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G18 Saisies manquantes : « Mettre l’appli à jour » refusé sans le solde Shine ; l’accueil prévient que la fin de mois est une estimation', async () => {
  // Le 5 janvier, rien de saisi pour janvier : impossible de cocher l'étape 1.
  let app = await openApp({ now:'2027-01-05T10:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: baseData({
    caTracker:{ months:{ '2026-11':5000, '2026-12':4300 }, shineMonths:{ '2026-12':{ amount:1600, after:true, date:'2026-12-01' } } },
  }) });
  try{
    await page_click_day5(app.page);
    await app.page.click('[data-day5-check="update"]');
    assert.match(await app.page.textContent('.toast'), /D’abord|D'abord : solde Shine de janvier/);
    assert.equal(await app.page.evaluate(() => !!((state.data.caTracker.day5||{})['2027-01']||{}).update), false);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
  // Étapes cochées (ancienne sauvegarde) mais solde Shine absent : l'accueil le dit sous la fin de mois.
  app = await openApp({ now:'2027-01-05T10:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: baseData({
    caTracker:{ months:{ '2026-11':5000, '2026-12':4300 }, shineMonths:{ '2026-12':{ amount:1600, after:true, date:'2026-12-01' } }, day5:{ '2027-01':{ update:true, transfers:true, skip:true } } },
  }) });
  try{
    assert.match(await app.page.textContent('.home-sub'), /Estimation : solde Shine de janvier à saisir/);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});
async function page_click_day5(page){ await page.click('[data-day5-open]'); }

test('G6b Le 5 avec sauvegarde automatique : 4e étape « Fichier du mois », cochée dès que le fichier est exporté ce mois-ci', async () => {
  const app = await openApp({ now:'2026-12-05T10:00:00+01:00', data: baseData({ lastExportDate:'2026-11-20T09:00:00.000Z',
    caTracker:{ months:{ '2026-11':5000 }, shineMonths:{ '2026-12':{ amount:3000, after:true, date:'2026-12-05' } } },
    goals:[{ id:'g1', name:'Voyage au Pérou', target:10000, current:1515, color:'#6FA287', accountId:'main', deadline:'2027-08-31T00:00:00.000Z' }] }) });
  const { page, errors } = app;
  try{
    await page.route('https://fake.supabase.co/**', r => r.abort());
    await page.evaluate(() => { localStorage.setItem('solde-sync-config', JSON.stringify({ url:'https://fake.supabase.co', foyer:'f', session:{ access_token:'x' }, key:'k', role:'principal', lastOk:new Date().toISOString() })); setState({ day5Open:true }); });
    assert.match(await page.textContent('.day5-card'), /Fichier du mois/);
    assert.equal(await page.evaluate(() => exportReminderMsg()), null);             // pas de second bandeau
    assert.match(await page.textContent('body'), /0 sur 4/);
    await page.evaluate(() => { mutateData(d => { d.lastExportDate = new Date().toISOString(); }); });
    assert.match(await page.textContent('body'), /1 sur 4/);                        // fichier coché
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
});

test('G7 Carte « Total épargné » : un tap ouvre la liste des dépôts (17/12/2026), le + ouvre toujours un nouvel objectif', async () => {
  const data = baseData();
  data.goals = [{ id:'g1', name:'Voyage', target:1000, current:300, color:'#5BB5C9' }];
  data.transactions = [
    { id:'d1', type:'expense', amount:200, category:'epargne', goalId:'g1', note:'Virement auto vers "Voyage"', date:'2026-12-09T10:00:00.000Z', accountId:'main' },
    { id:'d2', type:'income', amount:50, category:'epargne_retour', goalId:'g1', note:'Retrait de "Voyage"', date:'2026-11-20T10:00:00.000Z', accountId:'main' },
    { id:'d3', type:'expense', amount:150, category:'epargne', goalId:'g1', note:'Arrondis LCL', date:'2026-11-15T10:00:00.000Z', accountId:'main' },
    { id:'d4', type:'expense', amount:99, category:'epargne', goalId:'g1', note:'futur', date:'2026-12-30T10:00:00.000Z', accountId:'main' },
  ];
  const app = await openApp({ now:'2026-12-17T12:00:00+01:00', data });
  try {
    const { page } = app;
    await page.click('.tabbar [data-tab="goals"]');
    await page.evaluate(() => document.querySelector('.obj-top .mono').click());
    await page.waitForSelector('.panel-sheet .depot-row');
    const rows = await page.$$eval('.panel-sheet .depot-row', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
    assert.equal(rows.length, 3);                                   // pas le dépôt futur
    assert.match(rows[0], /Voyage\s*9 déc\. · Virement auto \+200,00\s€/);
    assert.match(rows[1], /Retrait −50,00\s€/);
    assert.match(rows[2], /15 nov\. · Arrondis \+150,00\s€/);
    assert.match(await page.textContent('.panel-sheet'), /total net 300,00\s€/);
    assert.deepEqual(app.errors, []);
  } finally { await app.close(); }
});
