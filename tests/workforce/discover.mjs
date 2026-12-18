import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'

// Read object data only. Never run builds, filters or discovered commands.
export function discover(cwd, revision = 'HEAD', onSource) {
  if (revision !== 'HEAD' && !/^[a-f0-9]{40}$/.test(revision)) throw Error('Expected HEAD or full SHA')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
  const git = (...args) => execFileSync('git',['--no-replace-objects','--no-lazy-fetch',...args],
    {cwd,env,encoding:'utf8',maxBuffer:32*1024*1024})
  const base = git('rev-parse','--verify',revision+'^{commit}').trim()
  const files = new Map(), findings = [], checks = []
  let skipped = 0
  for (const row of git('ls-tree','--full-tree','-rlz',base).split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t')
    const [mode,,sha,size] = row.slice(0,tab).split(/\s+/)
    const file = row.slice(tab+1)
    if (!/^100/.test(mode) || /(^|\/)(node_modules|vendor|dist|coverage|\.env[^/]*|[^/]*(secret|credential|private[-_]?key)[^/]*)($|\/)/i.test(file)) {
      skipped++
      continue
    }
    if (!/\.(?:[cm]?[jt]sx?|ps1|psm1)$/i.test(file) && posix.basename(file)!=='package.json') continue
    if (+size > 256*1024) { skipped++; continue }
    files.set(file,{sha,dependencies:[],consumers:[]})
  }
  for (const [file,node] of files) {
    const source = git('cat-file','blob',node.sha)
    if (source.includes('\0')) { findings.push({file,reason:'binary or unsupported encoding'}); continue }
    if (posix.basename(file)==='package.json') {
      try {
        const scripts = JSON.parse(source).scripts ?? {}
        for (const name of Object.keys(scripts).sort()) {
          if (/^(test|lint|check)(:[\w-]+)?$/.test(name)) checks.push({file,script:name})
        }
      } catch { findings.push({file,reason:'invalid manifest'}) }
      continue
    }
    onSource?.(file,source)
    const ps = /\.ps(m)?1$/i.test(file)
    for (const [index,line] of source.split(/\r?\n/).entries()) {
      const at = {file,line:index+1}
      if (/^\s*(#|\/\/)/.test(line)) continue
      const match = ps
        ? line.match(/^\s*(?:\.\s+|Import-Module\s+)["']?\$PSScriptRoot[\\/]([^"'$;\s]+\.psm?1)(?=["'\s;]|$)/i)
        : line.match(/^\s*(?:import\s*(?:[^'"]*?\sfrom\s*)?|export\s+[^'"]*?\sfrom\s*|(?:.*?=\s*)?require\(\s*)['"]([^'"]+)['"]/)
      if (!match) {
        if (ps ? /^\s*(?:\.\s+|Import-Module\b)/i.test(line) : /\b(?:import|require)\s*\(|^\s*import\b|^\s*export .* from\b/.test(line))
          findings.push({...at,reason:'unresolved syntax'})
        continue
      }
      const spec = match[1].replaceAll('\\','/')
      if (!ps && !/^\.\.?\//.test(spec)) {
        if (!spec.startsWith('node:')) findings.push({...at,reason:'external or alias'})
        continue
      }
      const target = posix.join(posix.dirname(file),spec)
      const candidates = [target,...['.js','.mjs','.ts','.tsx','.jsx','.cjs'].flatMap(ext=>[target+ext,target+'/index'+ext])]
      const hits = candidates.filter(path=>files.has(path))
      if (hits.length!==1) {
        findings.push({...at,reason:hits.length?'ambiguous':'missing or excluded'})
        continue
      }
      node.dependencies.push({file:hits[0],line:index+1})
      files.get(hits[0]).consumers.push(at)
    }
  }
  const components = [...files].map(([file,{dependencies,consumers}])=>({
    file,dependencies,consumers,shared:new Set(consumers.map(c=>c.file)).size>1
  }))
  return {base,mode:'inventory',components,checks,findings,skipped}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [cwd,revision,...extra] = process.argv.slice(2)
    if (!cwd || extra.length) throw Error('Usage: node discover.mjs <repo> [full SHA]')
    console.log(JSON.stringify(discover(cwd,revision),null,2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
