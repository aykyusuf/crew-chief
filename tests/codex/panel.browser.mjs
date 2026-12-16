// Optional browser integration test. Expects Playwright Core and Google Chrome.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {roles} from '../../codex/routing.mjs'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const cwd = fileURLToPath(new URL('../../codex/', import.meta.url))
test('pair, switch roles, share display settings, resize and reject code replay', async t => {
  const home = mkdtempSync(join(tmpdir(),'crew-panel-'))
  t.after(() => rmSync(home,{recursive:true,force:true}))
  const run = (file, args) => {
   const r = spawnSync(process.execPath,[file],{cwd,env:{HOME:home,USERPROFILE:home},encoding:'utf8',input:JSON.stringify(args)+'\n'})
   if (r.status) throw Error(r.stderr)
   return r.stdout
  }
  const hook = (event,extra={})=>run('hook.mjs',{session_id:'example',turn_id:'one',hook_event_name:event,...extra})
  const code = hook('UserPromptSubmit',{prompt:'crew kod'}).match(/[0-9A-F]{10}/)[0]
  const call = (method,params)=>JSON.parse(run('server.mjs',{id:1,method,params})).result
  const html=call('resources/read',{uri:'ui://crew-chief/panel-v4.html'}).contents[0].text
  hook('SubagentStart',{agent_id:'2',agent_type:'ui-implementer',model:'gpt-6.2-sol',reasoning_effort:'medium'})
  hook('SubagentStop',{agent_id:'2',agent_type:'ui-implementer',model:'gpt-6.2-sol'})
  hook('SubagentStart',{agent_id:'1',agent_type:'reviewer',model:'gpt-6.3-astra',reasoning_effort:'high'})
  hook('PostModelRequest',{agent_id:'1',model:'gpt-6.3-astra',token_usage:{input_tokens:20480,output_tokens:4256,cached_input_tokens:8192,reasoning_output_tokens:1392,total_tokens:24736}})
  hook('SubagentStart',{agent_id:'3',agent_type:'scanner',model:'gpt-6-luna',reasoning_effort:'high'})
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
   const p=await browser.newPage({viewport:{width:390,height:630},deviceScaleFactor:2})
   p.setDefaultTimeout(4500)
   const errors=[]
   p.on('pageerror',e=>errors.push(e.message))
   let offline=false, weeklyOnly=false, threadId
   await p.exposeFunction('bridge',(method,params)=>{
     if (method==='ui/request-display-mode') return {mode:params.mode}
     if (params.name!=='crew_limits') return call(method,{...params,_meta:{threadId}})
     const updated=Date.now()
     return {content:[],_meta:{crew:offline?{unavailable:true}:{updated,windows:[
       {name:'Codex',minutes:300,remaining:74,reset:updated+9000000},
       {name:'Codex',minutes:10080,remaining:48,reset:updated+334800000},
     ].filter(w=>!weeklyOnly || w.minutes===10080)}}}
   })
   await p.setContent('<style>*{margin:0;border:0}iframe{width:100vw;height:100vh}</style><iframe></iframe>')
   await p.evaluate(html=>{
     const frame=document.querySelector('iframe')
     window.addEventListener('message',async e=>{
      if(!e.data.id) return
      const {method,params,id}=e.data
      const result=method==='ui/initialize'?{hostContext:{displayMode:'inline'}}:await window.bridge(method,params)
      frame.contentWindow.postMessage({jsonrpc:'2.0',id,result},'*')
     })
     frame.srcdoc=html
   },html)
   const f=p.frameLocator('iframe')
   await f.locator('#code').waitFor()

   await f.locator('#expand').click()
   await f.locator('#expand').waitFor({state:'hidden'})
   await f.locator('#code').fill(code)
   await f.locator('#connect').click()
   await f.locator('#live').waitFor()
   for(const mode of ['quality','saver','ultra','saver']){
     const b=f.locator('[data-mode="'+mode+'"]')
     await b.click()
     await f.locator('[data-mode="'+mode+'"][aria-pressed=true]').waitFor()
     assert(hook('UserPromptSubmit',{prompt:'check'}).includes('mode: '+mode))
   }
   const click=async id=>f.locator('#'+id).click()
   const shot=async name=>{
     if (process.env.CREW_SCREENSHOTS) await p.screenshot({path:join(process.env.CREW_SCREENSHOTS,name+'.png')})
     assert(await f.locator('body').evaluate(e=>e.scrollWidth<=window.innerWidth))
   }
   await f.locator('#limits .meter').first().waitFor()
   assert.match(await f.locator('#limits').innerText(),/%74/)
   for(const width of [280,600,390]){
     await p.setViewportSize({width,height:820})
     await p.emulateMedia({colorScheme:width===600?'light':'dark'})
     await shot(String(width))
   }
   await click('info')
   assert.equal(await f.locator('summary').count(),6)
   await f.locator('summary').first().click()
   await click('back')
   await click('more')
   assert.match(await f.locator('#totals').innerText(),/24\.736/)
   await shot('usage')
   offline=true
   await click('refresh')
   await f.locator('#windows .notice').waitFor()
   assert.match(await f.locator('#windows').innerText(),/alınamadı/)
   offline=false
   weeklyOnly=true
   await click('refresh')
   await f.locator('#windows .meter').first().waitFor()
   assert.equal(await f.locator('#windows .meter').count(),1)
   await click('back')
   assert.equal(await f.locator('#limits .meter').count(),1)
   assert.match(await f.locator('#limits').innerText(),/Haftalık/)
   assert.doesNotMatch(await f.locator('#limits').innerText(),/5 saatlik/)
   await shot('weekly-only')
   weeklyOnly=false
   await click('more')
   await click('refresh')
   await f.locator('#windows .meter').nth(1).waitFor()
   await click('back')
   await click('showAll')
   await f.locator('[data-filter=active]').click()
   assert.equal(await f.locator('#allAgents .agent').count(),2)
   await f.locator('#allAgents .agent').filter({hasText:'Kod inceleme'}).click()
   assert.match(await f.locator('#detail').innerText(),/24\.736/)
   await shot('detail')
   await click('back')
   await f.locator('[data-filter=done]').click()
   assert.equal(await f.locator('#allAgents .agent').count(),1)
   await click('back')
   await click('settings')
   await shot('settings')
   await f.locator('button[data-theme=lilac]').click()
   await f.locator('html[data-theme=lilac]').waitFor()
   await shot('lila-settings')
   await click('back')
   for (const colorScheme of ['light','dark']) {
     await p.emulateMedia({colorScheme})
     await shot('lila-'+colorScheme)
   }
   await click('settings')
   for(const key of ['peach','graphite','tide']){
     await f.locator('button[data-theme='+key+']').click()
     await f.locator('html[data-theme='+key+']').waitFor()
   }
   for (const id of ['completed','cats','motion','dense']) {
     await click(id)
     await f.locator('#dense:enabled').waitFor()
   }
   await click('back')
   assert.equal(await f.locator('#agents .agent').count(),2)
   assert.equal(await f.locator('#home .cat').count(),0)
   await click('settings')
   for(const id of ['completed','cats']){
     await click(id)
     await f.locator('#dense:enabled').waitFor()
   }
   await click('back')
   assert.equal(await f.locator('#agents .agent').count(),3)
   assert.equal(await f.locator('#home .cat style').count(),0)
   await shot('tide')
   await click('settings')
   await f.locator('#disconnect').click()
   await f.locator('#code').fill(code)
   await f.locator('#connect').click()
   await f.locator('#error').waitFor()
   const newCode=run('hook.mjs',{session_id:'fresh',hook_event_name:'UserPromptSubmit',prompt:'crew kod'}).match(/[0-9A-F]{10}/)[0]
   await f.locator('#code').fill(newCode)
   await click('connect')
   await f.locator('#empty').waitFor()
   assert.equal(await f.locator('[data-mode=quality]').getAttribute('aria-pressed'),'true')
   assert.equal(await f.locator('html').getAttribute('data-theme'),'tide')
   await f.locator('#limits .meter').first().waitFor()
   await shot('idle')
   for(const role of roles)
     run('hook.mjs',{session_id:'fresh',hook_event_name:'SubagentStart',agent_id:role,agent_type:role})
   await f.locator('[data-mode=quality]').click()
   await f.locator('#agents .agent').first().waitFor()
   await click('showAll')
   assert.equal(await f.locator('#allAgents .cat').count(),roles.length)
   await click('settings')
   await click('motion')
   await f.locator('#dense:enabled').waitFor()
   await click('back')
   await click('showAll')
   assert.equal(await f.locator('#allAgents .cat style').count(),roles.length)
   await p.emulateMedia({reducedMotion:'reduce'})
   assert.equal(await f.locator('#allAgents .cat [style]').first().evaluate(e=>getComputedStyle(e).animationName),'none')
   threadId='12345678-1111-7111-8111-000000000001'
   run('hook.mjs',{session_id:threadId,hook_event_name:'SessionStart',source:'startup'})
   run('hook.mjs',{session_id:threadId,hook_event_name:'UserPromptSubmit',prompt:'crew saver'})
   await p.evaluate(html=>{document.querySelector('iframe').srcdoc=html},html)
   await f.locator('[data-mode=saver][aria-pressed=true]').waitFor()
   assert.equal(await f.locator('#pair').isVisible(),false)
   await click('settings')
   assert.ok(await f.locator('#autoOpen').isChecked())
   await click('autoOpen')
   await f.locator('#autoOpen:enabled').waitFor()
   assert.equal(await f.locator('#autoOpen').isChecked(),false)
   assert.deepEqual(errors,[])

  }finally{await browser.close()}
})
