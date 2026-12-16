const el = id => document.getElementById(id)
const root = document.documentElement
const icons = {
  back:'M20 12H4m7-7-7 7 7 7', next:'m9 6 6 6-6 6',
  expand:'M14 4h6v6m0-6-6 6M10 20H4v-6m0 6 6-6',
  settings:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  star:'M12 2c1 7 3 9 10 10-7 1-9 3-10 10-1-7-3-9-10-10 7-1 9-3 10-10Z',
  leaf:'M6 18C0 7 14 8 20 3c1 12-4 18-14 15ZM3 21l11-10',
  bolt:'M14 2 4 14h7l-1 8 10-12h-7Z',
  refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
}
for (const icon of document.querySelectorAll('[data-icon]')) {
  icon.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[icon.dataset.icon]+'"/></svg>'
}
const titles = {home:'Crew Chief',activity:'Alt ajanlar',prefs:'Ayarlar',detail:'Ajan ayrıntıları',routes:'Görev dağılımı',usage:'Kullanım',bridge:'Bridge'}
const hints = {
  quality:'Günlük işler Sol’a, zor işler ve incelemeler Astra’ya gider.',
  saver:'Küçük işlerde Luna, günlük işlerde Sol, zor işlerde Astra.',
  ultra:'Luna ve Sol kullanılır. Tek seferlik Astra izni için sohbete “crew astra” yaz.',
}
const roleNames = {
  scanner:'Tarayıcı', mechanic:'Bakım', 'deep-reader':'Derin okuma', implementer:'Geliştirici',
  researcher:'Araştırmacı','ui-implementer':'Arayüz geliştirici','ui-scout':'Arayüz keşfi',
  'ui-smoke':'Hızlı arayüz testi','ui-tester':'Arayüz testi','browser-researcher':'Web araştırması',
  'implementer-hard':'İleri geliştirme', planner:'Planlayıcı','ui-designer':'Tasarımcı',
  reviewer:'Kod inceleme','security-reviewer':'Güvenlik inceleme',verifier:'Doğrulayıcı',critic:'Eleştirmen',
  agent:'Alt ajan',default:'Alt ajan',worker:'Çalışan',explorer:'Keşif',
}
const role = a => a.role.split(':').pop()
const label = a => Object.hasOwn(roleNames,role(a)) ? roleNames[role(a)] : role(a)
const efforts = new Map([['low','Düşük'],['medium','Orta'],['high','Yüksek'],['xhigh','Çok yüksek'],['max','En yüksek']])
const eff = x => efforts.get(x) || x
const shortModel = x => x?.replace(/^gpt-[\d.]+-/,'').replace(/^./,ch=>ch.toUpperCase())
const number = n => n.toLocaleString('tr-TR')
const clock = ms => new Date(ms).toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit'})
const stamp = ms => new Date(ms).toLocaleDateString('tr-TR',{day:'numeric',month:'short'})+' · '+clock(ms)
const switches = ['dense','completed','cats','motion','autoOpen']
let data, ticket, page = 'home', filter = 'all', selected, previous
function node(tag,text='',cls='') {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  return n
}
function line(name,value) {
  const row = node('div','','line')
  row.append(node('span',name),node('b',value))
  return row
}
function pressed(key,value) {
  for (const b of document.querySelectorAll('button[data-'+key+']'))
    b.setAttribute('aria-pressed',String(b.dataset[key]===value))
}

