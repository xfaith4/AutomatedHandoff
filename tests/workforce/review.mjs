// Planning experiment only. No shell, repository access or worker dispatch.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

function requireThat(ok, reason) {
  if (!ok) throw Error(reason)
}

function fields(value, names) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every(k => Object.hasOwn(value,k)), 'Unexpected or missing fields')
}

const label = x => typeof x === 'string' && x.trim().length > 0
function list(a, emptyAllowed = false) {
  requireThat(Array.isArray(a) && (emptyAllowed || a.length) &&
    a.every(label) && new Set(a).size === a.length, 'Expected unique nonblank strings')
}

function canonical(path) {
  const parts = path.replaceAll('\\','/').split('/')
  for (const part of parts) {
    requireThat(/^[a-z0-9_. -]+$/i.test(part) && !/[ .]$/.test(part) &&
      !/^(con|prn|aux|nul|com\d|lpt\d|\.git)(\.|$)/i.test(part), 'Unsafe path ' + path)
  }
  return parts.join('/').toLowerCase()
}

export function review(plan, required, limit = 3) {
  fields(plan, ['feature','base','contract','mode','packages'])
  requireThat(plan.mode === 'plan' && label(plan.feature) && label(plan.contract) &&
    typeof plan.base === 'string' && /^[a-f0-9]{40}$/.test(plan.base), 'Invalid plan header')
  requireThat(Number.isSafeInteger(limit) && limit > 0, 'Invalid worker limit')
  list(required)
  requireThat(Array.isArray(plan.packages) && plan.packages.length, 'Missing packages')
  const jobs = new Map(), paths = new Map(), covered = new Set()
  for (const job of plan.packages) {
    fields(job,['id','role','dependsOn','writes','criteria','objective','check'])
    requireThat(label(job.id) && !jobs.has(job.id), 'Duplicate or invalid ID ' + job.id)
    requireThat(['engineer','integrator'].includes(job.role) &&
      label(job.objective) && label(job.check), 'Invalid assignment ' + job.id)
    list(job.dependsOn,true)
    list(job.writes)
    list(job.criteria)
    jobs.set(job.id,job)
    for (const criterion of job.criteria) {
      requireThat(required.includes(criterion), 'Unknown criterion ' + criterion)
      covered.add(criterion)
    }
    for (const path of job.writes) {
      const key = canonical(path)
      for (const [other,owner] of paths) {
        requireThat(key !== other && !key.startsWith(other+'/') && !other.startsWith(key+'/'),
          'Ownership conflict: ' + owner + ' and ' + job.id + ' at ' + path)
      }
      paths.set(key,job.id)
    }
  }
  for (const id of required) requireThat(covered.has(id), 'Uncovered criterion ' + id)
  const owners = plan.packages.filter(j => j.role === 'integrator')
  requireThat(owners.length === 1, 'Expected one integrator')
  for (const job of jobs.values()) {
    for (const id of job.dependsOn) requireThat(jobs.has(id), 'Missing dependency ' + id)
  }
  const remaining = new Set(jobs.keys()), waves = []
  while (remaining.size) {
    const ready = [...remaining].filter(id =>
      jobs.get(id).dependsOn.every(d => !remaining.has(d))).sort()
    requireThat(ready.length, 'Dependency cycle among ' + [...remaining].join(', '))
    requireThat(!ready.includes(owners[0].id) || remaining.size === 1,
      'Integrator must depend on all work, directly or transitively')
    const wave = ready.slice(0,limit)
    waves.push(wave)
    for (const id of wave) remaining.delete(id)
  }
  // In a DAG every node reaches a sink. Integration must be the only sink.
  const referenced = new Set(plan.packages.flatMap(j => j.dependsOn))
  for (const job of jobs.values()) {
    requireThat(job === owners[0] || referenced.has(job.id),
      'Integrator missing dependency on ' + job.id)
  }
  return { feature:plan.feature, contract:plan.contract, base:plan.base, mode:'plan',
    strategy:waves.some(w => w.length > 1) ? 'parallel' : 'serial', waves,
    assignments:waves.flat().map(id => jobs.get(id)) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [file,criteria,limit='3',...extra] = process.argv.slice(2)
    requireThat(file && criteria && !extra.length, 'Usage: node review.mjs plan.json A1,A2,A3 [limit]')
    console.log(JSON.stringify(review(JSON.parse(readFileSync(file,'utf8')),
      criteria.split(','),Number(limit)),null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
