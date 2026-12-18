import test from 'node:test'
import assert from 'node:assert/strict'
import { preflight } from './hyperv-preflight.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const sample={drive:'F',expectedHash:'a'.repeat(64),
  inventory:{drive:'F',issues:[],logicalCpu:8,assignedCpu:0,requested:1,memory:4,cpu:2,
    child:64,base:0,reserveMemory:8,reserveCpu:2,reserveDisk:40,freeMemoryGiB:12,freeDiskGiB:104},
  parent:{size:64*2**30,format:'VHDX',type:'Dynamic',hash:'a'.repeat(64),
    readOnly:true,attached:false,hasParent:false}}
test('PowerShell input round trip, stopped and no adapters',()=>{
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('hyperv-preflight.mjs',import.meta.url))],
    {input:JSON.stringify(sample)+'\r\n',encoding:'utf8'})
  assert.equal(r.status,0)
  const plan=JSON.parse(r.stdout)
  assert.equal(plan.networkAdapters,0)
  assert.equal(plan.bootAllowed,false)
  assert.equal(plan.dispatchAllowed,false)
  assert.equal(plan.guestValidated,false)
})
for (const [key,value] of Object.entries({format:'VHD',type:'Differencing',hash:'b'.repeat(64),
  readOnly:false,attached:true,hasParent:true,size:64*2**30+1})) {
  test('reject parent '+key,()=>assert.throws(()=>preflight({...sample,parent:{...sample.parent,[key]:value}})))
}
for (const [key,value] of Object.entries({requested:2,freeMemoryGiB:11,freeDiskGiB:103,issues:['vmms-unavailable'],drive:'C'})) {
  test('reject host '+key,()=>assert.throws(()=>preflight({...sample,inventory:{...sample.inventory,[key]:value}})))
}
