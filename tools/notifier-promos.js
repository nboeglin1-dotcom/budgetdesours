// Envoie la notification « promos de la semaine » aux téléphones abonnés (action GitHub notifier-promos).
// Secrets GitHub : VAPID_PRIVATE_KEY et PUSH_SECRET. Rien n'est envoyé si promos.json est vide.
const fs = require('fs');
const webpush = require('web-push');
const URL_ = 'https://qvgqwiojnddwfbwfxann.supabase.co';
const KEY = 'sb_publishable_jB1NTmiW5e9EQme48HtJIw_Lkq1Kq0y';
const html = fs.readFileSync('index.html', 'utf8');
const pub = (html.match(/const PUSH_VAPID_PUBLIC = '([^']+)'/) || [])[1];
const { VAPID_PRIVATE_KEY, PUSH_SECRET } = process.env;
if(!pub || !VAPID_PRIVATE_KEY || !PUSH_SECRET){ console.log('Clés manquantes : rien envoyé.'); process.exit(0); }
webpush.setVapidDetails('mailto:noreply@solde-des-ours.invalid', pub, VAPID_PRIVATE_KEY);

const j = JSON.parse(fs.readFileSync('promos.json', 'utf8'));
const today = new Date().toISOString().slice(0, 10);
const ps = (j.promos || []).filter(p => !p.fin || p.fin >= today);
if(!ps.length){ console.log('Aucune promo : rien envoyé.'); process.exit(0); }
const pct = p => { const m = String(p.offre || '').match(/(\d+)\s*%/); return m ? Number(m[1]) : 0; };
const top = ps.slice().sort((a, b) => pct(b) - pct(a)).slice(0, 3).map(p => `${p.nom || p.cle} ${p.offre || ''} chez ${p.magasin}`.replace(/\s+/g, ' '));
const payload = JSON.stringify({ title: `Nouvelles promos : ${ps.length} pour tes repas`, body: top.join(' · '), tag: 'solde-promos-' + (j.maj || today), url: './?repas=1' });

async function rpc(name, args){
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method:'POST', headers:{ apikey:KEY, Authorization:'Bearer ' + KEY, 'Content-Type':'application/json' }, body: JSON.stringify(args) });
  if(!r.ok) throw new Error(name + ' : ' + r.status + ' ' + await r.text());
  return r.status === 204 ? null : r.json();
}
(async () => {
  const subs = await rpc('abonnements_promos', { secret: PUSH_SECRET });
  console.log(`${subs.length} téléphone(s) abonné(s)`);
  for(const s of subs){
    try{ await webpush.sendNotification(s.abonnement, payload, { TTL: 86400 }); console.log('envoyé'); }
    catch(e){
      console.log('échec', e.statusCode || e.message);
      if(e.statusCode === 404 || e.statusCode === 410) await rpc('oublier_abonnement', { secret: PUSH_SECRET, qui: s.user_id });
    }
  }
})().catch(e => { console.error(e.message); process.exit(1); });
