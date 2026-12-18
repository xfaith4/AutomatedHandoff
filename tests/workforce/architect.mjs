import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { draft } from './draft.mjs'
import { plan } from './plan.mjs'

function check(condition, message) {
  if (!condition) throw Error(message)
}

const text = value => typeof value === 'string' && value.trim().length > 0
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function brief(evidence, criteria) {
  check(evidence.mode === 'draft' && /^[a-f0-9]{40}$/.test(evidence.base),'Expected pinned draft')
  check(criteria && !Array.isArray(criteria) && typeof criteria === 'object' &&
    Object.keys(criteria).length && Object.entries(criteria).every(([id,value]) =>
      /^[A-Z][A-Z0-9_-]*$/.test(id) && text(value)), 'Supply independent acceptance criteria')
  const instructions = readFileSync(new URL('./architect.md',import.meta.url),'utf8').trim()
  return {instructions, fingerprint:hash([instructions,evidence,criteria]), evidence, criteria}
}

export function evaluate(request, answer) {
  const {evidence,criteria,fingerprint} = request
  check(answer.fingerprint === fingerprint, 'Stale or mismatched brief')
  if (answer.status === 'blocked') {
    check(Array.isArray(answer.questions) && answer.questions.length && answer.questions.every(text),
      'Explain the blocker')
    return {mode:'blocked',holds:[...evidence.holds,...answer.questions]}
  }
  check(answer.status === 'proposed' && text(answer.contract) && text(answer.rationale),
    'Expected proposed contract and rationale')
  const {components,integration,contract} = answer
  check(Array.isArray(components) && components.length, 'Missing components')
  const candidates = new Set(evidence.candidates.map(c=>c.file))
  const verification = new Set(evidence.verification.flatMap(r=>r.matches))
  const seen = new Set()
  for (const c of components) {
    check(text(c.interface) && text(c.failureCase), 'Missing interface or adverse case')
    check(Array.isArray(c.files) && c.files.length, 'Missing ownership')
    for (const file of c.files) {
      check(candidates.has(file) || verification.has(file), 'Unsupported path: '+file)
      check(!seen.has(file), 'Multiple owners: '+file)
      seen.add(file)
    }
  }
  check([...seen].some(file=>candidates.has(file)), 'No implementation evidence')
  const proposed = {feature:evidence.feature,base:evidence.base,contract,
    required:Object.keys(criteria),integration,components}
  // Simulate only. The returned blueprint always retains the original holds.
  const preview = plan({...proposed,holds:[]})
  return {mode:'review-only', fingerprint, rationale:answer.rationale, criteria,
    blueprint:{...proposed,holds:[...evidence.holds,'Owner review of Architect proposal required']},
    simulation:{strategy:preview.review.strategy,waves:preview.review.waves}}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [cwd,id,criteriaFile,response,...extra] = process.argv.slice(2)
    check(cwd && id && criteriaFile && !extra.length,
      'Usage: node architect.mjs <repo> <ID> criteria.json [answer.json]')
    const read = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
    const request = brief(draft(cwd,id),read(criteriaFile))
    console.log(JSON.stringify(response ? evaluate(request,read(response)) : request,null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
