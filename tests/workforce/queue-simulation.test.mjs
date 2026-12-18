import test from 'node:test'
import assert from 'node:assert/strict'
import { replay, scenario } from './queue-simulation.mjs'

const [a,b,on,claim,off,,again,c,take,done]=scenario()
const state=(events,at=10000)=>replay(events,at).items[0].status
test('serialized replay is deterministic and never enables dispatch',()=>{
  const r=replay(scenario(),10000)
  assert.deepEqual(replay(JSON.parse(JSON.stringify(scenario())),10000),r)
  assert.deepEqual(r.counts,{'owner-review':1,expired:1,completed:1})
  assert.equal(r.duplicates,1)
  assert.equal(r.dispatchAllowed,false)
  assert.equal(r.remoteIntake,false)
})
test('offline queue resumes if still valid',()=>{
  assert.equal(state([a,on,off,again,{...claim,at:7000}]),'claimed')
  assert.throws(()=>replay([a,claim],10000))
})
test('expiration at exact boundary prevents claim',()=>{
  assert.equal(state([b,on],3500),'expired')
  assert.throws(()=>replay([b,on,{...claim,id:b.id}],10000))
})
test('interrupted claim cannot automatically retry or accept late completion',()=>{
  const events=[a,on,claim,off,again]
  assert.throws(()=>replay([...events,{...take,id:a.id}],10000))
  assert.equal(state([...events,{...done,id:a.id}]),'owner-review')
})
test('replayed claim after reconnect is ignored',()=>{
  assert.equal(state([a,on,claim,off,again,claim]),'owner-review')
})
test('claim timeout is ambiguous',()=>{
  assert.equal(state([a,on,claim],60000),'owner-review')
})
test('duplicate and conflicting results',()=>{
  const events=[on,c,take,done]
  const repeat={...done,eventId:off.eventId}
  assert.equal(replay([...events,repeat],10000).duplicates,1)
  assert.equal(state([...events,{...repeat,status:'failed'}]),'owner-review')
})
test('cancellation respects whether work was claimed',()=>{
  const cancel={...claim,type:'cancel',eventId:off.eventId}
  assert.equal(state([a,on,cancel]),'cancelled')
  assert.equal(state([a,on,claim,cancel]),'owner-review')
})
test('reject conflicting event and request IDs',()=>{
  assert.throws(()=>replay([a,{...a,expiresAt:4000}],10000))
  assert.throws(()=>replay([a,{...a,eventId:b.eventId,expiresAt:4000}],10000))
})
test('no unexpected metadata in events or summary',()=>{
  for (const field of ['path','names','command','token','stdout'])
    assert.throws(()=>replay([on,c,take,{...done,[field]:'private'}],10000))
  assert.deepEqual(Object.keys(replay(scenario(),10000).items[0]),['id','status','expiresAt'])
})
test('reject unknown, out-of-order and future events',()=>{
  for (const events of [[on,claim],[on,a],[done],[{...a,at:11000}]])
    assert.throws(()=>replay(events,10000))
})
