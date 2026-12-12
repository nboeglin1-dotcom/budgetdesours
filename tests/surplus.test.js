// Tests des calculs d'argent du 5 : surplus (même chiffre partout, passage d'un mois à l'autre)
// et saisies manquantes. Données fictives, montants calculés à la main.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp, closeBrowser, baseData } = require('./harness');

test.after(closeBrowser);

const D = (s) => new Date(s + 'T00:00:00.000Z').toISOString();
const tx = (o) => Object.assign({ id:Math.random().toString(36).slice(2), type:'expense', accountId:'main', note:'' }, o);
async function withApp(opts, fn){
  const app = await openApp(opts);
  try{ await fn(app); } finally { await app.close(); }
}
// Commun simple : 2 000 € fin novembre (solde réel), une enveloppe de 300 € dont 100 € dépensés en décembre,
// rien d'autre de prévu. Fin de décembre estimée = 2 000 − 100 − (300 − 100) = 1 700 €.
// Depuis le 12/12/2026, le 5 on vire le surplus RÉEL du mois écoulé (fin novembre − coussin).
const decData = (ca = {}) => baseData({
  budgets: { alimentation:300 },
  goals: [{ id:'g1', name:'Voyage au Pérou', target:10000, current:1000, color:'#5FB4C4' }],
  rolloverEnabled:false, lastRolloverCheck:'2026-11',
  transactions: [
    tx({ type:'income', amount:2000, category:'ajustement', date:D('2026-11-30') }),
    tx({ amount:100, category:'alimentation', date:D('2026-12-03') }),
  ],
  caTracker: Object.assign({ months:{ '2026-11':5000 }, shineMonths:{ '2026-12':{ amount:3000, after:true, date:'2026-12-01' } }, communCushion:500 }, ca),
});

test.describe('Surplus du 5', () => {
  test('S1 Le 5 : surplus réel de fin du mois écoulé − coussin, arrondi à la dizaine inférieure ; même chiffre dans « Le 5 », l’accueil et Objectifs', () =>
    withApp({ now:'2026-12-05T10:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: decData() }, async ({ page, errors }) => {
      const r = await page.evaluate(() => ({ sp: day5Surplus(), next: nextSurplusInfo() }));
      assert.equal(Math.round(r.sp.end), 2000);              // solde réel fin novembre
      assert.equal(r.sp.amount, 1500);                       // 2 000 − 500
      assert.equal(r.next.amount, 1500);
      assert.equal(r.next.exact, true);
      assert.equal(r.next.sub, 'à virer le 5');
      assert.match(await page.textContent('[data-home-tile="surplus"]'), /Coussin · fin nov\.\s*\+1\s500\s€\s*1\s500\s€ à virer/);
      await page.$eval('[data-day5-open]', b => b.click());
      assert.equal(await page.inputValue('#day5Amt'), '1500');
      await page.$eval('[data-close-x-panel="day5"]', b => b.click());
      await page.$eval('[data-tab="goals"]', b => b.click());
      assert.match(await page.evaluate(() => [...document.querySelectorAll('.obj-tile')].map(e=>e.textContent).join('|')), /Virements du 5\s*1\s500,00\s€\s*à virer le 5/);
      assert.deepEqual(errors, []);
    }));

  test('S2 Arrondi : 2 039 € fin novembre avec 500 € de coussin donne 1 530 € (jamais au-dessus)', () =>
    withApp({ now:'2026-12-05T10:00:00+01:00', data: decData() }, async ({ page }) => {
      const amount = await page.evaluate(() => {
        mutateData(d => { d.transactions.push({ id:'x', type:'income', amount:39, category:'ajustement', accountId:'main', note:'', date:new Date(2026,10,30).toISOString() }); });
        return day5Surplus().amount;
      });
      assert.equal(amount, 1530);
    }));

  test('S3 Fin de mois sous le coussin : surplus 0, la case Coussin affiche l’écart en moins', () =>
    withApp({ now:'2026-12-05T10:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: decData() }, async ({ page, errors }) => {
      await page.evaluate(() => { mutateData(d => { d.transactions.push({ id:'y', type:'expense', amount:1600, category:'logement', accountId:'main', note:'', date:new Date(2026,10,29).toISOString() }); }); });
      assert.equal(await page.evaluate(() => nextSurplusInfo().amount), 0);
      assert.match(await page.textContent('[data-home-tile="surplus"]'), /Coussin · fin nov\.\s*−100\s€\s*rien à virer le 5/);
      assert.deepEqual(errors, []);
    }));

  test('S4 Surplus de novembre passé (« Rien ce mois-ci ») : on montre celui de fin décembre, estimé ; versé : « versé le 5 »', () =>
    withApp({ now:'2026-12-05T10:00:00+01:00', data: decData({ day5:{ '2026-12':{ update:true, transfers:true, skip:true } } }) }, async ({ page }) => {
      const r = await page.evaluate(() => {
        const a = nextSurplusInfo();
        state.data.caTracker.surplusPaid = { '2027-01':{ amount:300, date:'2027-01-05' } };
        const b = nextSurplusInfo();
        return { a, b };
      });
      assert.deepEqual([r.a.amount, r.a.sub, r.a.exact], [1200, 'à virer le 5 janv.', false]);   // fin décembre estimée 1 700 − 500
      assert.equal(r.b.done, true);
      assert.equal(r.b.sub, 'versé le 5 janv.');
    }));
});

