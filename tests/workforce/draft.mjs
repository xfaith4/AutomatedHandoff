import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { discover } from './discover.mjs'
import { assess, milestones } from './impact.mjs'

const words = s => s.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().match(/[a-z]{4,}/g) ?? []
const ignored = new Set('with from this that when then have into after before default check tests test file logged using only update should must existing'.split(' '))
const testFile = path => /(^|\/)(tests?|__tests__)\//i.test(path) || /\.(tests?|spec)\./i.test(path)

export function draft(cwd,id,revision) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
  const git = (...args) => execFileSync('git',['--no-replace-objects','--no-lazy-fetch',...args],
    {cwd,env,encoding:'utf8',maxBuffer:8*1024*1024})
  if (revision !== undefined && !/^[a-f0-9]{40}$/.test(revision)) throw Error('Expected full SHA')
  const base = git('rev-parse','--verify',(revision ?? 'HEAD')+'^{commit}').trim()
  const markdown = git('cat-file','blob',base+':ROADMAP.md')
  const milestone = milestones(markdown).get(id)
  if (!milestone) throw Error('Unknown milestone '+id)
  const objective = milestone.lines[0][1].replace(/\(depends:[^)]+\)/g,'').trim()
  const terms = new Set(words(objective).filter(w=>!ignored.has(w)))
  const symbols = []
  const inventory = discover(cwd,base,(file,source)=>{
    if (testFile(file)) return
    const lines = source.split(/\r?\n/)
    const ps = /\.psm?1$/i.test(file)
    const decl = ps ? /^\s*function\s+([\w-]+)/i :
      /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class)\s+(\w+)/
    const local = new Map()
    for (const [i,line] of lines.entries()) {
      const name = decl.exec(line)?.[1]
      if (!name) continue
      const matches = [...new Set(words(name).filter(w=>terms.has(w)))]
      if (matches.length) {
        const symbol = {file,name,line:i+1,matches,possibleUses:[]}
        symbols.push(symbol)
        local.set(name.toLowerCase(),symbol)
      }
    }
    for (const [i,line] of lines.entries()) {
      if (/^\s*(#|\/\/)/.test(line) || decl.test(line)) continue
      for (const token of new Set(line.match(/[\w-]+/g) ?? [])) {
        const hit = local.get(token.toLowerCase())
        if (hit && hit.possibleUses.length < 10) hit.possibleUses.push(i+1)
      }
    }
  })
  const impact = assess(markdown,inventory,id)
  const verification = impact.references.filter(r=>r.kind==='verification')
  const excluded = new Set(verification.flatMap(r=>r.matches))
  const evidence = new Map()
  for (const file of impact.files) {
    if (!testFile(file.file) && !excluded.has(file.file)) evidence.set(file.file,[])
  }
  for (const symbol of symbols) {
    if (excluded.has(symbol.file)) continue
    if (!evidence.has(symbol.file)) evidence.set(symbol.file,[])
    evidence.get(symbol.file).push(symbol)
  }
  const candidates = inventory.components.filter(c=>evidence.has(c.file)).map(c=>({
    ...c, symbols:evidence.get(c.file),
    findings:inventory.findings.filter(f=>f.file===c.file)
  }))
  const holds = [...impact.holds,'Confirm scope, freeze interfaces and supply independent acceptance checks']
  if (candidates.length>1) holds.push('Resolve competing candidates before assigning ownership')
  if (candidates.some(c=>c.shared || c.findings.length)) holds.push('Review shared consumers and unresolved imports')
  // Keep speculative paths outside the dispatchable component list.
  return {mode:'draft',feature:id,base,objective,roadmapLine:impact.line,
    dependencies:impact.dependencies,references:impact.references,verification,candidates,holds,
    contract:null,required:[],integration:null,components:[],
    reviewSteps:['Trace callers and confirm the edit boundary','Define inputs, outputs and adverse cases',
      'Reserve shared wiring and select an integration owner','Compare candidate checks against the full roadmap']}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [cwd,id,revision,...extra] = process.argv.slice(2)
    if (!cwd || !id || extra.length) throw Error('Usage: node draft.mjs <repo> <ID> [SHA]')
    console.log(JSON.stringify(draft(cwd,id,revision),null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
