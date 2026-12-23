// Synchronisation entre deux téléphones (Nicolas = principal, Julie = secondaire),
// contre un faux service qui imite Supabase (auth, fonctions creer_foyer / rejoindre_foyer,
// table « elements » avec règles d'accès par foyer). Données fictives.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp, closeBrowser, baseData } = require('./harness');

test.after(closeBrowser);

const URL_ = 'https://fake.supabase.co';
const D = (s) => new Date(s + 'T00:00:00.000Z').toISOString();
const tx = (o) => Object.assign({ id:Math.random().toString(36).slice(2), type:'expense', accountId:'main', note:'' }, o);

function fakeSupabase(){
  const users = new Map();      // email -> { id, password }
  const membres = new Map();    // user id -> foyer
  const foyers = new Set();
  const elements = new Map();   // foyer|id -> row
  let clock = Date.parse('2026-12-05T09:00:00Z');
  const state = { offline: false, requests: 0, expired: false, refreshOk: false };
  const now = () => new Date(clock += 7).toISOString();
  const json = (route, status, body) => route.fulfill({ status, contentType:'application/json', body: JSON.stringify(body) });
  const userOf = (req) => { const a = req.headers()['authorization'] || ''; const m = a.match(/^Bearer tok-(.+)$/); return m ? m[1] : null; };
  async function handler(route){
    const req = route.request(); const u = new URL(req.url()); state.requests++;
    if(state.offline) return route.abort('internetdisconnected');
    if(req.headers()['apikey'] !== 'sb_publishable_test') return json(route, 401, { message:'Invalid API key' });
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    if(u.pathname === '/auth/v1/signup'){
      if(users.has(body.email)) return json(route, 422, { msg:'User already registered' });
      const id = 'u' + users.size; users.set(body.email, { id, password: body.password });
      return json(route, 200, { access_token:'tok-' + id, refresh_token:'ref-' + id, user:{ id, email: body.email } });
    }
    if(u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'refresh_token'){
      if(!state.refreshOk) return json(route, 400, { error_description:'Invalid Refresh Token' });
      const id = String(body.refresh_token).replace(/^ref-/, '');
      return json(route, 200, { access_token:'tok-' + id, refresh_token:'ref-' + id, user:{ id } });
    }
    if(u.pathname === '/auth/v1/token'){
      if(state.expired) state.expired = false;   // une vraie connexion redonne une session valide
      const usr = users.get(body.email);
      if(!usr || usr.password !== body.password) return json(route, 400, { error_description:'Invalid login credentials' });
      return json(route, 200, { access_token:'tok-' + usr.id, refresh_token:'ref-' + usr.id, user:{ id: usr.id, email: body.email } });
    }
    const uid = userOf(req);
    if(!uid || state.expired) return json(route, 401, { message:'JWT expired' });
    if(u.pathname === '/rest/v1/rpc/creer_foyer'){
      if(!membres.has(uid)){ const f = 'f-' + (foyers.size + 1) + '-0000-4000-8000-000000000000'; foyers.add(f); membres.set(uid, f); }
      return json(route, 200, membres.get(uid));
    }
    if(u.pathname === '/rest/v1/rpc/rejoindre_foyer'){
      if(!foyers.has(body.code)) return json(route, 400, { message:'Code du foyer inconnu' });
      membres.set(uid, body.code); return json(route, 200, body.code);
    }
    if(u.pathname === '/rest/v1/elements'){
      const mine = membres.get(uid);
      if(req.method() === 'POST'){
        for(const r of body){
          if(r.foyer_id !== mine) return json(route, 403, { message:'RLS' });
          elements.set(r.foyer_id + '|' + r.id, Object.assign({}, r, { modifie_le: now(), modifie_par: uid }));
        }
        return route.fulfill({ status:201, body:'' });
      }
      const foyer = (u.searchParams.get('foyer_id') || '').replace(/^eq\./, '');
      const since = (u.searchParams.get('modifie_le') || 'gt.1970').replace(/^gt\./, '');
      const limit = Number(u.searchParams.get('limit') || 1000), offset = Number(u.searchParams.get('offset') || 0);
      if(foyer !== mine) return json(route, 200, []);   // règles d'accès : rien d'un autre foyer
      const idf = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      const rows = [...elements.values()].filter(r => r.foyer_id === foyer && r.modifie_le > since && (!idf || r.id === idf)).sort((a,b)=> a.modifie_le < b.modifie_le ? -1 : 1);
      return json(route, 200, rows.slice(offset, offset + limit).map(r => ({ id:r.id, contenu:r.contenu, supprime:r.supprime, modifie_le:r.modifie_le, modifie_par:r.modifie_par })));
    }
    return json(route, 404, { message:'not found ' + u.pathname });
  }
  return { handler, elements, membres, state };
}