test.describe('Saisies manquantes', () => {
  test('S5 Avant le 4 : rien ne manque ; le 4 sans solde Shine du mois : il manque ; saisi : plus rien', () =>
    withApp({ now:'2027-01-03T10:00:00+01:00', data: decData({ months:{ '2026-11':5000, '2026-12':4000 } }) }, async ({ page }) => {
      const r = await page.evaluate(() => {
        const before = dataGaps(new Date(2027,0,3,10)).ca;
        const on4 = dataGaps(new Date(2027,0,4,10)).ca;
        state.data.caTracker.shineMonths['2027-01'] = { amount:2500, after:true, date:'2027-01-04' };
        const after = dataGaps(new Date(2027,0,4,10)).ca;
        return { before, on4, after };
      });
      assert.deepEqual(r.before, []);
      assert.deepEqual(r.on4, ['solde Shine de janvier']);
      assert.deepEqual(r.after, []);
    }));

  test('S6 CA du mois précédent absent : signalé ; relevé importé il y a 41 jours : « à vérifier »', () =>
    withApp({ now:'2027-01-10T10:00:00+01:00', data: decData() }, async ({ page }) => {
      const r = await page.evaluate(() => {
        state.data.lastBankImport = { date:new Date(2026,10,30,10).toISOString(), fixed:0, added:0 };
        return dataGaps(new Date(2027,0,10,10));
      });
      assert.deepEqual(r.ca, ['CA de décembre', 'solde Shine de janvier']);
      assert.deepEqual(r.other, ['relevé pas importé depuis 41 jours']);
    }));

  test('S7 Sans activité suivie (budget d’un enfant) : jamais de saisie Shine demandée', () =>
    withApp({ now:'2027-01-10T10:00:00+01:00', data: baseData({ transactions:[ tx({ type:'income', amount:50, category:'salaire', date:D('2027-01-02') }) ] }) }, async ({ page }) => {
      assert.deepEqual(await page.evaluate(() => dataGaps().ca), []);
    }));

  test('S8 Case Surplus : un appui ouvre le détail ; choisir « Le laisser sur le commun » passe l’étape du 5, choisir un objectif le reprend dans « Le 5 »', () =>
    withApp({ now:'2026-12-05T10:00:00+01:00', storage:{ 'solde-ui-prefs':'{}' }, data: decData() }, async ({ page, errors }) => {
      await page.evaluate(() => document.querySelector('[data-surplus-open]').click());
      assert.match(await page.textContent('body'), /Où va le surplus/);
      await page.evaluate(() => document.querySelector('[data-surplus-dest="commun"]').click());
      assert.equal(await page.evaluate(() => state.data.caTracker.surplusGoal), 'commun');
      await page.evaluate(() => setState({ surplusOpen:false, day5Open:true }));
      assert.match(await page.textContent('.day5-card'), /Surplus laissé sur le commun/);
      await page.evaluate(() => setState({ day5Open:false, surplusOpen:true }));
      await page.evaluate(() => document.querySelector('[data-surplus-dest="g1"]').click());
      await page.evaluate(() => setState({ surplusOpen:false, day5Open:true }));
      assert.match(await page.textContent('.day5-card'), /Surplus vers Voyage au Pérou/);
      assert.deepEqual(errors, []);
    }));
});
