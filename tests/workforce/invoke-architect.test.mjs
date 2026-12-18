import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { invoke } from './invoke-architect.mjs'
import { brief } from './architect.mjs'

const options = {budget:1,seconds:5}
const b = JSON.parse(readFileSync(new URL('blueprint.json',import.meta.url)))
const build = () => brief({mode:'draft',feature:b.feature,base:'a'.repeat(40),
  candidates:b.components.map(c=>({file:c.files[0]})),verification:b.components.map(c=>({matches:c.files.slice(1)})),
  holds:['Review required']},{A1:'Dates',A2:'Coverage',A3:'Compose'})
const answer = {status:'proposed',fingerprint:build().fingerprint,contract:b.contract,
  rationale:'Frozen fixtures',integration:b.integration,
  components:b.components.map(c=>({...c,interface:c.behavior,failureCase:'Missing evidence'}))}
const result = overrides => ({status:0,stdout:JSON.stringify({type:'result',subtype:'success',
  is_error:false,total_cost_usd:0.02,result:JSON.stringify(answer),...overrides})})

test('one invocation with bounded flags and held preview',()=>{
  let dir, calls=0
  const report=invoke(build,options,(cmd,args,opts)=>{
    calls++
    dir=opts.cwd
    assert.equal(cmd,'claude')
    assert.equal(opts.shell,false)
    assert.equal(opts.timeout,5000)
    assert.deepEqual(JSON.parse(opts.input),build())
    for (const [flag,value] of [['--tools',''],['--max-turns','1'],['--max-budget-usd','1']]) {
      assert.ok(args.includes(flag))
      assert.equal(args[args.indexOf(flag)+1],value)
    }
    assert.ok(args.includes('--strict-mcp-config'))
    return result()
  })
  assert.equal(calls,1)
  assert.equal(existsSync(dir),false)
  assert.equal(report.estimatedUsd,0.02)
  assert.ok(report.review.blueprint.holds.includes('Review required'))
})
test('real child receives stdin and returns a blocker',()=>{
  const report=invoke(build,options,(_,args,opts)=>spawnSync(process.execPath,['-e',`
    const {fingerprint}=JSON.parse(require('fs').readFileSync(0,'utf8'))
    console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,total_cost_usd:0,
      result:JSON.stringify({fingerprint,status:'blocked',questions:['Confirm scope']})}))
  `],opts))
  assert.equal(report.review.mode,'blocked')
})
test('real child times out',()=>{
  assert.throws(()=>invoke(build,{...options,seconds:1},(_,args,opts)=>
    spawnSync(process.execPath,['-e','setTimeout(()=>{},30000)'],opts)),/ETIMEDOUT/)
})
test('stale evidence invalidates reply',()=>{
  let n=0
  assert.throws(()=>invoke(()=>n++ ? {...build(),fingerprint:'other'} : build(),options,()=>result()),/changed/)
})
for (const [name,child,pattern] of [
  ['missing CLI',{error:{code:'ENOENT'}},/ENOENT/],
  ['exit',{status:1},/unsuccessfully/],
  ['broken envelope',{status:0,stdout:'garbage'},/envelope/],
  ['broken answer',result({result:'garbage'}),/response/],
  ['over budget',result({total_cost_usd:2}),/budget exceeded/],
  ['unknown cost',result({total_cost_usd:null}),/cost/],
  ['error flag',result({is_error:true}),/Unsuccessful/],
  ['turn limit',result({subtype:'error_max_turns'}),/Unsuccessful/],
  ['invalid proposal',result({result:'{}'}),/Stale/]
]) test(name,()=>assert.throws(()=>invoke(build,options,()=>child),pattern))
test('reject unsafe limits before launch',()=>{
  for (const values of [{budget:0},{seconds:0},{budget:Infinity},{seconds:1.5}])
    assert.throws(()=>invoke(build,{...options,...values},()=>assert.fail()),/Budget|Timeout/)
})