async function phone(fake, data, extra = {}){
  const app = await openApp(Object.assign({ now:'2026-12-05T10:00:00+01:00', data, secure:true, storage:{ 'solde-ui-prefs':'{}' } }, extra));
  await app.page.route(URL_ + '/**', fake.handler);
  app.page.on('dialog', d => d.accept());
  return app;
}
// Remplit le formulaire de Mes données > Réglages > Synchronisation.
async function activate(page, role, { email, pass, phrase, code, create = true }){
  await page.evaluate(() => { state.backupModalOpen = true; state.backupTab = 'settings'; rerender(); });
  await page.click(`[data-sync-form="${role}"]`);
  await page.fill('#syncUrl', URL_);
  await page.fill('#syncKey', 'sb_publishable_test');
  await page.fill('#syncEmail', email);
  await page.fill('#syncPass', pass);
  if(code) await page.fill('#syncCode', code);
  await page.fill('#syncPhrase', phrase);
  await page.click(`[data-sync-start="${create ? 'create' : 'login'}"]`);
  await page.waitForFunction(() => !state.syncBusyUi, null, { timeout: 15000 });
}
const nicoData = () => baseData({
  budgets: { alimentation:600, loisirs:150 },
  lastRolloverCheck:'2026-11', rolloverEnabled:false,
  recurring: [{ id:'r1', type:'expense', amount:40, category:'abonnements', note:'Free', frequency:'monthly', accountId:'main', nextDate: D('2026-12-20') }],
  transactions: [
    tx({ id:'t1', type:'income', amount:2300, category:'salaire', note:'Salaire Julie', date:D('2026-12-01') }),
    tx({ id:'t2', amount:78, category:'autres_d', note:'Noël Hyènes', date:D('2026-12-04') }),
  ],
});

