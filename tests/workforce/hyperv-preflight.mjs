import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { capacity } from './hyperv-capacity.mjs'

export function preflight({inventory,parent,expectedHash,drive}) {
  const assessment=capacity(inventory)
  if (inventory.drive!==drive || inventory.requested!==1 || assessment.estimatedWorkers!==1)
    throw Error('Insufficient or mismatched one-worker host assessment')
  if (parent.format!=='VHDX' || !['Dynamic','Fixed'].includes(parent.type) ||
      parent.attached!==false || parent.readOnly!==true || parent.hasParent!==false)
    throw Error('Require an offline read-only standalone VHDX')
  if (typeof expectedHash!=='string' || !/^[a-f0-9]{64}$/i.test(expectedHash) ||
      parent.hash!==expectedHash.toLowerCase()) throw Error('Untrusted parent digest')
  if (!Number.isSafeInteger(parent.size) || parent.size<=0 ||
      inventory.child<Math.ceil(parent.size/2**30)) throw Error('Reserve full virtual disk capacity')
  return {provider:'hyper-v',generation:2,networkAdapters:0,bootAllowed:false,
    dispatchAllowed:false,guestValidated:false,parentHash:parent.hash,
    memoryGiB:inventory.memory,cpu:inventory.cpu,reservedChildGiB:inventory.child}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(preflight(JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))))) }
  catch(error) { console.error(error.message); process.exitCode=1 }
}
