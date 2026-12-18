// Synthetic fixture only. No intake, provider calls or worker dispatch.
import { createHash, randomUUID } from 'node:crypto'
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { replay, scenario } from './queue-simulation.mjs'

const digest = data=>createHash('sha256').update(data).digest('hex')
const stages=['start','recover','finish']
function check(ok) {
  if (!ok) throw Error('Invalid queue history, stage or receipt')
}

function load(dir,expected) {
  const stat=lstatSync(dir)
  check(stat.isDirectory() && !stat.isSymbolicLink())
  const entries=readdirSync(dir)
  const committed=entries.filter(name=>!/^pending-[a-f0-9-]{36}$/.test(name))
  check(committed.length<=stages.length)
  let previous=null, now=0
  const events=[]
  for (let i=0;i<committed.length;i++) {
    const path=join(dir,(i+1)+'.json')
    const info=lstatSync(path)
    check(info.isFile() && info.size<=65536)
    const raw=readFileSync(path)
    const record=JSON.parse(raw.toString('utf8'))
    check(record.version===1 && record.previous===previous && record.stage===stages[i] &&
      record.now>=now && Array.isArray(record.events))
    events.push(...record.events)
    now=record.now
    previous=digest(raw)
  }
  check(previous===expected)
  return {events,now,previous,index:committed.length}
}

export function simulate(action,dir,receipt) {
  check(action==='inspect'||stages.includes(action))
  if (action==='start') {
    check(receipt===undefined)
    mkdirSync(dir,{mode:0o700})
    receipt=null
  } else check(typeof receipt==='string' && /^[a-f0-9]{64}$/.test(receipt))
  const state=load(dir,receipt)
  if (action==='inspect') {
    return {stage:stages[state.index-1],receipt,snapshot:replay(state.events,state.now)}
  }
  check(stages[state.index]===action)
  const fixture=scenario()
  // A restarted process explicitly loses its connection before any redelivery.
  const [now,events]={
    start:[4000,fixture.slice(0,4)],
    recover:[5000,fixture.slice(4,5)],
    finish:[10000,fixture.slice(5)]
  }[action]
  const snapshot=replay([...state.events,...events],now)
  const raw=JSON.stringify({version:1,stage:action,previous:state.previous,now,events})+'\n'
  const pending=join(dir,'pending-'+randomUUID())
  writeFileSync(pending,raw,{mode:0o600,flag:'wx',flush:true})
  try {
    // Publish a complete record without replacing a competing writer's commit.
    linkSync(pending,join(dir,(state.index+1)+'.json'))
  } finally {
    unlinkSync(pending)
  }
  return {stage:action,receipt:digest(raw),snapshot}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const [action,dir,receipt,...extra]=process.argv.slice(2)
    check(dir && !extra.length)
    console.log(JSON.stringify(simulate(action,dir,receipt),null,2))
  } catch(error) {
    console.error(error.code || 'Invalid queue history, stage or receipt')
    process.exitCode=1
  }
}