test.describe('Synchronisation', () => {
  test('SY1 Nicolas active, Julie rejoint : elle reçoit tout, en version allégée, et le service ne voit que du chiffré', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'nicolas@test.fr', pass:'motdepasse1', phrase:'les ours du sentier' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      assert.ok(code, await nico.page.evaluate(() => state.syncError));
      assert.match(await nico.page.textContent('.data-sheet'), /Synchronisé/);
      // Rien de lisible chez le service
      const stored = JSON.stringify([...fake.elements.values()]);
      assert.ok(stored.length > 200);
      assert.doesNotMatch(stored, /Hyènes|Salaire|alimentation/);
      assert.deepEqual([...fake.elements.keys()].map(k => k.split('|')[1]).sort(), ['doc:main', 'tx:t1', 'tx:t2']);

      await activate(julie.page, 'secondaire', { email:'julie@test.fr', pass:'motdepasse2', phrase:'les ours du sentier', code });
      const j = await julie.page.evaluate(() => ({ err: state.syncError, n: state.data.transactions.length, budgets: state.data.budgets, simple: isSimple(), sec: syncIsSecondary(), tabs: document.querySelectorAll('.tabbar button[data-tab]').length }));
      assert.equal(j.err, null);
      assert.equal(j.n, 2);
      assert.deepEqual(j.budgets, { alimentation:600, loisirs:150 });
      assert.equal(j.simple, true);
      assert.equal(j.sec, true);
      assert.equal(j.tabs, 0);                       // pas de barre d'onglets chez Julie
      assert.deepEqual(nico.errors, []); assert.deepEqual(julie.errors, []);
    } finally { await nico.close(); await julie.close(); }
  });

  test('SY2 Julie saisit une dépense d’enveloppe : elle arrive chez Nicolas ; Nicolas supprime une opération : elle disparaît chez Julie', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      await julie.page.evaluate(() => { state.backupModalOpen = false; rerender(); });
      // Julie : toucher Alimentation, taper 23, Ajouter
      await julie.page.$eval('[data-env-pad="alimentation"]', b => b.click());
      for(const k of ['2','3']) await julie.page.click(`[data-pad-key="${k}"]`);
      await julie.page.fill('#envPadNote', 'Carrefour');
      await julie.page.click('[data-envpad-add]');
      await julie.page.evaluate(() => syncNow());
      await nico.page.evaluate(() => syncNow());
      const got = await nico.page.evaluate(() => state.data.transactions.find(t => t.amount === 23 && t.category === 'alimentation'));
      assert.ok(got, 'la dépense de Julie est arrivée chez Nicolas');
      assert.doesNotMatch(JSON.stringify([...fake.elements.values()]), /Carrefour/);
      // Nicolas supprime t2
      await nico.page.evaluate(() => mutateData(d => { d.transactions = d.transactions.filter(t => t.id !== 't2'); }));
      await nico.page.evaluate(() => syncNow());
      await julie.page.evaluate(() => syncNow());
      assert.equal(await julie.page.evaluate(() => state.data.transactions.some(t => t.id === 't2')), false);
      assert.equal(await julie.page.evaluate(() => state.data.transactions.length), 2);   // t1 + la dépense de Julie
      assert.deepEqual(nico.errors, []); assert.deepEqual(julie.errors, []);
    } finally { await nico.close(); await julie.close(); }
  });

  test('SY3 Réglages : seul le principal les écrit ; une nouvelle limite d’enveloppe arrive chez Julie', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      await nico.page.evaluate(() => { mutateData(d => { d.budgets.alimentation = 700; }); return syncNow(); });
      // Julie change une limite chez elle : ce n'est jamais envoyé
      await julie.page.evaluate(() => { mutateData(d => { d.budgets.loisirs = 999; }); return syncNow(); });
      await julie.page.evaluate(() => syncNow());
      const b = await julie.page.evaluate(() => state.data.budgets);
      assert.equal(b.alimentation, 700);
      await nico.page.evaluate(() => syncNow());
      assert.equal(await nico.page.evaluate(() => state.data.budgets.loisirs), 150);
    } finally { await nico.close(); await julie.close(); }
  });

  test('SY4 Mauvaise phrase secrète : refus clair, rien n’est activé', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'la bonne phrase' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'une autre phrase', code });
      const r = await julie.page.evaluate(() => ({ err: state.syncError, on: syncOn(), simple: isSimple() }));
      assert.match(r.err || '', /Phrase secrète différente/);
      assert.equal(r.on, false);
      assert.equal(r.simple, false);
    } finally { await nico.close(); await julie.close(); }
  });

  test('SY5 Hors réseau : Julie saisit quand même, l’envoi part au retour du réseau', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      fake.state.offline = true;
      await julie.page.evaluate(() => { mutateData(d => { d.transactions.unshift({ id:'off1', type:'expense', amount:12.5, category:'alimentation', note:'Boulangerie', accountId:'main', date:new Date().toISOString() }); }); return syncNow(); });
      assert.ok(await julie.page.evaluate(() => syncCfg().lastError));
      fake.state.offline = false;
      await julie.page.evaluate(() => syncNow());
      assert.equal(await julie.page.evaluate(() => syncCfg().lastError), null);
      await nico.page.evaluate(() => syncNow());
      assert.ok(await nico.page.evaluate(() => state.data.transactions.some(t => t.id === 'off1' && t.amount === 12.5)));
    } finally { await nico.close(); await julie.close(); }
  });

  test('SY6 Téléphone de Julie : pas de récurrences ni de virements automatiques passés en double', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      // Le 20, l'échéance « Free » passe : seul le téléphone principal l'enregistre.
      const before = await julie.page.evaluate(() => state.data.transactions.length);
      await julie.page.evaluate(() => { state.data.recurring[0].nextDate = new Date(2026, 11, 1).toISOString(); processRecurring(); });
      assert.equal(await julie.page.evaluate(() => state.data.transactions.length), before);
      await nico.page.evaluate(() => { mutateData(d => { d.recurring[0].nextDate = new Date(2026, 11, 1).toISOString(); }); processRecurring(); return syncNow(); });
      await julie.page.evaluate(() => syncNow());
      const n = await julie.page.evaluate(() => state.data.transactions.filter(t => t.recurringId === 'r1').length);
      assert.equal(n, 1);
    } finally { await nico.close(); await julie.close(); }
  });
  test('SY7 Montant corrigé chez Nicolas : corrigé chez Julie ; l’appli de Julie rouverte reste connectée et allégée', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      await nico.page.evaluate(() => { mutateData(d => { d.transactions.find(t => t.id === 't2').amount = 80; }); return syncNow(); });
      await julie.page.reload();
      await julie.page.waitForFunction(() => document.getElementById('app') && document.getElementById('app').innerHTML.length > 0);
      await julie.page.evaluate(() => syncNow());
      const r = await julie.page.evaluate(() => ({ amt: state.data.transactions.find(t => t.id === 't2').amount, on: syncOn(), simple: isSimple(), envs: document.querySelectorAll('[data-env-pad]').length }));
      assert.deepEqual(r, { amt: 80, on: true, simple: true, envs: 2 });
      assert.deepEqual(julie.errors, []);
    } finally { await nico.close(); await julie.close(); }
  });
  test('SY8 Service injoignable à l’activation : message clair avec l’étape, formulaire gardé rempli', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    try{
      fake.state.offline = true;
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const r = await nico.page.evaluate(() => ({ err: state.syncError, on: syncOn(), pass: document.getElementById('syncPass').value, phrase: document.getElementById('syncPhrase').value }));
      assert.match(r.err, /^Création du compte : connexion impossible à fake\.supabase\.co/);
      assert.equal(r.on, false);
      assert.equal(r.pass, 'motdepasse1');
      assert.equal(r.phrase, 'phrase commune 42');
      fake.state.offline = false;
      await nico.page.click('[data-sync-start="create"]');
      await nico.page.waitForFunction(() => !state.syncBusyUi);
      assert.equal(await nico.page.evaluate(() => syncOn()), true);
    } finally { await nico.close(); }
  });
  test('SY9 Restaurer une ancienne sauvegarde chez Nicolas : rien n’est effacé chez Julie, les réglages restaurés sont gardés', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      const oldBackup = await nico.page.evaluate(() => JSON.stringify(state.data));   // sauvegarde « ancienne »
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      await julie.page.evaluate(() => { mutateData(d => { d.transactions.unshift({ id:'jul1', type:'expense', amount:31, category:'alimentation', note:'Marché', accountId:'main', date:new Date().toISOString() }); }); return syncNow(); });
      await nico.page.evaluate(() => syncNow());
      assert.ok(await nico.page.evaluate(() => state.data.transactions.some(t => t.id === 'jul1')));
      // Nicolas restaure l'ancienne sauvegarde, où l'enveloppe Alimentation valait 450
      await nico.page.evaluate((raw) => { const d = JSON.parse(raw); d.budgets.alimentation = 450; replaceDataWithUndo(normalizeData(d), 'Sauvegarde restaurée', { restore:true }); }, oldBackup);
      await nico.page.waitForTimeout(300);
      await nico.page.evaluate(() => syncNow({ full:true, keepDoc:true }));
      await julie.page.evaluate(() => syncNow());
      const n = await nico.page.evaluate(() => ({ jul: state.data.transactions.some(t => t.id === 'jul1'), alim: state.data.budgets.alimentation }));
      const j = await julie.page.evaluate(() => ({ jul: state.data.transactions.some(t => t.id === 'jul1'), alim: state.data.budgets.alimentation, n: state.data.transactions.length }));
      assert.deepEqual(n, { jul: true, alim: 450 });          // la dépense de Julie revient chez Nicolas
      assert.deepEqual(j, { jul: true, alim: 450, n: 3 });     // rien d'effacé chez Julie ; réglages restaurés reçus
      const tomb = [...fake.elements.values()].filter(r => r.supprime).length;
      assert.equal(tomb, 0);
    } finally { await nico.close(); await julie.close(); }
  });

  test('SY10 Chacun ses saisies : Julie ne peut ni modifier ni supprimer celles de Nicolas ; elle gère les siennes ; Nicolas peut tout corriger', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      await julie.page.evaluate(() => { state.backupModalOpen = false; mutateData(d => { d.transactions.unshift({ id:'jul2', type:'expense', amount:9, category:'alimentation', note:'Pain', accountId:'main', date:new Date().toISOString() }); }); return syncNow(); });
      const r = await julie.page.evaluate(() => {
        const mine = state.data.transactions.find(t => t.id === 'jul2'), nicos = state.data.transactions.find(t => t.id === 't2');
        return { mineBy: !!mine.by, canMine: canEditTx(mine), canNico: canEditTx(nicos) };
      });
      assert.deepEqual(r, { mineBy: true, canMine: true, canNico: false });
      // Essai de suppression d'une opération de Nicolas : refusé, message clair, rien ne bouge
      await julie.page.evaluate(() => openEditTx('t2'));
      assert.match(await julie.page.textContent('.toast'), /Saisie de Nicolas/);
      assert.equal(await julie.page.evaluate(() => state.modal), null);
      // Nicolas corrige la dépense de Julie (ex. au rapprochement du relevé)
      await nico.page.evaluate(() => syncNow());
      await nico.page.evaluate(() => { const t = state.data.transactions.find(t => t.id === 'jul2'); return canEditTx(t); }).then(v => assert.equal(v, true));
      await nico.page.evaluate(() => { mutateData(d => { d.transactions.find(t => t.id === 'jul2').amount = 9.5; }); return syncNow(); });
      await julie.page.evaluate(() => syncNow());
      const after = await julie.page.evaluate(() => { const t = state.data.transactions.find(t => t.id === 'jul2'); return { amt: t.amount, can: canEditTx(t) }; });
      assert.deepEqual(after, { amt: 9.5, can: true });       // toujours à elle
    } finally { await nico.close(); await julie.close(); }
  });
  test('SY13 Saisies de Julie parties sans auteur (ancienne version) : rattrapées une fois, Nicolas voit J', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      // Ancienne version : l'opération part sans auteur, et le rattrapage n'a jamais tourné
      await julie.page.evaluate(() => {
        state.backupModalOpen = false;
        mutateData(d => { d.transactions.unshift({ id:'old1', type:'expense', amount:12, category:'alimentation', note:'Boulangerie', accountId:'main', date:new Date().toISOString() }); });
        const sh = syncShadow(); sh['tx:old1'] = 'x'; localStorage.setItem('solde-sync-shadow', JSON.stringify(sh));
        syncSaveCfg(Object.assign(syncCfg(), { byFixed: false }));
        return syncPush();
      });
      await nico.page.evaluate(() => syncNow());
      assert.equal(await nico.page.evaluate(() => state.data.transactions.find(t => t.id === 'old1').by), undefined);
      await julie.page.evaluate(() => syncNow());
      assert.equal(await julie.page.evaluate(() => state.data.transactions.find(t => t.id === 'old1').by), 'j@test.fr');
      await nico.page.evaluate(() => syncNow());
      const r = await nico.page.evaluate(() => { const t = state.data.transactions.find(t => t.id === 'old1'); return [t.by, authorBadge(t)]; });
      assert.equal(r[0], 'j@test.fr');
      assert.match(r[1], /Saisi par J/);
      // Les saisies de Nicolas ne sont jamais attribuées à Julie
      assert.notEqual(await julie.page.evaluate(() => state.data.transactions.find(t => t.id === 't2').by), 'j@test.fr');
      assert.equal(await julie.page.evaluate(() => syncCfg().byFixed), true);
    } finally { await nico.close(); await julie.close(); }
  });
  test('SY14 Restaurer une sauvegarde corrigée (catégorie changée) : la correction gagne partout, la saisie récente de Julie reste', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      // Sauvegarde corrigée : t2 change de catégorie
      const fixed = await nico.page.evaluate(() => { const d = JSON.parse(JSON.stringify(state.data)); d.transactions.find(t => t.id === 't2').category = 'loisirs'; return JSON.stringify(d); });
      const before = await nico.page.evaluate(() => state.data.transactions.find(t => t.id === 't2').category);
      assert.notEqual(before, 'loisirs');
      // Entre-temps, Julie saisit une dépense
      await julie.page.evaluate(() => { state.backupModalOpen = false; mutateData(d => { d.transactions.unshift({ id:'jul9', type:'expense', amount:7, category:'alimentation', note:'Café', accountId:'main', date:new Date().toISOString() }); }); return syncNow(); });
      await nico.page.evaluate((raw) => { replaceDataWithUndo(normalizeData(JSON.parse(raw)), 'Sauvegarde restaurée', { restore:true }); }, fixed);
      await nico.page.waitForTimeout(300);
      await nico.page.evaluate(() => syncNow());
      const n = await nico.page.evaluate(() => ({ cat: state.data.transactions.find(t => t.id === 't2').category, jul: state.data.transactions.some(t => t.id === 'jul9'), flag: !!syncCfg().restoreWins }));
      assert.deepEqual(n, { cat:'loisirs', jul:true, flag:false });
      await julie.page.evaluate(() => syncNow());
      const j = await julie.page.evaluate(() => ({ cat: state.data.transactions.find(t => t.id === 't2').category, jul: state.data.transactions.some(t => t.id === 'jul9') }));
      assert.deepEqual(j, { cat:'loisirs', jul:true });
      assert.deepEqual(nico.errors, []); assert.deepEqual(julie.errors, []);
    } finally { await nico.close(); await julie.close(); }
  });
  test('SY11 Session expirée : l’appli le dit et propose « Me reconnecter » sans tout refaire', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      fake.state.expired = true;
      await nico.page.evaluate(() => { mutateData(d => { d.transactions.unshift({ id:'pend', type:'expense', amount:5, category:'alimentation', note:'', accountId:'main', date:new Date().toISOString() }); }); return syncNow(); });
      await nico.page.evaluate(() => rerender());
      assert.match(await nico.page.textContent('.data-sheet'), /Session expirée/);
      await nico.page.fill('#syncRelogPass', 'motdepasse1');
      await nico.page.click('[data-sync-relogin]');
      await nico.page.waitForFunction(() => !syncCfg().needLogin);
      const r = await nico.page.evaluate(() => ({ err: syncCfg().lastError, foyer: !!syncCfg().foyer }));
      assert.deepEqual(r, { err: null, foyer: true });
      // la saisie en attente est partie (au besoin au tour de synchro suivant : une synchro peut déjà tourner)
      for(let i = 0; i < 40 && ![...fake.elements.keys()].some(k => k.endsWith('|tx:pend')); i++){ await nico.page.evaluate(() => syncNow()); await nico.page.waitForTimeout(100); }
      assert.ok([...fake.elements.keys()].some(k => k.endsWith('|tx:pend')));
      assert.deepEqual(nico.errors, []);
    } finally { await nico.close(); }
  });
  test('SY12 Téléphone de Nicolas réinstallé (vide) : en se reconnectant, il récupère tout, saisies de Julie comprises', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    const nico2 = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      await julie.page.evaluate(() => { mutateData(d => { d.transactions.unshift({ id:'jul3', type:'expense', amount:14, category:'alimentation', note:'', accountId:'main', date:new Date().toISOString() }); }); return syncNow(); });
      await activate(nico2.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      const r = await nico2.page.evaluate(() => ({ err: state.syncError, n: state.data.transactions.length, jul: state.data.transactions.some(t => t.id === 'jul3'), alim: state.data.budgets.alimentation, simple: isSimple() }));
      assert.deepEqual(r, { err: null, n: 3, jul: true, alim: 600, simple: false });
      assert.equal([...fake.elements.values()].filter(x => x.supprime).length, 0);
      assert.deepEqual(nico2.errors, []);
    } finally { await nico.close(); await julie.close(); await nico2.close(); }
  });
});

