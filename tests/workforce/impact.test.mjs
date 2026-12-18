import test from 'node:test'
import assert from 'node:assert/strict'
import { assess, milestones } from './impact.mjs'

const md = '## Release 1\n> Status: active\n- [ ] [[A]] Edit src/app.ts (depends: B)\n- [x] [[B]] Prepare'
const scan = {base:'a'.repeat(40),components:[{file:'src/app.ts'},{file:'other/app.ts'}],findings:[]}
test('forward dependency, source location and path',()=>{
  const r = assess(md,scan,'A')
  assert.deepEqual(r.holds,[])
  assert.deepEqual(r.references,[{line:3,kind:'candidate',token:'src/app.ts',matches:['src/app.ts']}])
})
test('do not guess ambiguous basename',()=>{
  const r=assess(md.replace('src/',''),scan,'A')
  assert.equal(r.files.length,0)
  assert.match(r.holds[0],/Ambiguous/)
})
test('retain all gates',()=>{
  const r=assess(md.replace('active','planned').replace('[x]','[ ]').replace('Edit','[owner]'),scan,'A')
  assert.equal(r.holds.length,3)
})
test('skip comments and examples',()=>{
  assert.equal(milestones('<!--\n'+md+'\n-->\n~~~\n'+md+'\n~~~\n'+md).size,2)
})
test('shared file and unresolved imports',()=>{
  const r=assess(md,{...scan,components:[{file:'src/app.ts',shared:true}],findings:[{file:'src/app.ts'}]},'A')
  assert.equal(r.holds.length,2)
})
for (const [title,value,reason] of [
  ['cycle',md+' (depends: A)',/Cycle/],
  ['duplicate',md+'\n'+md,/Duplicate/],
  ['unknown',md.replace('depends: B','depends: Z'),/Unknown/],
  ['untagged','- [ ] task',/No tagged/]
]) test(title,()=>assert.throws(()=>milestones(value),reason))
test('verification alone cannot identify the implementation',()=>{
  const r=assess(md.replace('Edit src/app.ts','Implement\n    check: src/app.ts'),scan,'A')
  assert.equal(r.references[0].kind,'verification')
  assert.deepEqual(r.files,[])
  assert.ok(r.holds.includes('No explicit implementation match'))
})
