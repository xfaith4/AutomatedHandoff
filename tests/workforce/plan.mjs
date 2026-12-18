import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { review } from './review.mjs'

function expect(ok, message) {
  if (!ok) throw Error(message)
}

const text = value => typeof value === 'string' && value.trim().length > 0
const pathKey = path => path.replaceAll('\\','/').toLowerCase()
const compare = (a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0

export function plan(blueprint, limit = 3) {
  const { feature, base, contract, integration, components, required, holds } = blueprint
  expect(Array.isArray(holds) && !holds.length, 'Resolve blueprint holds before planning')
  expect(Array.isArray(components) && components.length, 'Missing components')
  const providers = new Map(), owners = new Map(), groups = new Map()
  const sorted = [...components].sort(compare)
  for (const c of sorted) {
    expect(text(c.id) && /^[a-z][a-z0-9-]*$/.test(c.id) && !groups.has(c.id), 'Invalid or duplicate component')
    expect(text(c.provides) && !providers.has(c.provides), 'Ambiguous provider')
    expect(Array.isArray(c.files) && c.files.length && c.files.every(text), 'Missing files')
    expect(Array.isArray(c.consumes) && c.consumes.every(text), 'Missing inputs')
    expect(text(c.behavior) && c.proof && typeof c.proof === 'object' && !Array.isArray(c.proof)
      && Object.keys(c.proof).length && Object.values(c.proof).every(text), 'Missing behavior or proof')
    providers.set(c.provides,c.id)
    groups.set(c.id,c.id)
  }
  expect(groups.has(integration), 'Missing integration component')

  // A shared file must not hide a circular input contract.
  const pending = new Set(groups.keys())
  while (pending.size) {
    const before = pending.size
    for (const c of sorted) {
      if (c.consumes.every(input => !pending.has(providers.get(input)))) pending.delete(c.id)
    }
    expect(pending.size < before, 'Component cycle')
  }

  // Collapse overlapping file sets transitively. Shared wiring stays reserved.
  const decisions = []
  for (const c of sorted) {
    for (const file of c.files) {
      const key = pathKey(file)
      const other = owners.get(key)
      owners.set(key,c.id)
      if (!other || groups.get(other) === groups.get(c.id)) continue
      expect(other !== integration && c.id !== integration, 'Reserved integration path: ' + file)
      const [keep,drop] = [groups.get(other),groups.get(c.id)].sort()
      for (const [id,group] of groups) if (group === drop) groups.set(id,keep)
      decisions.push({ file, combine:[keep,drop] })
    }
  }

  const packages = []
  for (const id of [...new Set(groups.values())].sort()) {
    const members = sorted.filter(c => groups.get(c.id) === id)
    const files = new Map(), dependencies = new Set()
    for (const c of members) {
      for (const file of c.files) {
        const key = pathKey(file)
        expect(!files.has(key) || files.get(key) === file, 'Inconsistent path spelling: ' + file)
        files.set(key,file)
      }
      for (const input of c.consumes) {
        const source = providers.get(input)
        expect(source && source !== c.id, 'Missing or self-referenced input: ' + input)
        expect(source !== integration, 'Worker depends on integration')
        if (groups.get(source) !== id) dependencies.add(groups.get(source))
      }
    }
    if (id === integration) {
      for (const group of groups.values()) if (group !== id) dependencies.add(group)
    }
    packages.push({
      id, role:id === integration ? 'integrator' : 'engineer',
      dependsOn:[...dependencies].sort(), writes:[...files.values()],
      criteria:[...new Set(members.flatMap(c => Object.keys(c.proof)))],
      objective:members.map(c => c.behavior).join(' / '),
      check:members.flatMap(c => Object.values(c.proof)).join(' / ')
    })
  }
  const proposal = { feature, base, contract, mode:'plan', packages }
  return { decisions, proposal, review:review(proposal, required, limit) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [file,limit='3',...extra] = process.argv.slice(2)
    expect(file && !extra.length, 'Usage: node plan.mjs blueprint.json [limit]')
    console.log(JSON.stringify(plan(JSON.parse(readFileSync(file,'utf8')),Number(limit)),null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