test('SY15 Sauvegarde automatique (synchro active, téléphone principal) : plus de rappel sauf un fichier par mois à partir du 5, écran « Revenir en arrière »', async () => {
  const data = baseData({ lastExportDate: '2026-11-20T10:00:00.000Z', changesSinceExport: 40,
    transactions: Array.from({ length: 6 }, (_, i) => tx({ amount: 10 + i, category: 'alimentation', date: D('2026-11-1' + i) })) });
  const app = await openApp({ now: '2026-12-03T10:00:00+01:00', data });
  try {
    const { page, errors } = app;
    await page.route('https://fake.supabase.co/**', r => r.abort());
    // Sans synchro : rappel classique (40 changements)
    assert.ok(await page.evaluate(() => exportReminderMsg()));
    await page.evaluate(() => { localStorage.setItem('solde-sync-config', JSON.stringify({ url: 'https://fake.supabase.co', foyer: 'f', session: { access_token: 'x' }, key: 'k', role: 'principal', lastOk: new Date().toISOString(), lastError: null })); });
    assert.equal(await page.evaluate(() => autoSafe()), true);
    assert.equal(await page.evaluate(() => exportReminderMsg()), null);               // le 3 : rien
    await page.evaluate(() => { state.backupModalOpen = true; state.backupTab = 'save'; rerender(); });
    const txt = await page.textContent('.data-sheet');
    assert.match(txt, /Sauvegarde automatique/);
    assert.match(txt, /Revenir en arrière/);
    assert.match(txt, /Exporter un fichier/);
    assert.doesNotMatch(txt, /Sauvegarder maintenant/);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
  // Le 5 et plus, sans fichier ce mois-ci : « Fichier du mois » ; le téléphone de Julie n'est pas concerné
  const app2 = await openApp({ now: '2026-12-06T10:00:00+01:00', data });
  try {
    const { page } = app2;
    await page.route('https://fake.supabase.co/**', r => r.abort());
    await page.evaluate(() => { localStorage.setItem('solde-sync-config', JSON.stringify({ url: 'https://fake.supabase.co', foyer: 'f', session: { access_token: 'x' }, key: 'k', role: 'principal', lastOk: new Date().toISOString() })); });
    assert.equal(await page.evaluate(() => exportReminderMsg()), 'Fichier du mois');
    await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('solde-sync-config')); c.role = 'secondaire'; localStorage.setItem('solde-sync-config', JSON.stringify(c)); });
    assert.equal(await page.evaluate(() => autoSafe()), false);
  } finally { await app2.close(); }
});

