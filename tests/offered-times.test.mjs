import { startOffersRuntime } from "./offered-times/runtime.mjs";
import { browserExtensionJourney } from "./offered-times/browser-extension.mjs";
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { contract } from './contract.mjs';
import { evidencePath } from '../scripts/evidence-path.mjs';

contract('LINK-002','host offers held times and recipient books one at desktop and mobile widths',async t=>{
  const {browser,origin,storageState}=await startOffersRuntime(t);
  for(const width of [1440,390]) {
    const host=await browser.newContext({storageState,viewport:{width,height:900},timezoneId:'Australia/Brisbane'});
    const invitee=await browser.newContext({viewport:{width,height:900},timezoneId:'America/Los_Angeles'});
    try {
      const page=await host.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/app/event-types');
      const form=page.locator('form').filter({has:page.getByRole('button',{name:'Create offered-times link',exact:true})});
      await expect(form.getByRole('checkbox').first()).toBeEnabled({timeout:45000});
      await form.getByLabel('Week starting',{exact:true}).fill(new Date(Date.now()+10*86400000).toISOString().slice(0,10));
      await expect(form.getByRole('checkbox').first()).toBeEnabled({timeout:45000});
      for(const time of [/, 9-/,/, 9:30-/,/, 10-/])await form.getByRole('checkbox',{name:time}).first().check();
      await form.getByLabel('Link expires (your device timezone)',{exact:true}).fill(new Date(Date.now()+4*86400000).toISOString().slice(0,16));
      assert.equal(await form.getByLabel('Hold duration (hours)',{exact:true}).inputValue(),'48');
      await snapshot(page,width,'selected');
      const createResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/app/booking-links'&&r.request().method()==='POST');
      await form.getByRole('button',{name:'Create offered-times link',exact:true}).click();
      const response=await createResponse;assert.equal(response.status(),201,await response.text());const created=await response.json();
      const url=await page.getByLabel('Offer link',{exact:true}).inputValue();
      await snapshot(page,width,'created');
      const offered=await (await host.request.get(origin+'/api/app/booking-links')).json();
      const starts=offered.find(row=>row.id===created.id).offeredStarts;
      assert.equal(starts.length,3);
      // Retry reset transports for these read-only checks; HTTP refusals still fail.
      const normal=await (await host.request.get(origin+`/api/public/book/dial-host/intro/availability?week=${starts[0].slice(0,10)}`,{maxRetries:2})).json();
      for(const start of starts)assert.ok(!normal.slots.some(s=>s.startAt===start));
      const guest=await invitee.newPage();guest.on('pageerror',e=>errors.push(e.message));await guest.goto(url);
      const time=guest.locator('button[data-start-at]').first();
      await expect(time).toBeVisible();await snapshot(guest,width,'offer');await time.click();
      await expect(guest.getByLabel('Name',{exact:true})).toBeVisible();
      await guest.getByLabel('Name',{exact:true}).fill('Taylor Morgan');await guest.getByLabel('Email',{exact:true}).fill(`taylor${width}@example.test`);
      await guest.getByLabel('What would you like to discuss?',{exact:false}).fill('Planning the product workshop with our team.');
      await guest.getByRole('button',{name:'Confirm booking',exact:true}).click();
      await expect(guest.getByRole('heading',{name:/confirmed|booked/i})).toBeVisible();await snapshot(guest,width,'confirmed');
      const after=await (await host.request.get(origin+`/api/public/book/dial-host/intro/availability?week=${starts[0].slice(0,10)}`,{maxRetries:2})).json();
      assert.equal(starts.filter(start=>after.slots.some(s=>s.startAt===start)).length,2);
      await guest.goto(url);await expect(guest.getByRole('heading',{name:'This link has already been used.',exact:true})).toBeVisible();await snapshot(guest,width,'used');
      assert.deepEqual(errors,[]);
    }finally{await host.close();await invitee.close();}
  }
});
async function snapshot(page,width,state) {
  assert.equal(await page.evaluate(()=>globalThis.document.documentElement.scrollWidth>globalThis.innerWidth),false,`${state} overflow at ${width}`);
  const axe=await new AxeBuilder({page}).analyze();assert.deepEqual(axe.violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>v.id),[],state);
  await page.screenshot({path:evidencePath(`offered-times-${width}-${state}.png`),fullPage:true});
}

contract("EMBED-002", "Chromium extension copies three held times and honors grant revocation", async t => {
  await browserExtensionJourney(await startOffersRuntime(t));
});
