import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { fixtureVite } from '../native-process/vite.mjs';
import { spawnOwned } from '../native-process/lifecycle.mjs';
import { completeEmptyWorkspace } from '../booking-axe/first-run-fixture.mjs';

export async function startOffersRuntime(t) {
  const state=await mkdtemp(resolve(tmpdir(),'dial-offers-browser-'));
  const config=resolve('tests/offered-times/worker.wrangler.toml'),origin='http://127.0.0.1:15740';
  const env={...process.env,CI:'1',DIAL_WRANGLER_CONFIG_PATH:config,DIAL_PERSIST_STATE_DIR:state,DIAL_INSPECTOR_PORT:'15741'};
  let server,browser,log='';
  t.after(async()=>{await browser?.close();await server?.stop();await rm(state,{recursive:true,force:true});});
  const migration=spawnOwned('pnpm',['exec','wrangler','d1','migrations','apply','dial-booking-axe-test','--local','--persist-to',state,'--config',config],{env},{label:'offers migration',onOutput:chunk=>{log+=chunk;}});
  try{await migration.waitForClose(120000);}finally{await migration.stop();}
  server=spawnOwned('pnpm',[...fixtureVite,'--host','127.0.0.1','--port','15740','--strictPort'],{env},{label:'offers runtime',onOutput:chunk=>{log+=chunk;}});
  for(let i=0;;i++) {server.assertRunning();try{if((await fetch(origin+'/health')).ok)break;}catch{ /* Native runtime is starting. */ }if(i>480)throw new Error(log.slice(-10000));await new Promise(r=>setTimeout(r,125));}
  browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
  const bootstrap=await browser.newContext();
  assert.equal((await bootstrap.request.post(origin+'/auth/bootstrap',{headers:{Origin:origin},data:{token:'dial-test-only-setup-token-at-least-32',displayName:'Morgan Bell',returnTo:'/setup'},maxRedirects:0})).status(),303);
  await completeEmptyWorkspace(bootstrap,origin);
  assert.equal((await bootstrap.request.post(origin+'/__fixtures/setup')).status(),200);
  const storageState=await bootstrap.storageState();await bootstrap.close();
  return {state, browser, origin, storageState};
}
