import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { simulate } from './queue-store.mjs'
import { scenario, replay } from './queue-simulation.mjs'

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'offline replay '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return join(dir,'journal')
}
test('separate processes restore claims, expire pending work and deduplicate',t=>{
  const dir=fixture(t)
  const run=(action,...args)=>{
    const r=spawnSync(process.execPath,[fileURLToPath(new URL('./queue-store.mjs',import.meta.url)),action,dir,...args],{encoding:'utf8'})
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  const a=run('start')
  assert.equal(a.snapshot.counts.claimed,1)
  const b=run('recover',a.receipt)
  assert.equal(b.snapshot.counts['owner-review'],1)
  assert.equal(b.snapshot.online,false)
  const c=run('finish',b.receipt)
  assert.deepEqual(c.snapshot,replay(scenario(),10000))
  assert.deepEqual(run('inspect',c.receipt),c)
})
test('interrupted pending write is never replayed',t=>{
  const dir=fixture(t)
  const a=simulate('start',dir)
  const path=join(dir,'pending-00000000-0000-4000-8000-000000000000')
  writeFileSync(path,'{"partial"')
  assert.deepEqual(simulate('inspect',dir,a.receipt),a)
  simulate('recover',dir,a.receipt)
  assert.equal(readFileSync(path,'utf8'),'{"partial"')
})
test('reject stale receipts and out-of-order stages without writes',t=>{
  const dir=fixture(t)
  const a=simulate('start',dir)
  assert.throws(()=>simulate('start',dir))
  assert.throws(()=>simulate('finish',dir,a.receipt))
  simulate('recover',dir,a.receipt)
  assert.throws(()=>simulate('recover',dir,a.receipt))
  assert.deepEqual(readdirSync(dir).sort(),['1.json','2.json'])
})
for (const mode of ['altered','truncated','missing','rollback']) test(mode+' record stops recovery',t=>{
  const dir=fixture(t)
  const a=simulate('start',dir)
  const b=simulate('recover',dir,a.receipt)
  const first=join(dir,'1.json')
  if (mode==='altered') writeFileSync(first,readFileSync(first,'utf8')+' ')
  if (mode==='truncated') writeFileSync(first,'{')
  if (mode==='missing') rmSync(first)
  if (mode==='rollback') rmSync(join(dir,'2.json'))
  assert.throws(()=>simulate('finish',dir,b.receipt))
  assert(!readdirSync(dir).includes('3.json'))
})

test('concurrent recovery has one winner',async t=>{
  const dir=fixture(t)
  const a=simulate('start',dir)
  const run=()=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./queue-store.mjs',import.meta.url)),'recover',dir,a.receipt])
    let out=''
    child.stdout.on('data',chunk=>out+=chunk)
    child.stderr.resume()
    child.on('error',reject)
    child.on('close',code=>resolve({code,out}))
  })
  const results=await Promise.all([run(),run()])
  assert.deepEqual(results.map(r=>r.code).sort(),[0,1])
  const winner=JSON.parse(results.find(r=>r.code===0).out)
  assert.deepEqual(simulate('inspect',dir,winner.receipt),winner)
})
