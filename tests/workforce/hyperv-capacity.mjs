import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function capacity(x) {
  const positive = ['logicalCpu','requested','memory','cpu','child','reserveMemory','reserveCpu','reserveDisk']
  for (const field of [...positive,'freeMemoryGiB','freeDiskGiB','assignedCpu','base']) {
    if (!Number.isSafeInteger(x[field]) || x[field] < (positive.includes(field)?1:0))
      throw Error('Invalid inventory field: '+field)
  }
  if (!Array.isArray(x.issues) || !/^[A-Z]$/.test(x.drive)) throw Error('Invalid host inventory')
  const slots = (available,perWorker)=>Math.max(0,Math.floor(available/perWorker))
  const limits = {
    memory:slots(x.freeMemoryGiB-x.reserveMemory,x.memory),
    cpu:slots(x.logicalCpu-x.assignedCpu-x.reserveCpu,x.cpu),
    disk:slots(x.freeDiskGiB-x.base-x.reserveDisk,x.child)
  }
  const estimate = Math.min(x.requested,...Object.values(limits))
  const status = x.issues.length || estimate===0 ? 'blocked' :
    estimate<x.requested ? 'reduced' : 'fits-estimate'
  return {schemaVersion:1,provider:'hyper-v',mode:'assessment',dispatchAllowed:false,
    status,estimatedWorkers:x.issues.length?0:estimate,limits,
    belowRequest:Object.keys(limits).filter(k=>limits[k]<x.requested),
    inventory:x,design:{generation:2,networkAdapters:0,transport:'PowerShell Direct',
      disk:'per-worker differencing VHDX',guestValidated:false}}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const input=readFileSync(0,'utf8').replace(/^\uFEFF/,'')
    console.log(JSON.stringify(capacity(JSON.parse(input)),null,2))
  } catch {
    console.error('Missing or invalid Hyper-V inventory')
    process.exitCode=1
  }
}