function portrait(target, kind, seed, active=true, effort) {
  if (data?.prefs.cats === false) {
    if (target.id==='mascot') {
      const badge = el('logo').firstElementChild.cloneNode(true)
      badge.classList.add('emblem')
      target.replaceChildren(badge)
    } else target.replaceChildren(node('b',kind.slice(0,2).toUpperCase()))
    return
  }
  const prefix = artPrefix(seed)
  const frames = motion(prefix,parseInt(prefix.slice(1),36)%60000)
  const animate = active && data?.prefs.motion !== false ? frames : STILL
  const step = ['','low','medium','high','xhigh','max'].indexOf(effort)
  const speed = [1,1.7,1.35,1,.78,.6][step] || 1
  const color = active ? 'var(--a)' : '#909eb9'
  if (kind==='browser-researcher') kind='researcher'
  const drawing = cat(kind,color,step,animate,speed) + tool(kind,color,animate,speed)
  // Only the local SVG primitives and a hashed prefix go into markup.
  target.innerHTML = '<svg aria-hidden="true" class="cat" viewBox="-2 -2 52 48">'+styleBlock(prefix,frames)+drawing+'</svg>'
}
function elapsed(a) {
  if (!a.started) return '—'
  const secs = Math.max(0,Math.floor(((a.stopped || Date.now())-a.started)/1000))
  return (secs>=60 ? Math.floor(secs/60)+' dk ' : '') + secs%60+' sn'
}
function duration(a) {
  const t = node('span',elapsed(a),'time')
  if (!a.stopped && a.started) t.dataset.started = a.started
  return t
}
function usageRows(target,u) {
  target.replaceChildren()
  if (!u?.requests) {
    target.append(node('p','Henüz ölçüm yok. İstek bittikten sonra PostModelRequest etkinse burada görünür.','notice'))
    return
  }
  if (u.measured) target.append(line('Toplam token',number(u.total)),line('Girdi',number(u.input)),
    line('Önbellekten',number(u.cached)),line('Çıktı',number(u.output)),line('Akıl yürütme',number(u.reasoning)))
  target.append(line('Ölçülen / tüm istekler',number(u.measured)+' / '+number(u.requests)))
  if (u.failed) target.append(line('Başarısız istekler',number(u.failed)))
  if (u.measured<u.requests) target.append(node('p','Bazı istekler için token bilgisi gelmedi.','notice'))
}
function agentRow(a,place) {
  const row = node('button','','agent'+(a.stopped?'':' running'))
  row.dataset.agent = a.id
  const face = node('span','','portrait')
  portrait(face,role(a),place+a.id,!a.stopped,a.effort)
  const name = node('span','','name')
  name.append(node('strong',label(a)),node('small',[shortModel(a.model) || 'Model bildirilmedi',eff(a.effort)].filter(Boolean).join(' · ')))
  const state = node('span','','state')
  state.append(node('span',a.stopped?'Bitti':'Çalışıyor','status'),duration(a))
  row.append(face,name,state)
  row.onclick = () => {selected=a.id; previous=page; show('detail')}
  return row
}
function agentList(target,items) {
  const focus = target.contains(document.activeElement) && document.activeElement.dataset.agent
  target.replaceChildren()
  if (!items.length) {
    const msg = !data.prefs.completed && data.completed && filter!=='active' ? 'Biten ajanlar ayarlarda gizli.' :
      page==='home' ? 'Alt ajan başladığında burada görünecek.' : 'Bu filtrede ajan yok.'
    const empty = node('p',msg,'notice')
    if (page==='home') empty.id='empty'
    target.append(empty)
    return
  }
  const list = node('div','','list')
  list.append(...items.map(a=>agentRow(a,target.id)))
  target.append(list)
  if (focus) Array.from(list.children).find(b=>b.dataset.agent===focus)?.focus({preventScroll:true})
  if (page==='activity' && items.length===50) target.append(node('p','En fazla 50 ajan gösterilir.','notice'))
}
function detail() {
  const a = data.agents.find(a=>a.id===selected)
  const target = el('detail')
  if (!a) {
    target.replaceChildren(node('p','Bu ajan artık listede görünmüyor.','notice'))
    return
  }
  const identity = node('div','','identity'), face = node('span','','portrait'), title = node('div')
  portrait(face,role(a),'detail'+a.id,!a.stopped,a.effort)
  const state = node('div',a.stopped?'Bitti':'Çalışıyor','run')
  state.append(duration(a))
  title.append(node('h2',label(a)),state)
  identity.append(face,title)
  const info = node('div','','surface')
  info.append(line('Rol',a.role),line('Bildirilen model',a.model || '—'),line('Bildirilen efor',eff(a.effort) || '—'))
  if (a.requestedModel) info.append(line('İstenen model',a.requestedModel))
  if (a.requestedEffort) info.append(line('İstenen efor',eff(a.requestedEffort)))
  if (a.started) info.append(line('Başlangıç',stamp(a.started)))
  if (a.stopped) info.append(line('Bitiş',stamp(a.stopped)))
  const usage = node('div','','surface')
  usageRows(usage,a.usage)
  target.replaceChildren(identity,info,node('h3','Ajan kullanımı'),usage)
}
function distribution() {
  if (el('routeTable').dataset.mode===data.mode) return
  el('routeTable').dataset.mode=data.mode
  const i = Object.keys(hints).indexOf(data.mode)+1
  const labels = ['Tarama ve bakım','Kod ve araştırma','Arayüz geliştirme','Görsel test ve web','Zor işler ve planlama','İnceleme ve doğrulama']
  el('routeMode').textContent = ['','Kalite','Saver','Ultra Saver'][i]
  el('routeTable').replaceChildren(...routes.map((group,j)=>{
    const [model,effort]=group[i].split('/')
    const box = node('details')
    const summary = node('summary','','line')
    summary.append(node('span',labels[j]),node('b',shortModel(model)+' · '+eff(effort)))
    box.append(summary,node('p',group[0].split(' ').join(' · '),'note'))
    return box
  }))
}
function render() {
  const {prefs,agents,active,completed,totals,mode,chat} = data
  for (const key of ['theme','appearance','motion']) root.dataset[key]=prefs[key]
  root.classList.toggle('dense',prefs.dense)
  if (page==='home') {
    el('session').textContent = 'Bu sohbet · #'+chat
    el('summary').textContent = active ? active+' ajan çalışıyor' : 'Ekip hazır'
    el('subtitle').textContent = [completed && prefs.completed ? completed+' bitti' : '',
      totals.measured ? number(totals.total)+' token' : ''].filter(Boolean).join(' · ') || 'Bağlantı kuruldu'
    portrait(el('mascot'),active?'planner':'scanner','mascot')
    pressed('mode',mode)
    el('hint').textContent = hints[mode]
    el('count').textContent = active || (prefs.completed && completed) ? '· '+ (active+(prefs.completed?completed:0)) : ''
    agentList(el('agents'),agents.slice(0,3))
  } else if (page==='activity') {
    pressed('filter',filter)
    agentList(el('allAgents'),agents.filter(a=>filter==='all' || (filter==='done')===!!a.stopped))
  } else if (page==='detail') detail()
  else if (page==='usage') usageRows(el('totals'),totals)
  else if (page==='routes') distribution()
  else if (page==='bridge') renderBridge()
  else if (page==='prefs') {
    el('chat').textContent = '#'+chat
    pressed('appearance',prefs.appearance)
    pressed('theme',prefs.theme)
    for (const key of switches) el(key).checked = prefs[key]
  }
}
function show(name) {
  page=name
  for (const section of document.querySelectorAll('#live>section')) section.hidden=section.id!==page
  el('title').textContent=titles[name]
  el('back').hidden=name==='home'
  el('back').setAttribute('aria-label',name==='detail' && previous==='activity'?'Ajanlara dön':'Özete dön')
  el('logo').hidden=name!=='home'
  el('settings').hidden=!ticket || name==='prefs'
  if (ticket) render()
  window.scrollTo(0,0)
  el('title').tabIndex=-1
  el('title').focus({preventScroll:true})
}
el('openBridge').onclick = el('bridgeEntry').onclick = () => {show('bridge'); bridgeCall('status')}
el('back').onclick = () => show(page==='detail'?previous:'home')
for (const [id,name] of Object.entries({settings:'prefs',info:'routes',more:'usage',showAll:'activity'}))
  el(id).onclick = () => {filter='all';show(name)}
