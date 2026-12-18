import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const text = x => typeof x === 'string' && x.trim().length > 0
const object = x => x && typeof x === 'object' && !Array.isArray(x)
const labels = a => Array.isArray(a) && a.length > 0 && a.every(text)

// Inspect saved output without importing the provider or running any checks.
export function trace(input) {
  const report = input?.review ?? input
  if (!labels(report?.holds) && !labels(report?.blueprint?.holds)) throw Error('Missing review holds')
  const cost = input?.estimatedUsd
  const meta = {mode:'inspection-only',estimatedUsd:Number.isFinite(cost) && cost>=0 ? cost : null}
  if (report.mode === 'blocked' && labels(report.holds))
    return {...meta,status:'blocked',holds:report.holds,rows:[]}
  const b = report.blueprint
  if (report.mode !== 'review-only' || !labels(b?.holds) || !object(report.criteria) ||
      !labels(b.required) || !Array.isArray(b.components) || !b.components.length ||
      !text(b.feature) || !text(b.contract) || !text(b.base))
    throw Error('Expected a held Architect review')
  const ids = Object.keys(report.criteria)
  if (!ids.length || ids.length !== b.required.length ||
      ids.some(id=>!b.required.includes(id) || !text(report.criteria[id])))
    throw Error('Inconsistent criterion list')
  const rows = []
  const gaps = []
  for (const c of b.components) {
    if (!text(c?.id) || !object(c.proof) || !labels(c.files) ||
        Object.keys(c.proof).some(id=>!ids.includes(id))) throw Error('Malformed component or unknown criterion')
  }
  for (const id of ids) {
    const owners = b.components.filter(c=>Object.hasOwn(c.proof,id))
    if (!owners.length) gaps.push({id,missing:['proof owner']})
    for (const c of owners) {
      const evidence = {interface:c.interface,fixture:c.fixtures?.[id],consumer:c.consumer,
        adverseCase:c.failureCase,verification:c.proof[id]}
      const missing = Object.keys(evidence).filter(k=>!text(evidence[k]))
      if (text(evidence.verification) &&
          evidence.verification.trim().toLowerCase() === report.criteria[id].trim().toLowerCase())
        missing.push('independent verification step')
      if (missing.length) gaps.push({id,component:c.id,missing})
      rows.push({id,expected:report.criteria[id],component:c.id,files:c.files,
        ...Object.fromEntries(Object.entries(evidence).map(([k,v])=>[k,text(v)?v:null]))})
    }
  }
  return {...meta,status:gaps.length?'evidence-gaps':'owner-review',feature:b.feature,
    base:b.base,contract:b.contract,fingerprint:report.fingerprint,holds:b.holds,gaps,rows}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [file,...extra] = process.argv.slice(2)
    if (!file || extra.length) throw Error('Usage: node trace.mjs <saved-review.json>')
    const raw = readFileSync(file,'utf8').replace(/^\uFEFF/,'')
    console.log(JSON.stringify(trace(JSON.parse(raw)),null,2))
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid review JSON' : error.message)
    process.exitCode = 1
  }
}
