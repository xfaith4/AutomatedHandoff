// Pure synthetic event replay. No transport, filesystem, credentials or execution.
import { pathToFileURL } from 'node:url'

const uuid = s => typeof s==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s)
function check(ok) {
  if (!ok) throw Error('Invalid simulation event')
}

export function replay(events,now) {
  check(Array.isArray(events) && events.length<=10000 && Number.isSafeInteger(now) && now>=0)
  const jobs=new Map(), seen=new Map()
  let last=0,online=false,duplicates=0
  function advance(time) {
    for (const job of jobs.values()) {
      if (job.status==='queued' && job.expiresAt<=time) job.status='expired'
      if (job.status==='claimed' && job.expiresAt<=time) job.status='owner-review'
    }
  }
  for (const e of events) {
    check(e && typeof e==='object' && uuid(e.eventId) && Number.isSafeInteger(e.at) && e.at>=0 && e.at<=now)
    const {eventId,at,type,id}=e
    const link=type==='online'||type==='offline'
    const fields=['eventId','at','type']
    if (!link) fields.push('id')
    if (type==='request') fields.push('expiresAt')
    if (type==='result') fields.push('status')
    check(Object.keys(e).length===fields.length && fields.every(k=>Object.hasOwn(e,k)))
    check(link || uuid(id))
    check(link || ['request','claim','cancel','result'].includes(type))
    if (type==='result') check(['completed','failed'].includes(e.status))
    if (type==='request') check(Number.isSafeInteger(e.expiresAt) && e.expiresAt>at && e.expiresAt-at<=900000)
    const payload=JSON.stringify(fields.map(k=>e[k]))
    if (seen.has(eventId)) {
      check(seen.get(eventId)===payload)
      duplicates++
      continue
    }
    check(at>=last)
    last=at
    seen.set(eventId,payload)
    advance(at)
    if (link) {
      online=type==='online'
      if (!online) for (const job of jobs.values()) {
        if (job.status==='claimed') job.status='owner-review'
      }
      continue
    }
    const job=jobs.get(id)
    if (type==='request') {
      if (job) {
        check(job.expiresAt===e.expiresAt && job.issuedAt===at)
        duplicates++
      } else jobs.set(id,{id,issuedAt:at,expiresAt:e.expiresAt,status:'queued'})
      continue
    }
    check(job)
    if (type==='claim') {
      check(online && job.status==='queued')
      job.status='claimed'
    } else if (type==='cancel') {
      if (job.status==='queued') job.status='cancelled'
      else if (job.status==='claimed') job.status='owner-review'
    } else {
      if (job.status==='owner-review') continue
      if (job.status===e.status) { duplicates++; continue }
      if (['completed','failed'].includes(job.status)) job.status='owner-review'
      else {
        check(online && job.status==='claimed')
        job.status=e.status
      }
    }
  }
  advance(now)
  const counts={}
  const items=Array.from(jobs.values(),({id,status,expiresAt})=>{
    counts[status]=(counts[status]??0)+1
    return {id,status,expiresAt}
  })
  return {version:1,mode:'simulation',remoteIntake:false,dispatchAllowed:false,
    online,asOf:now,duplicates,counts,items}
}

export function scenario() {
  const key=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
  const a=key(101),b=key(102),c=key(103)
  const event=(n,type,data={})=>({eventId:key(n),at:n*1000,type,...data})
  const first=event(1,'request',{id:a,expiresAt:60000})
  return [first,event(2,'request',{id:b,expiresAt:3500}),event(3,'online'),
    event(4,'claim',{id:a}),event(5,'offline'),first,event(6,'online'),
    event(7,'request',{id:c,expiresAt:60000}),event(8,'claim',{id:c}),
    event(9,'result',{id:c,status:'completed'})]
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(replay(scenario(),10000),null,2))
