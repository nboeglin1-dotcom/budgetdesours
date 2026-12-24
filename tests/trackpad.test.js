// Mac : glisser à deux doigts sur le trackpad (évènements wheel) change d'onglet. Données fictives.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp, closeBrowser, baseData } = require('./harness');

test.after(closeBrowser);

test('TP1 Trackpad : un geste = un onglet, inertie ignorée, vertical et fenêtre ouverte sans effet', async () => {
  const { page, errors } = await openApp({ now:'2026-12-24T10:00:00+01:00', data: baseData() });
  const tab = () => page.evaluate(() => state.tab);
  const pause = () => page.waitForTimeout(400);
  const swipe = async (sign) => {   // geste puis inertie décroissante
    for(const d of [10, 30, 50, 60, 45, 30, 20, 12, 8, 5, 3, 1]) await page.mouse.wheel(sign*d, 0);
    await pause();
  };
  await page.mouse.move(600, 400);
  await pause();
  assert.equal(await tab(), 'dashboard');
  await swipe(-1); assert.equal(await tab(), 'dashboard');   // déjà au premier
  await swipe(1);  assert.equal(await tab(), 'transactions');
  await swipe(1);  assert.equal(await tab(), 'budgets');
  await swipe(1);  assert.equal(await tab(), 'goals');
  await swipe(1);  assert.equal(await tab(), 'goals');       // déjà au dernier
  await swipe(-1); assert.equal(await tab(), 'budgets');
  await page.mouse.wheel(20, 300); await pause();
  assert.equal(await tab(), 'budgets');
  await page.evaluate(() => { const d = document.createElement('div'); d.className = 'modal-overlay'; d.style.pointerEvents = 'none'; document.body.appendChild(d); });
  await swipe(-1); assert.equal(await tab(), 'budgets');
  assert.deepEqual(errors, []);
});
