import test from 'node:test'
import assert from 'node:assert/strict'
import { windows, makeReader } from '../../codex/limits.mjs'

test('a weekly-only allowance works in either slot without inventing a five-hour quota',()=>{
  for(const key of ['primary','secondary']){
    const codex={planType:'pro',primary:null,secondary:null,[key]:{usedPercent:52,windowDurationMins:10080}}
    assert.deepEqual(windows({rateLimitsByLimitId:{codex}}).windows,[
      {name:'Codex',key,minutes:10080,remaining:48,reset:null},
    ])
  }
})

test('limit windows expose remaining quota and local reset timestamps only', () => {
  const codex={limitId:'codex',primary:{usedPercent:25,windowDurationMins:300,resetsAt:5000},
    secondary:{usedPercent:101,windowDurationMins:10080},credits:{balance:'private'}}
  const other={limitName:'Review',primary:{usedPercent:0},secondary:{usedPercent:-1}}
  const result=windows({rateLimits:codex,rateLimitsByLimitId:{codex,other},email:'private'},123)
  assert.deepEqual(result,{updated:123,windows:[
    {name:'Codex',key:'primary',remaining:75,minutes:300,reset:5000000},
    {name:'Codex',key:'secondary',remaining:0,minutes:10080,reset:null},
    {name:'Review',key:'primary',remaining:100,minutes:null,reset:null},
  ]})
  assert.equal(windows({rateLimits:codex}).windows.length,2)
  assert.deepEqual(windows({}).windows,[])
})

test('limit requests coalesce, throttle manual refresh and mark old readings when unavailable',async()=>{
  let time=0, n=0
  const read=makeReader(async()=>{
    if (++n===3) throw Error('offline')
    return {updated:time,windows:[]}
  },()=>time)
  await Promise.all([read(),read(true),read()])
  assert.equal(n,1)
  time=14999
  assert.equal((await read(true)).updated,0)
  time=15000
  assert.equal((await read()).updated,0)
  assert.equal((await read(true)).updated,time)
  time+=120000
  assert.deepEqual(await read(),{updated:15000,windows:[],unavailable:true})
  assert.equal(n,3)
  time+=120000
  assert.equal((await read()).unavailable,false)
})
