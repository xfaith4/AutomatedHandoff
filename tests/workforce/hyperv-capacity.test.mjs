import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { capacity } from './hyperv-capacity.mjs'

const sample={drive:'C',issues:[],logicalCpu:8,assignedCpu:0,requested:3,memory:4,cpu:2,
  child:32,base:64,reserveMemory:8,reserveCpu:2,reserveDisk:40,freeMemoryGiB:20,freeDiskGiB:200}
test('exact fit never grants dispatch',()=>{
  const r=capacity(sample)
  assert.equal(r.estimatedWorkers,3)
  assert.equal(r.dispatchAllowed,false)
  assert.equal(r.design.networkAdapters,0)
  assert.equal(r.design.guestValidated,false)
})
for(const [key,values,n] of [
  ['memory',{freeMemoryGiB:15},1],['cpu',{assignedCpu:2},2],
  ['disk',{freeDiskGiB:167},1],['disk',{freeDiskGiB:30},0]
]) test(key+' bound '+n,()=>{
  const r=capacity({...sample,...values})
  assert.equal(r.estimatedWorkers,n)
  assert.deepEqual(r.belowRequest,[key])
  assert.equal(r.status,n?'reduced':'blocked')
})
test('existing base on another volume and request cap',()=>{
  assert.equal(capacity({...sample,freeDiskGiB:136,base:0,requested:2}).estimatedWorkers,2)
})
test('failed inventory blocks otherwise sufficient capacity',()=>{
  assert.equal(capacity({...sample,issues:['hyperv-inventory-failed']}).estimatedWorkers,0)
})
test('missing and invalid data reject',()=>{
  for(const fields of [{memory:0},{freeDiskGiB:null},{assignedCpu:-1},{issues:undefined}])
    assert.throws(()=>capacity({...sample,...fields}))
})
test('CLI accepts PowerShell-style piped JSON',()=>{
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('./hyperv-capacity.mjs',import.meta.url))],
    {input:JSON.stringify(sample)+'\r\n',encoding:'utf8'})
  assert.equal(r.status,0)
  assert.deepEqual(JSON.parse(r.stdout),capacity(sample))
})