test.describe('Synchronisation des repas', () => {
  test('SY-R1 Repas : Julie choisit un plat, il arrive chez Nicolas ; une limite changée par Nicolas n’efface pas le menu ; son réglage arrive chez Julie', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, nicoData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      await julie.page.evaluate(() => { state.backupModalOpen = false; rerender(); });
      await julie.page.click('[data-repas-open]');
      await julie.page.evaluate(() => repasAction({ rp:'pick', ymd:'2026-12-05', slot:'soir' }));
      await julie.page.click('[data-rp="set"][data-plat="b11"]');
      await julie.page.evaluate(() => syncNow());
      await nico.page.evaluate(() => syncNow());
      const plan = await nico.page.evaluate(() => state.data.repas && state.data.repas.plan);
      assert.equal(plan['2026-12-05'].soir.plat, 'b11');
      assert.doesNotMatch(JSON.stringify([...fake.elements.values()]), /b11|cabillaud/i);
      // Nicolas change une limite (doc:main) puis le nombre de personnes le soir (repas:main)
      await nico.page.evaluate(() => { mutateData(d => { d.budgets.alimentation = 650; }); return syncNow(); });
      await julie.page.evaluate(() => syncNow());
      assert.equal(await julie.page.evaluate(() => state.data.repas.plan['2026-12-05'].soir.plat), 'b11');
      await nico.page.evaluate(() => { repasMut(r => { r.reglages.soir = 3; }); return syncNow(); });
      await julie.page.evaluate(() => syncNow());
      const j = await julie.page.evaluate(() => ({ soir: state.data.repas.reglages.soir, plat: state.data.repas.plan['2026-12-05'].soir.plat, lim: state.data.budgets.alimentation }));
      assert.deepEqual(j, { soir:3, plat:'b11', lim:650 });
      assert.deepEqual(nico.errors, []); assert.deepEqual(julie.errors, []);
    } finally { await nico.close(); await julie.close(); }
  });

  // 19/12/2026 : un Mac tout neuf (donnees d'exemple) s'est connecte au foyer et a envoye ses exemples.
  const demoData = () => baseData({
    accounts: [{ id:'main', name:'Compte principal', color:'#D4A94F' }],
    goals: [{ id:'gj', name:'Voyage au Japon', target:2500, current:640, color:'#8E7CC3', accountId:'main' }],
    budgets: { alimentation:350, logement:800 },
    transactions: [
      tx({ id:'s1', type:'income', amount:2400, category:'salaire', note:'Salaire', date:D('2026-12-01') }),
      tx({ id:'s2', amount:62, category:'alimentation', note:'Courses Monoprix', date:D('2026-12-04') }),
      tx({ id:'s3', amount:45, category:'transport', note:'Pass Navigo', date:D('2026-12-03') }),
    ],
  });
  const realData = () => { const d = nicoData(); d.accounts = [{ id:'main', name:'LCL Compte joint', color:'#D4A94F' }]; d.goals = [{ id:'gp', name:'Voyage au Pérou', target:10000, current:2069, color:'#5BB5C9' }]; return d; };

  test('SY16 Nouvel appareil (données d’exemple) qui se connecte : il reçoit tout du foyer et n’envoie aucun exemple', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const mac = await phone(fake, demoData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      await activate(mac.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      const m = await mac.page.evaluate(() => ({ err: state.syncError, notes: state.data.transactions.map(t=>t.note).sort(), acc: state.data.accounts[0].name, goals: state.data.goals.map(g=>g.name) }));
      assert.equal(m.err, null);
      assert.deepEqual(m.notes, ['Noël Hyènes', 'Salaire Julie']);
      assert.equal(m.acc, 'LCL Compte joint');
      assert.deepEqual(m.goals, ['Voyage au Pérou']);
      assert.deepEqual([...fake.elements.keys()].map(k => k.split('|')[1]).sort(), ['doc:main', 'tx:t1', 'tx:t2']);
      await nico.page.evaluate(() => syncNow());
      assert.deepEqual(await nico.page.evaluate(() => [state.data.transactions.length, state.data.accounts[0].name]), [2, 'LCL Compte joint']);
      assert.deepEqual(nico.errors, []); assert.deepEqual(mac.errors, []);
    } finally { await nico.close(); await mac.close(); }
  });

  test('SY17 Exemples déjà envoyés (ancienne version) : le téléphone principal les retire et remet ses réglages ; Julie et le Mac se recalent', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const julie = await phone(fake, baseData({ budgets:{} }));
    const mac = await phone(fake, demoData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      // Ancienne version sur le Mac : elle ne reconnaissait pas les exemples.
      await mac.page.evaluate(() => { window.__isSeedTx = isSeedTx; window.__isDemoDoc = isDemoDoc; isSeedTx = () => false; isDemoDoc = () => false; });
      await activate(mac.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      const keys = () => [...fake.elements.values()].filter(r => !r.supprime).map(r => r.id).sort();
      assert.deepEqual(keys(), ['doc:main', 'tx:s1', 'tx:s2', 'tx:s3', 'tx:t1', 'tx:t2']);   // le bug
      // L'iPhone (encore en ancienne version) a déjà reçu les exemples avant la correction.
      await nico.page.evaluate(() => { window.__a = isSeedTx; window.__b = isDemoDoc; isSeedTx = () => false; localStorage.setItem('solde-docfix-20261219', '1'); });
      await nico.page.evaluate(() => syncNow());
      assert.equal(await nico.page.evaluate(() => state.data.transactions.length), 5);
      // Correction : chaque appareil passe sur la nouvelle version.
      await mac.page.evaluate(() => { isSeedTx = window.__isSeedTx; isDemoDoc = window.__isDemoDoc; });
      await nico.page.evaluate(() => { isSeedTx = window.__a; isDemoDoc = window.__b; localStorage.removeItem('solde-docfix-20261219'); });
      await nico.page.evaluate(() => syncNow());
      assert.deepEqual(keys(), ['doc:main', 'tx:t1', 'tx:t2']);
      const n = await nico.page.evaluate(() => [state.data.transactions.map(t=>t.note).sort(), state.data.accounts[0].name]);
      assert.deepEqual(n, [['Noël Hyènes', 'Salaire Julie'], 'LCL Compte joint']);
      await julie.page.evaluate(() => syncNow());
      const j = await julie.page.evaluate(() => [state.data.transactions.map(t=>t.note).sort(), state.data.accounts[0].name, state.data.goals.map(g=>g.name)]);
      assert.deepEqual(j, [['Noël Hyènes', 'Salaire Julie'], 'LCL Compte joint', ['Voyage au Pérou']]);
      await mac.page.evaluate(() => syncNow());
      const m = await mac.page.evaluate(() => [state.data.transactions.map(t=>t.note).sort(), state.data.accounts[0].name]);
      assert.deepEqual(m, [['Noël Hyènes', 'Salaire Julie'], 'LCL Compte joint']);
      assert.deepEqual(keys(), ['doc:main', 'tx:t1', 'tx:t2']);
      assert.deepEqual(nico.errors, []); assert.deepEqual(julie.errors, []); assert.deepEqual(mac.errors, []);
    } finally { await nico.close(); await julie.close(); await mac.close(); }
  });

  test('SY18 Deux appareils principaux (iPhone + Mac) : réglages et « fichier du mois » passent de l’un à l’autre ; un réglage pas encore envoyé n’est pas écrasé', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const mac = await phone(fake, demoData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      await activate(mac.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      // L'iPhone change une enveloppe et exporte le fichier du mois
      await nico.page.evaluate(() => { mutateData(d => { d.budgets.alimentation = 777; d.lastExportDate = '2026-12-05T08:00:00.000Z'; }); });
      await nico.page.evaluate(() => syncNow());
      await mac.page.evaluate(() => syncNow());
      assert.deepEqual(await mac.page.evaluate(() => [state.data.budgets.alimentation, state.data.lastExportDate]), [777, '2026-12-05T08:00:00.000Z']);
      // Le Mac change un objectif : il arrive sur l'iPhone
      await mac.page.evaluate(() => { mutateData(d => { d.goals[0].current = 2100; }); });
      await mac.page.evaluate(() => syncNow());
      await nico.page.evaluate(() => syncNow());
      assert.equal(await nico.page.evaluate(() => state.data.goals[0].current), 2100);
      // Changement local pas encore envoyé : pas écrasé par le service
      await nico.page.evaluate(() => { mutateData(d => { d.budgets.loisirs = 99; }); });
      await mac.page.evaluate(() => { mutateData(d => { d.budgets.alimentation = 700; }); });
      await mac.page.evaluate(() => syncNow());
      await nico.page.evaluate(() => syncNow());
      assert.equal(await nico.page.evaluate(() => state.data.budgets.loisirs), 99);
      assert.deepEqual(nico.errors, []); assert.deepEqual(mac.errors, []);
    } finally { await nico.close(); await mac.close(); }
  });

  test('SY19 Fichier du mois exporté sur l’iPhone : le rappel disparaît sur le Mac, même si le Mac renvoie ses réglages en même temps', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const mac = await phone(fake, demoData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      await activate(mac.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      await nico.page.evaluate(() => { mutateData(d => { d.lastExportDate = '2026-12-05T08:00:00.000Z'; }); });
      await mac.page.evaluate(() => { mutateData(d => { d.budgets.loisirs = 155; }); });   // le Mac a un réglage pas encore envoyé
      await nico.page.evaluate(() => syncNow());
      await mac.page.evaluate(() => syncNow());
      await nico.page.evaluate(() => syncNow());
      assert.equal(await mac.page.evaluate(() => state.data.lastExportDate), '2026-12-05T08:00:00.000Z');
      assert.equal(await nico.page.evaluate(() => state.data.lastExportDate), '2026-12-05T08:00:00.000Z');
      assert.deepEqual(nico.errors, []); assert.deepEqual(mac.errors, []);
    } finally { await nico.close(); await mac.close(); }
  });

  test('SY20 Appareils reliés avec l’ancienne version (sans empreinte) : le Mac reçoit réglages et fichier du mois sans écraser l’iPhone', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const mac = await phone(fake, demoData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      await activate(mac.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      // État laissé par l'ancienne version : pas d'empreinte, empreinte du document calculée sans la date d'export.
      const oldShadow = () => { const sh = syncShadow(); delete sh['doc:core']; const o = Object.assign({}, syncDocOf(state.data)); delete o.lastExportDate; sh['doc:main'] = syncHash(o); syncSaveShadow(sh); };
      await nico.page.evaluate(oldShadow); await mac.page.evaluate(oldShadow);
      await nico.page.evaluate(() => { mutateData(d => { d.lastExportDate = '2026-12-19T09:00:00.000Z'; d.budgets.loisirs = 175; }); });
      await nico.page.evaluate(() => syncNow());
      await mac.page.evaluate(() => syncNow());
      await nico.page.evaluate(() => syncNow());
      const r = p => p.evaluate(() => [state.data.lastExportDate, state.data.budgets.loisirs]);
      assert.deepEqual(await r(mac.page), ['2026-12-19T09:00:00.000Z', 175]);
      assert.deepEqual(await r(nico.page), ['2026-12-19T09:00:00.000Z', 175]);
      assert.deepEqual(nico.errors, []); assert.deepEqual(mac.errors, []);
    } finally { await nico.close(); await mac.close(); }
  });

  test('SY21 Fichier du mois : la date la plus récente gagne dans les deux sens (31 décembre, 1er janvier à 0h30 heure de Paris), jamais une plus ancienne', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const mac = await phone(fake, demoData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      await activate(mac.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      const poser = (p, iso) => p.evaluate(iso => { mutateData(d => { d.lastExportDate = iso; }); }, iso);
      const lire = p => p.evaluate(() => state.data.lastExportDate);
      // iPhone : 1er janvier 0h30 (Paris) ; Mac : 31 décembre au matin, envoyé en dernier
      await poser(nico.page, '2026-12-31T23:30:00.000Z');
      await poser(mac.page, '2026-12-31T08:00:00.000Z');
      for(const a of [nico, mac, nico]) await a.page.evaluate(() => syncNow());
      assert.deepEqual([await lire(nico.page), await lire(mac.page)], ['2026-12-31T23:30:00.000Z', '2026-12-31T23:30:00.000Z']);
      // Sens inverse : fichier fait ensuite sur le Mac
      await poser(mac.page, '2027-02-01T09:00:00.000Z');
      for(const a of [mac, nico, mac]) await a.page.evaluate(() => syncNow());
      assert.deepEqual([await lire(nico.page), await lire(mac.page)], ['2027-02-01T09:00:00.000Z', '2027-02-01T09:00:00.000Z']);
      assert.deepEqual(nico.errors, []); assert.deepEqual(mac.errors, []);
    } finally { await nico.close(); await mac.close(); }
  });

  test('SY22 Téléphone de Julie : pas de bouton synchro dans l’en-tête ; point rouge sur l’ours et « en échec » seulement après un échec ; le réglage s’ouvre depuis l’ours', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const julie = await phone(fake, baseData());
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      const { page } = julie;
      const fermer = () => page.evaluate(() => { state.backupModalOpen = false; state.securityModalOpen = false; state.monthlyRecapOpen = false; rerender(); });
      const point = () => page.$$eval('.mark-bear span[style*="var(--coral)"]', e => e.length);
      await page.evaluate(() => syncNow()); await fermer();
      assert.equal(await page.$$eval('.header [data-open-backup]', e => e.length), 0);
      assert.equal(await point(), 0);
      fake.state.offline = true;
      await page.evaluate(() => syncNow()); await fermer();
      assert.equal(await point(), 1);
      await page.click('.mark-bear');
      assert.match(await page.textContent('[data-open-backup="settings"]'), /Synchronisation\s*en échec/);
      fake.state.offline = false;
      await page.evaluate(() => syncNow()); await fermer();
      assert.equal(await point(), 0);
      await page.click('.mark-bear');
      assert.match(await page.textContent('[data-open-backup="settings"]'), /Synchronisation\s*automatique/);
      await page.click('[data-open-backup="settings"]');
      assert.deepEqual(await page.evaluate(() => [state.securityModalOpen, state.backupModalOpen, state.backupTab]), [false, true, 'settings']);
      assert.deepEqual(julie.errors, []);
    } finally { await nico.close(); await julie.close(); }
  });

  test('SY23 Vraie dépense identique à un exemple (« Courses », 54 €) : gardée sur les deux téléphones et sur un Mac neuf, dont les exemples ne partent pas', async () => {
    const fake = fakeSupabase();
    const nico = await phone(fake, realData());
    const julie = await phone(fake, baseData());
    const d = demoData();
    d.transactions = [ tx({ id:'s9', amount:54, category:'alimentation', note:'Courses', date:D('2027-01-14') }) ];
    const mac = await phone(fake, d);
    try{
      await activate(nico.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42' });
      const code = await nico.page.evaluate(() => syncCfg().foyer);
      await activate(julie.page, 'secondaire', { email:'j@test.fr', pass:'motdepasse2', phrase:'phrase commune 42', code });
      const ajouter = (p, t) => p.evaluate(t => mutateData(d => { d.transactions.push(t); }), t);
      await ajouter(julie.page, tx({ id:'vj', amount:54, category:'alimentation', note:'Courses', date:D('2026-12-22') }));
      await ajouter(julie.page, tx({ id:'vp', amount:25, category:'sante', note:'Pharmacie', date:D('2026-12-18') }));   // saisie après coup
      await ajouter(nico.page, tx({ id:'vn', amount:54, category:'alimentation', note:'Courses', date:D('2027-01-14') }));  // même jour que l'exemple
      for(const a of [julie, nico, julie, nico]) await a.page.evaluate(() => syncNow());
      await activate(mac.page, 'principal', { email:'n@test.fr', pass:'motdepasse1', phrase:'phrase commune 42', create:false });
      for(const a of [mac, nico, julie, mac]) await a.page.evaluate(() => syncNow());
      for(const a of [nico, julie, mac]){
        assert.deepEqual(await a.page.evaluate(() => state.data.transactions.map(t => t.id).sort()), ['t1', 't2', 'vj', 'vn', 'vp']);
        assert.deepEqual(a.errors, []);
      }
      assert.deepEqual([...fake.elements.values()].filter(r => !r.supprime && r.id.startsWith('tx:')).map(r => r.id).sort(), ['tx:t1', 'tx:t2', 'tx:vj', 'tx:vn', 'tx:vp']);
    } finally { await nico.close(); await julie.close(); await mac.close(); }
  });
});
