import {createRequire} from 'node:module'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const cwd=fileURLToPath(new URL('../../codex/',import.meta.url))
test('Bridge reads locally, syncs explicitly and renders untrusted messages safely',async()=>{
  const result=spawnSync(process.execPath,['server.mjs'],{cwd,input:JSON.stringify({id:1,method:'resources/read',params:{uri:'ui://crew-chief/panel-v4.html'}})+'\n',encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  const html=JSON.parse(result.stdout).result.contents[0].text
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
    const page=await browser.newPage({viewport:{width:390,height:700}}), calls=[]
    let enabled=false
    const snapshot={ticket:'test',prefs:{cats:false,motion:false,completed:true,dense:false,autoOpen:false,theme:'iris',appearance:'auto'},agents:[],active:0,completed:0,totals:{},mode:'quality',chat:'test'}
    await page.exposeFunction('respond',(method,params)=>{
      if(method==='ui/initialize') return {hostContext:{}}
      if(params?.name==='crew_current') return {_meta:{crew:snapshot}}
      if(params?.name==='crew_limits') return {_meta:{crew:{windows:[]}}}
      if(params?.name==='crew_snapshot') return {_meta:{crew:snapshot}}
      if(params?.name==='crew_bridge') {
        calls.push(params.arguments)
        return {_meta:{crew:{enabled,transport:enabled?'github':null,device:'Mac',peer:'PC',repo:'repo',issue:'42',messages:enabled?[{id:'1',from:'PC',text:'<img src=x onerror=alert(1)>',time:'12:00',answer:''},{id:'2',from:'Mac',text:'giden'},{id:'3',from:'PC',reply:'4',text:'yanıt'}]:[]}}}
      }
      return {}
    })
    await page.setContent('<iframe></iframe>')
    await page.evaluate(html=>{window.addEventListener('message',async e=>{if(e.data.id){const {id,method,params}=e.data;e.source.postMessage({jsonrpc:'2.0',id,result:await window.respond(method,params)},'*')}});document.querySelector('iframe').srcdoc=html},html)
    const frame=page.frameLocator('iframe')
    await frame.locator('#bridgeEntry').click()
    await frame.getByText('Paylaşılan güvenilir klasör').waitFor()
    assert.deepEqual(calls.map(x=>x.action),['status'])
    enabled=true
    await frame.locator('#back').click()
    await frame.locator('#bridgeEntry').click()
    await frame.getByText('Mesajları almak için',{exact:false}).waitFor()
    await frame.locator('#bridgeSync').click()
    await frame.getByText('Bekleyen işler · 2').waitFor()
    assert.equal(await frame.locator('.bridge-reply').count(),1)
    assert.equal(await frame.locator('#bridgeContent img').count(),0)
    await frame.locator('#bridgeText').fill('Merhaba')
    await frame.locator('#bridgeForm button').click()
    await frame.locator('#bridgeText').waitFor()
    await page.waitForFunction(()=>document.querySelector('iframe').contentDocument.querySelector('#bridgeText').value==='')
    await frame.locator('.bridge-reply input').fill('Tamam')
    await frame.locator('.bridge-reply button').click()
    await page.waitForTimeout(100)
    assert.deepEqual(calls.map(x=>x.action),['status','status','sync','send','reply'])
    assert.equal(calls.at(-1).id,'1')
    assert.equal(calls.at(-1).text,'Tamam')
  } finally {await browser.close()}
})


test('Bridge setup and discovery require explicit user actions',async()=>{
  const result=spawnSync(process.execPath,['server.mjs'],{cwd,input:JSON.stringify({id:1,method:'resources/read',params:{uri:'ui://crew-chief/panel-v4.html'}})+'\n',encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  const html=JSON.parse(result.stdout).result.contents[0].text
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
    const page=await browser.newPage(), calls=[]
    const snapshot={ticket:'test',prefs:{cats:false,motion:false,completed:true,dense:false,autoOpen:false,theme:'iris',appearance:'auto'},agents:[],active:0,completed:0,totals:{},mode:'quality',chat:'test'}
    let state={enabled:false,transport:null,suggestedRepo:'owner/private',suggestedDevice:'mac'}
    await page.exposeFunction('respond',(method,params)=>{
      if(method==='ui/initialize') return {hostContext:{}}
      if(params?.name==='crew_current'||params?.name==='crew_snapshot') return {_meta:{crew:snapshot}}
      if(params?.name==='crew_limits') return {_meta:{crew:{windows:[]}}}
      if(params?.name==='crew_bridge') {
        const a=params.arguments; calls.push(a)
        if(a.action==='lan') state={enabled:false,transport:'lan',device:a.device,fingerprint:'OWN'}
        if(a.action==='disable') state={enabled:false,transport:null,suggestedRepo:'owner/private',suggestedDevice:'mac'}
        if(a.action==='join') state={enabled:false,transport:'github',repo:a.repo,issue:a.issue,device:a.device}
        if(a.action==='share') state={enabled:false,transport:'folder',issue:a.folder,device:a.device}
        if(a.action==='discover') state={...state,candidates:[{device:'pc',key:'abcdefgh12345678',login:'alice',fingerprint:'AB:CD'}]}
        if(a.action==='accept') state={...state,enabled:true,peer:'pc'}
        return {_meta:{crew:state}}
      }
      return {}
    })
    await page.setContent('<iframe></iframe>')
    await page.evaluate(html=>{window.addEventListener('message',async e=>{if(e.data.id){const {id,method,params}=e.data;e.source.postMessage({jsonrpc:'2.0',id,result:await window.respond(method,params)},'*')}});document.querySelector('iframe').srcdoc=html},html)
    const frame=page.frameLocator('iframe')
    await frame.locator('#bridgeEntry').click()
    await frame.getByText('Özel GitHub iş kaydı',{exact:true}).waitFor()
    assert.equal(await frame.locator('input[name=repo]').inputValue(),'owner/private')
    assert.deepEqual(calls.map(x=>x.action),['status'])
    assert.ok(await frame.getByText('Aynı yerel ağda bağlan').count())
    await frame.getByRole('button',{name:'Yerel ağda başlat'}).click()
    await frame.getByText('OWN').waitFor()
    assert.equal(calls.at(-1).action,'lan')
    assert.equal(calls.at(-1).device,'mac')
    await frame.getByRole('button',{name:'Cihazları ara'}).click()
    await frame.getByText('GitHub: alice · AB:CD').waitFor()
    await frame.getByRole('button',{name:'Bu cihazı kabul et'}).click()
    await frame.getByRole('button',{name:'Yerel ağı kapat'}).click()
    await frame.getByRole('button',{name:'GitHub ile başlat'}).waitFor()
    assert.equal(calls.at(-1).action,'disable')
    calls.length=0
    await frame.locator('input[name=issue]').fill('42')
    await frame.getByRole('button',{name:'GitHub ile başlat'}).click()
    await frame.getByRole('button',{name:'Cihazları ara'}).click()
    await frame.getByText('GitHub: alice · AB:CD').waitFor()
    assert.deepEqual(calls.map(x=>x.action),['join','discover'])
    await frame.getByRole('button',{name:'Bu cihazı kabul et'}).click()
    await frame.getByText('Mesajları almak için',{exact:false}).waitFor()
    assert.equal(calls.at(-1).key,'abcdefgh12345678')
    assert.equal(calls[0].issue,42)
    state={enabled:false,transport:null,suggestedRepo:'owner/private',suggestedDevice:'mac'}
    await frame.locator('#back').click(); await frame.locator('#bridgeEntry').click()
    await frame.getByRole('button',{name:'GitHub ile başlat'}).click()
    await frame.getByRole('button',{name:'Cihazları ara'}).waitFor()
    assert.equal(Object.hasOwn(calls.at(-1),'issue'),false)
    state={enabled:false,transport:null,suggestedDevice:'mac'}
    await frame.locator('#back').click(); await frame.locator('#bridgeEntry').click()
    await frame.locator('input[name=folder]').fill('/shared/crew')
    await frame.getByRole('button',{name:'Klasörle başlat'}).click()
    await frame.getByText('/shared/crew').waitFor()
    assert.equal(calls.at(-1).action,'share')
    assert.equal(calls.at(-1).folder,'/shared/crew')
  } finally {await browser.close()}
})

test('automatic sessions require consent and target a paired peer',async()=>{
  const result=spawnSync(process.execPath,['server.mjs'],{cwd,input:JSON.stringify({id:1,method:'resources/read',params:{uri:'ui://crew-chief/panel-v4.html'}})+'\n',encoding:'utf8'})
  const html=JSON.parse(result.stdout).result.contents[0].text
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
    const page=await browser.newPage(), calls=[]
    const snapshot={ticket:'test',prefs:{cats:false,motion:false,completed:true,dense:false,autoOpen:false,theme:'iris',appearance:'auto'},agents:[],active:0,completed:0,totals:{},mode:'quality',chat:'test'}
    let auto={available:true,project:'Project',branch:'main',device:'Mac',started:false,github:false,peers:[],messages:[]}
    await page.exposeFunction('respond',(method,params)=>{
      if(method==='ui/initialize') return {hostContext:{}}
      if(params?.name==='crew_current'||params?.name==='crew_snapshot') return {_meta:{crew:snapshot}}
      if(params?.name==='crew_limits') return {_meta:{crew:{windows:[]}}}
      if(params?.name==='crew_bridge') {
        const a=params.arguments; calls.push(a)
        if(a.action==='autoStart') auto={...auto,started:true,github:a.github,peers:auto.peers.length ? auto.peers : [{key:'peer-key',device:'PC',agent:'Codex',branch:'main',online:false,paired:false,fingerprint:'AB'}]}
        if(a.action==='autoAccept') auto={...auto,peers:auto.peers.map(p=>({...p,paired:true}))}
        if(a.action==='sync'||a.action==='send') return {_meta:{crew:{enabled:true,transport:'github',peer:'PC',device:'Mac',messages:[]}}}
        return {_meta:{crew:a.action==='status'?{enabled:true,transport:'github',auto}:{auto}}}
      }
      return {}
    })
    await page.setContent('<iframe></iframe>')
    await page.evaluate(html=>{window.addEventListener('message',async e=>{if(e.data.id){const {id,method,params}=e.data;e.source.postMessage({jsonrpc:'2.0',id,result:await window.respond(method,params)},'*')}});document.querySelector('iframe').srcdoc=html},html)
    const frame=page.frameLocator('iframe')
    await frame.locator('#bridgeEntry').click()
    await frame.getByText('Oturumları birbirine bağla').waitFor()
    assert.deepEqual(calls.map(x=>x.action),['status'])
    await frame.getByRole('button',{name:'Otomatik bağlantıyı başlat'}).click()
    await frame.getByText('Çevrimiçi durumu bilinmiyor',{exact:false}).waitFor()
    assert.equal(calls.at(-1).github,false)
    await frame.getByRole('button',{name:'Bu cihazı kabul et'}).first().click()
    await frame.getByPlaceholder('Bu oturuma mesaj').fill('Merhaba')
    await frame.getByRole('button',{name:'Gönder',exact:true}).first().click()
    await page.waitForTimeout(100)
    assert.deepEqual({...calls.at(-1),ticket:undefined},{ticket:undefined,action:'autoSend',key:'peer-key',text:'Merhaba'})
    await frame.getByRole('button',{name:'GitHub ile bulmayı aç'}).click()
    assert.equal(calls.at(-1).action,'autoSend')
    await frame.getByText('Özel GitHub deposunda Crew Bridge iş kaydı',{exact:false}).locator('input').check()
    await frame.getByRole('button',{name:'GitHub ile bulmayı aç'}).click()
    await frame.getByText('GitHub ile bulmayı aç').waitFor({state:'detached'})
    assert.equal(calls.at(-1).github,true)
    await frame.getByPlaceholder('Bu oturuma mesaj').fill('Taslak korunmalı')
    auto={...auto,messages:[{from:'PC',id:'answer',text:'Anında yanıt',peerKey:'peer-key'}]}
    await frame.getByText('Anında yanıt').waitFor({timeout:6500})
    assert.equal(await frame.getByPlaceholder('Bu oturuma mesaj').evaluate(i=>i===document.activeElement),true)
    assert.equal(await frame.getByPlaceholder('Bu oturuma mesaj').inputValue(),'Taslak korunmalı')
    await frame.getByRole('button',{name:'Şimdi yenile'}).click()
    await page.waitForTimeout(100)
    assert.equal(await frame.getByPlaceholder('Bu oturuma mesaj').inputValue(),'Taslak korunmalı')
    await frame.locator('.bridge-advanced summary').click()
    await frame.locator('#bridgeSync').click()
    await frame.getByText('Bekleyen işler · 0').waitFor()
    assert.equal(await frame.locator('#bridgeForm').isVisible(),true)
    await frame.locator('#bridgeText').fill('Eski bağlantı')
    await frame.locator('#bridgeForm button').click()
    await page.waitForTimeout(100)
    assert.equal(calls.at(-1).action,'send')
    assert.equal(calls.at(-1).text,'Eski bağlantı')
    assert.equal(await frame.locator('#bridgeForm').isVisible(),true)
    assert.equal(await frame.getByPlaceholder('Bu oturuma mesaj').inputValue(),'Taslak korunmalı')
  } finally {await browser.close()}
})