for (const b of document.querySelectorAll('[data-filter]')) b.onclick = () => {filter=b.dataset.filter; render()}
const pending = new Map()
let serial=0, generation=0, busy=false, polling=false
function post(message) {
  window.parent.postMessage({jsonrpc:'2.0',...message},'*')
}
function rpc(method,params) {
  return new Promise((resolve,reject)=>{
    const id=++serial
    const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('timeout'))},params?.name==='crew_bridge'?100000:8000)
    pending.set(id,response=>{
      clearTimeout(timeout)
      if (response.error) reject(new Error('bridge'))
      else resolve(response.result)
    })
    post({id,method,params})
  })
}
function displayMode(mode) {
  if (mode) el('expand').hidden=mode!=='inline'
}
window.addEventListener('message',event=>{
  if (event.source!==window.parent || event.source===window) return
  const msg=event.data
  if (msg?.jsonrpc!=='2.0') return
  if (msg.method==='ui/notifications/host-context-changed') displayMode(msg.params?.displayMode)
  if (msg.method || !pending.has(msg.id)) return
  pending.get(msg.id)(msg)
  pending.delete(msg.id)
})
function error(message='') {
  el('error').hidden=!message
  el('error').textContent=message
}
el('expand').onclick=async()=>{
  try {
    const result=await rpc('ui/request-display-mode',{mode:'fullscreen'})
    if (result?.mode==='fullscreen') return displayMode(result.mode)
  } catch {}
  error('Genişletmek için kartın üstündeki çapraz okları kullan.')
}
async function init() {
  portrait(el('welcome'),'scanner','welcome')
  try {
    const result=await rpc('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'crew-chief',version:'0.4.2'},appCapabilities:{}})
    post({method:'ui/notifications/initialized',params:{}})
    displayMode(result?.hostContext?.displayMode)
    await invoke('crew_current')
  } catch {error('Panel bağlantısı kurulamadı. Sohbette crew status ile devam edebilirsin.')}
  finally {
    el('connecting').hidden=true
    el('pair').hidden=!!ticket
  }
}


let bridgeData=null, bridgeBusy=false, bridgeAdvancedOpen=false, bridgeReading=false, bridgeRevision=0
function renderBridge() {
  const target=el('bridgeContent')
  const drafts=new Map([...target.querySelectorAll('input:not([type=checkbox]),textarea')].map(input=>[input.dataset.draftKey || input.getAttribute('aria-label') || input.placeholder || input.name,input.value]))
  target.replaceChildren()
  if (bridgeData?.auto) {
    renderAutoBridge(target,bridgeData.auto)
    const advanced=node('details','','bridge-advanced')
    advanced.open=bridgeAdvancedOpen
    advanced.ontoggle=()=>{bridgeAdvancedOpen=advanced.open;el('bridgeForm').hidden=!advanced.open || !bridgeData?.enabled;el('bridgeSync').hidden=!advanced.open || !bridgeData?.enabled}
    advanced.append(node('summary','Gelişmiş: elle bağlantı yöntemleri'))
    const legacy=node('div'); advanced.append(legacy); target.append(advanced)
    renderLegacyBridge(legacy)
    el('bridgeForm').hidden=!bridgeAdvancedOpen || !bridgeData?.enabled
    el('bridgeSync').hidden=!bridgeAdvancedOpen || !bridgeData?.enabled
    for (const input of target.querySelectorAll('input:not([type=checkbox]),textarea')) {const key=input.dataset.draftKey || input.getAttribute('aria-label') || input.placeholder || input.name;if(drafts.has(key)) input.value=drafts.get(key)}
    return
  }
  renderLegacyBridge(target)
}
function renderAutoBridge(target,auto) {
  const card=node('div','','bridge-onboarding')
  card.append(node('span','AYNI PROJE','bridge-kicker'),node('h3','Oturumları birbirine bağla'))
  if (!auto.available) card.append(node('p','Bu proje için otomatik bağlantı kullanılamıyor. Gelişmiş yöntemleri kullanabilirsin.','notice'))
  else if (!auto.started) {
    card.append(node('p','Başlatınca cihaz adı, dal, proje özeti ve anahtar kartı yalnızca yerel ağda duyurulur. Aynı projeyi diğer cihazda da aç.','note'))
    const label=node('label','','bridge-option'), check=node('input'); check.type='checkbox'
    label.append(check,document.createTextNode(' Özel GitHub deposunda da bul (Crew Bridge iş kaydı oluşturabilir ve eşleştirme kartlarını yayınlar)'))
    const start=node('button','Otomatik bağlantıyı başlat','primary'); start.onclick=()=>bridgeCall('autoStart',{github:check.checked})
    if(auto.githubAvailable!==false)card.append(label)
    card.append(start)
  } else {
    card.append(node('p',String(auto.project || '')+' · '+String(auto.branch || '')+' · '+String(auto.device || ''),'note'))
    if(auto.offline) card.append(node('p','LAN dinleyicisi başlatılamadı. Yerel ağ iznini ve ağ bağlantısını kontrol et.','notice'))
    else if(!auto.peers?.some(p=>p.online)) card.append(node('p','LAN’da görünür oturum yok. İki cihazda da aynı projede Bridge’i başlat ve aynı yerel ağa bağlan.','notice'))
    const sync=node('button','Şimdi yenile','link'); sync.onclick=()=>bridgeCall('autoSync'); card.append(sync)
    if (!auto.github && auto.githubAvailable!==false) {
      const gh=node('button','GitHub ile bulmayı aç','link')
      const consent=node('label','','bridge-option'), check=node('input'); check.type='checkbox'
      consent.append(check,document.createTextNode(' Özel GitHub deposunda Crew Bridge iş kaydı oluşturulmasına ve kartların yayınlanmasına izin veriyorum.'))
      gh.onclick=()=>{if(check.checked) bridgeCall('autoStart',{github:true})}; card.append(consent,gh)
    }
    const stop=node('button','Otomatik bağlantıyı durdur','link'); stop.onclick=()=>bridgeCall('autoStop'); card.append(stop)
    if (auto.ghError) card.append(node('p','GitHub bağlantısı kurulamadı: '+String(auto.ghError),'notice'))
    const peers=Array.isArray(auto.peers)?auto.peers:[]
    if (!peers.length) card.append(node('p','Henüz başka oturum bulunamadı.','notice'))
    for (const peer of peers) {
      const item=node('div','','bridge-candidate')
      item.append(node('strong',String(peer.device || 'Cihaz')+' · '+String(peer.agent || 'Ajan')),node('p',String(peer.branch || '')+' · '+String(peer.session || '')+' · '+(peer.online===true?'Çevrimiçi':'Çevrimiçi durumu bilinmiyor')+' · '+String(peer.fingerprint || ''),'note'))
      if (!peer.paired && peer.pinned) item.append(node('p','Diğer cihazın onayı bekleniyor.','note'))
      else if (!peer.paired) {const accept=node('button','Bu cihazı kabul et','primary'); accept.onclick=()=>bridgeCall('autoAccept',{key:peer.key}); item.append(accept)}
      else {
        const form=node('form','','bridge-reply'), input=node('input'), send=node('button','Gönder','primary')
        input.dataset.draftKey='send:'+peer.key; input.required=true; input.maxLength=2000; input.placeholder='Bu oturuma mesaj'; input.setAttribute('aria-label',String(peer.agent || peer.device || 'Oturum')+' için mesaj'); send.type='submit'; form.append(input,send)
        form.onsubmit=e=>{e.preventDefault();const text=input.value.trim();if(text) bridgeCall('autoSend',{key:peer.key,text})}; item.append(form)
      }
      card.append(item)
    }
    const messages=Array.isArray(auto.messages)?auto.messages:[]
    if (messages.length) card.append(node('h3','Mesajlar','bridge-title'))
    for (const m of messages) {
      const item=node('div','','bridge-message'); item.append(node('strong',String(m.from || 'Oturum')),node('small',typeof m.time==='number'?new Date(m.time).toLocaleString():String(m.time || '')),node('p',String(m.text || '')))
      if (m.from===auto.device) item.append(node('small',m.pending?'Teslim onayı bekleniyor':'Teslim edildi'))
      if (m.reply) item.append(node('small','Yanıtlanan: '+String(m.reply)))
      if (m.answer) item.append(node('small','Yanıtlandı'))
      if (!m.reply && !m.answer && peers.some(p=>p.key===m.peerKey && p.paired && (m.from===p.agent || m.from===p.device || m.from===p.session))) {
        const form=node('form','','bridge-reply'), input=node('input'), button=node('button','Yanıtla','link'); input.dataset.draftKey='reply:'+m.peerKey+':'+m.id; input.required=true; input.maxLength=2000; input.placeholder='Yanıt yaz'; button.type='submit'; form.append(input,button)
        form.onsubmit=e=>{e.preventDefault();const text=input.value.trim();if(text) bridgeCall('autoReply',{key:m.peerKey,id:m.id,text})}; item.append(form)
      }
      card.append(item)
    }
  }
  target.append(card)
}
function renderLegacyBridge(target) {
  el('bridgeForm').hidden=!bridgeData?.enabled
  el('bridgeSync').hidden=!bridgeData?.enabled
  if (!bridgeData) {
    target.append(node('p','Bridge durumu yükleniyor…','notice'))
    return
  }
  if (!bridgeData.transport) {
    const card=node('div','','bridge-onboarding')
    card.append(node('span','İSTEĞE BAĞLI','bridge-kicker'),node('h3','İki cihazı aynı işe bağla'),
      node('p','İki cihazda da bir bağlantı yöntemi seç ve yalnızca tanıdığın cihazı kabul et.','note'))
    const makeInput=(form,labelText,name,value='',type='text')=>{
      const label=node('label',labelText); const input=node('input'); input.name=name; input.type=type; input.value=value || ''; input.required=true
      if (type==='number') {input.min='1';input.step='1'}
      label.append(input); form.append(label); return input
    }
    const lan=node('form','','bridge-setup')
    lan.append(node('h3','Aynı yerel ağda bağlan'),node('p','Başlatırsan cihaz adı ve açık eşleştirme kartı yalnızca yerel ağda duyurulur. İki cihaz da aynı ağda olmalı.','note'))
    const lanDevice=makeInput(lan,'Bu cihazın adı','device',bridgeData.suggestedDevice)
    const lanStart=node('button','Yerel ağda başlat','primary'); lanStart.type='submit'; lan.append(lanStart)
    lan.onsubmit=e=>{e.preventDefault();bridgeCall('lan',{device:lanDevice.value.trim()})}
    const folder=node('form','','bridge-setup')
    folder.append(node('h3','Paylaşılan güvenilir klasör'))
    const folderPath=makeInput(folder,'Klasör yolu','folder'), folderDevice=makeInput(folder,'Bu cihazın adı','device',bridgeData.suggestedDevice)
    const share=node('button','Klasörle başlat','primary'); share.type='submit'; folder.append(share)
    folder.onsubmit=e=>{e.preventDefault();bridgeCall('share',{folder:folderPath.value.trim(),device:folderDevice.value.trim()})}
    const github=node('form','','bridge-setup')
    github.append(node('h3','Özel GitHub iş kaydı'),node('p','Devam edersen açık eşleştirme kartın bu iş kaydına gönderilir; depoya erişebilenler kartı görebilir.','note'))
    const repo=makeInput(github,'Depo (sahip/depo)','repo',bridgeData.suggestedRepo), issue=makeInput(github,'İş numarası (isteğe bağlı)','issue','','number'), device=makeInput(github,'Bu cihazın adı','device',bridgeData.suggestedDevice)
    issue.required=false
    github.append(node('p','Boş bırakırsan mevcut Crew Bridge kaydı aranır.','note'))
    const join=node('button','GitHub ile başlat','primary'); join.type='submit'; github.append(join)
    github.onsubmit=e=>{e.preventDefault();const n=Number(issue.value);if(!issue.value || (Number.isSafeInteger(n)&&n>0)) bridgeCall('join',{repo:repo.value.trim(),...(issue.value?{issue:n}:{}),device:device.value.trim()})}
    card.append(lan,folder,github); target.append(card); return
  }
  const info=node('div','','surface bridge-info')
  info.append(line('Bu cihaz',String(bridgeData.device || '—')))
  if (bridgeData.fingerprint) info.append(line('Bu cihazın parmak izi',String(bridgeData.fingerprint)))
  if (bridgeData.transport==='lan') {
    info.append(line('Bağlantı','Yerel ağ'))
    if (bridgeData.offline) info.append(node('p','Yerel ağ dinleyicisi başlatılamadı. Ağ bağlantısını kontrol et.','notice'))
    if (bridgeData.pending>0) info.append(line('Teslim onayı bekleyen',String(bridgeData.pending)))
    const disable=node('button','Yerel ağı kapat','link'); disable.onclick=()=>bridgeCall('disable'); info.append(disable)
    info.append(node('p','Kapatınca yerel ağ duyurusu durur ve cihaz eşleşmesi kaldırılır.','note'))
  } else if (bridgeData.transport==='folder') info.append(line('Klasör',String(bridgeData.folder || bridgeData.issue || '—')))
  else info.append(line('Depo',String(bridgeData.repo || '—')),line('İş',String(bridgeData.issue || '—')))
  if (!bridgeData.enabled) {
    target.append(info,node('p','Diğer cihazda da kurulumu tamamla, ardından cihazları ara. Yalnızca tanıdığın cihazı kabul et.','note'))
    const discover=node('button','Cihazları ara','primary'); discover.onclick=()=>bridgeCall('discover'); target.append(discover)
    if (Array.isArray(bridgeData.candidates)) {
      if (!bridgeData.candidates.length) target.append(node('p','Henüz başka cihaz bulunamadı.','notice'))
      for (const candidate of bridgeData.candidates) {
        const card=node('div','','bridge-candidate')
        const key=String(candidate.key || '')
        card.append(node('strong',String(candidate.device || 'Cihaz')),
          node('p',candidate.login ? 'GitHub: '+candidate.login+' · '+String(candidate.fingerprint || (key.slice(0,8)+'…'+key.slice(-8))) : 'Parmak izi: '+String(candidate.fingerprint || (key.slice(0,8)+'…'+key.slice(-8))),'note'))
        const accept=node('button','Bu cihazı kabul et','primary'); accept.onclick=()=>bridgeCall('accept',{key:candidate.key}); card.append(accept); target.append(card)
      }
    }
    return
  }
  info.append(line('Diğer cihaz',String(bridgeData.peer || '—')))
  if (bridgeData.peerFingerprint) info.append(line('Diğer cihazın parmak izi',String(bridgeData.peerFingerprint)))
  target.append(info)
  const messages=Array.isArray(bridgeData.messages)?bridgeData.messages:[]
  if (!bridgeData.synced) {
    target.append(node('p','Mesajları almak için Eşitle’ye bas.','notice'))
    return
  }
  const pendingMessages=messages.filter(m=>!m.answer && !m.reply)
  target.append(node('h3','Bekleyen işler · '+pendingMessages.length,'bridge-title'))
  const pendingList=node('div','','surface bridge-list')
  if (!pendingMessages.length) pendingList.append(node('p','Yanıt bekleyen mesaj yok.','notice'))
  for (const m of pendingMessages) {
    const item=node('div','','bridge-pending')
    item.append(node('strong',String(m.text || '')),node('small',String(m.from || '')))
    if (m.from!==bridgeData.peer) {
      item.append(node('small','Yanıt bekleniyor'))
      pendingList.append(item)
      continue
    }
    const form=node('form','','bridge-reply')
    const input=node('input'); input.maxLength=2000; input.placeholder='Yanıt yaz'; input.required=true; input.setAttribute('aria-label','Mesaja yanıt')
    const button=node('button','Yanıtla','link'); button.type='submit'
    form.append(input,button)
    form.onsubmit=e=>{e.preventDefault();const text=input.value.trim();if(text) bridgeCall('reply',{id:m.id,text})}
    item.append(form); pendingList.append(item)
  }
  target.append(pendingList,node('h3','Mesajlar','bridge-title'))
  const timeline=node('div','','surface bridge-list')
  if (!messages.length) timeline.append(node('p','Henüz mesaj yok.','notice'))
  const snippet=id => {
    const found=messages.find(m=>String(m.id)===String(id))
    return found ? String(found.text || '').slice(0,100) : String(id)
  }
  for (const m of messages) {
    const item=node('div','','bridge-message')
    const meta=node('div','','bridge-meta')
    const time=Number(m.time)
    meta.append(node('strong',String(m.from || 'Cihaz')),node('time',Number.isFinite(time) && time>0 ? stamp(time) : String(m.time || '')))
    item.append(meta,node('p',String(m.text || '')))
    if (m.reply) item.append(node('p','Yanıtlanan: '+snippet(m.reply),'bridge-answer'))
    if (m.answer) item.append(node('p','Yanıt: '+snippet(m.answer),'bridge-answer'))
    timeline.append(item)
  }
  target.append(timeline)
}
async function bridgeCall(action,args={}) {
  if (!ticket || bridgeBusy) return
  const current=ticket
  ++bridgeRevision
  bridgeBusy=true
  el('bridgeSync').disabled=true
  el('bridgeForm').querySelector('button').disabled=true
  el('bridgeError').hidden=true
  try {
    const result=await rpc('tools/call',{name:'crew_bridge',arguments:{ticket:current,action,...args}})
    if (ticket!==current) return
    if (result?.isError || !result?._meta?.crew) throw new Error('bridge')
    bridgeData=action.startsWith('auto') ? {...bridgeData,...result._meta.crew} : {...(bridgeData?.auto ? {auto:bridgeData.auto} : {}),...result._meta.crew,synced:['sync','send','reply'].includes(action)}
    if (action==='send') el('bridgeText').value=''
    if (action==='autoSend' || action==='autoReply') {const key=action==='autoSend'?'send:'+args.key:'reply:'+args.key+':'+args.id;for(const input of el('bridgeContent').querySelectorAll('input[data-draft-key]')) if(input.dataset.draftKey===key) input.value=''}
    if (page==='bridge') renderBridge()
  } catch {
    if (ticket===current) {
      el('bridgeError').textContent=['send','reply','autoSend','autoReply'].includes(action) ? 'Sonuç doğrulanamadı. Yeniden göndermeden önce Eşitle’ye bas.' : 'İşlem tamamlanamadı. Bilgileri ve bağlantıyı kontrol edip tekrar dene.'
      el('bridgeError').hidden=false
      if (!bridgeData) el('bridgeContent').replaceChildren()
    }
  } finally {
    if (ticket===current) {
      bridgeBusy=false
      el('bridgeSync').disabled=false
      el('bridgeForm').querySelector('button').disabled=false
    }
  }
}
el('bridgeSync').onclick=()=>bridgeCall('sync')
el('bridgeForm').onsubmit=e=>{e.preventDefault();const text=el('bridgeText').value.trim();if(text) bridgeCall('send',{text})}

let limits, fetching, nextRead=0, nextReset=Infinity
function meter(w) {
  const row=node('div','','meter'+(w.remaining<=15?' low':''))
  const title=w.minutes===10080?'Haftalık':w.minutes===1440?'Günlük':w.minutes?
    (w.minutes%60===0 ? w.minutes/60+' saatlik' : w.minutes+' dakikalık') :
    w.key==='primary'?'Birincil':'İkincil'
  row.append(node('strong',(w.name==='Codex'?'':w.name+' · ')+title))
  if (w.reset && w.reset<=Date.now()) {
    row.append(node('small','Yeni dönem verisi bekleniyor.'))
    return row
  }
  const track=node('div','','track'),fill=node('div','','fill')
  fill.style.width=w.remaining+'%'
  track.append(fill)
  row.append(node('b','%'+number(w.remaining)),track)
  if (w.reset) row.append(node('small','Yenilenme · '+stamp(w.reset)))
  return row
}
function renderLimits() {
  const items=limits?.windows || []
  nextReset=Math.min(...items.map(w=>w.reset).filter(t=>t>Date.now()))
  for (const target of [el('limits'),el('windows')]) {
    const visible=target.id==='limits'?items.slice(0,2):items
    target.replaceChildren(...visible.map(meter))
    if (!items.length || limits?.unavailable) {
      const note=items.length?'Son kayıt gösteriliyor.':!limits?'Limitler alınıyor…':
        limits.unavailable?'Limitler alınamadı. Codex oturumunu kontrol et.':'Hesap için limit bilgisi bildirilmedi.'
      target.append(node('p',note,'notice'))
    }
  }
  el('stamp').textContent=limits?.updated?'Son güncelleme · '+stamp(limits.updated):''
}
async function refreshLimits(refresh=false) {
  if (!ticket || fetching || document.hidden || (!refresh && Date.now()<nextRead)) return
  const current=ticket
  fetching=current
  el('refresh').disabled=true
  el('refresh').setAttribute('aria-busy','true')
  try {
    const result=await rpc('tools/call',{name:'crew_limits',arguments:{ticket,refresh}})
    if (ticket!==current) return
    if (!result?._meta?.crew) throw new Error('limits')
    limits=result._meta.crew
  } catch {
    if (ticket===current) limits={...limits,unavailable:true}
  } finally {
    if (fetching===current) {
      fetching=null
      nextRead=Date.now()+120000
      el('refresh').disabled=false
      el('refresh').removeAttribute('aria-busy')
      renderLimits()
    }
  }
}
el('refresh').onclick=()=>refreshLimits(true)
function reset() {
  ++generation
  data=ticket=limits=fetching=bridgeData=null
  bridgeBusy=false
  el('bridgeText').value=''
  el('bridgeContent').replaceChildren()
  el('bridgeError').hidden=true
  nextRead=0
  delete el('routeTable').dataset.mode
  el('live').hidden=true
  el('pair').hidden=false
  for (const key of ['summary','session','subtitle','agents','allAgents','detail','chat','windows','limits','totals','stamp','routeTable','mascot']) el(key).replaceChildren()
  el('code').value=''
  show('home')
  error()
  el('code').focus()
}
async function invoke(name,args={}) {
  const poll=name==='crew_snapshot'
  if (busy || (poll && polling)) return
  const controls=document.querySelectorAll('#modes button,#prefs button,#prefs input,#connect,#code')
  if (poll) polling=true
  else {
    ++generation
    busy=true
    for (const control of controls) control.disabled=true
  }
  const run=generation
  try {
    const result=await rpc('tools/call',{name,arguments:ticket?{ticket,...args}:args})
    if (run!==generation) return
    if (result?.isError || !result?._meta?.crew) {
      if (name==='crew_current') return
      if (ticket) {reset();error('Bağlantı kapandı. Yeni kodla tekrar bağlan.')}
      else error('Kod geçersiz veya süresi doldu. Yeni bir kod iste.')
      return
    }
    const {ticket:newTicket,...snapshot}=result._meta.crew
    const changed=!poll || JSON.stringify(snapshot)!==JSON.stringify(data)
    data=snapshot
    if (newTicket) {
      if (ticket!==newTicket) {
        bridgeData=null
        bridgeBusy=false
        el('bridgeText').value=''
        el('bridgeContent').replaceChildren()
        el('bridgeError').hidden=true
      }
      ticket=newTicket
      el('code').value=''
      el('live').hidden=false
      el('pair').hidden=true
      renderLimits()
      show('home')
      refreshLimits()
    } else if (changed) render()
    error()
  } catch {
    if (run===generation) {
      if (data) render()
      error('Veriler yenilenemedi. Bağlantıyı kontrol et.')
    }
  } finally {
    if (poll) polling=false
    else {
      busy=false
      for (const control of controls) control.disabled=false
    }
  }
}
el('pair').onsubmit=e=>{e.preventDefault();invoke('crew_connect',{code:el('code').value.trim().toUpperCase()})}
for (const b of document.querySelectorAll('[data-mode]')) b.onclick=()=>invoke('crew_mode',{mode:b.dataset.mode})
for (const key of ['theme','appearance']) {
  for (const b of document.querySelectorAll('button[data-'+key+']'))
    b.onclick=()=>invoke('crew_display',{[key]:b.dataset[key]})
}
for (const key of switches) el(key).onchange=()=>invoke('crew_display',{[key]:el(key).checked})
el('disconnect').onclick=reset
function poll() {
  if (!ticket || document.hidden) return
  invoke('crew_snapshot')
  refreshLimits()
}
document.addEventListener('visibilitychange',poll)
setInterval(poll,4000)
setInterval(()=>{
  if (!ticket || document.hidden) return
  for (const t of document.querySelectorAll('[data-started]')) t.textContent=elapsed({started:Number(t.dataset.started)})
  if (Date.now()>=nextReset) {
    renderLimits()
    refreshLimits(true)
  }
},1000)
init()

// The server watcher handles LAN and remote sync. Reading local state must
// never lock the composer or overwrite a newer manual action.
async function refreshInbox() {
  if (document.hidden || !ticket || page!=='bridge' || !bridgeData?.auto?.started || bridgeBusy || bridgeReading) return
  const current=ticket, revision=bridgeRevision
  bridgeReading=true
  try {
    const reply=await rpc('tools/call',{name:'crew_bridge',arguments:{ticket:current,action:'status'}})
    const auto=reply?._meta?.crew?.auto
    if (!auto || page!=='bridge' || ticket!==current || revision!==bridgeRevision || bridgeBusy) return
    const visible=a=>JSON.stringify([a.started,a.github,a.offline,a.messages,a.peers?.map(({lastSeen,...peer})=>peer)])
    if (visible(auto)===visible(bridgeData.auto)) return
    const target=el('bridgeContent'), old=target.firstElementChild
    const next=node('div')
    renderAutoBridge(next,auto)
    const fresh=next.firstElementChild
    // Keep the original forms, selection and unsent text when new messages arrive.
    const focus=document.activeElement
    const drafts=new Map([...old.querySelectorAll('input[data-draft-key]')].map(i=>[i.dataset.draftKey,i]))
    for (const input of fresh.querySelectorAll('input[data-draft-key]')) {
      const prior=drafts.get(input.dataset.draftKey)
      if (prior) input.form.replaceWith(prior.form)
    }
    const consent=old.querySelector('input[type=checkbox]')
    if(consent && fresh.querySelector('input[type=checkbox]')) fresh.querySelector('input[type=checkbox]').checked=consent.checked
    old.replaceWith(fresh)
    bridgeData.auto=auto
    if (fresh.contains(focus)) focus.focus({preventScroll:true})
  } catch { /* Retry on the next local read. Manual actions report their own errors. */ }
  finally { bridgeReading=false }
}
setInterval(refreshInbox,3000)
document.addEventListener('visibilitychange',refreshInbox)
