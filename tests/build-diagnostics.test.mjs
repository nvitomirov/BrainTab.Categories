import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveBuildIdentity,identityMarker} from '../src/BrainTab.Categories.Web/build-identity.mjs';
import {verifyEmbeddedIdentity} from '../scripts/build-diagnostics.mjs';
const manifest={release:'0.1.0',backend:'0.1.0',frontend:'0.1.0'}, revision='a'.repeat(40);
test('clean local Git build is development with its own full SHA',()=>{
  const b=resolveBuildIdentity({manifest,frontendVersion:'0.1.0',env:{},gitRevision:()=>revision});
  assert.deepEqual(b,{revision,releaseVersion:'0.1.0',backendVersion:'0.1.0',frontendVersion:'0.1.0',buildKind:'development'});
});
test('explicit Docker candidate revision works without Git metadata but is not a published release claim',()=>{
  const b=resolveBuildIdentity({manifest,frontendVersion:'0.1.0',env:{VITE_BUILD_REVISION:revision},gitRevision:()=>{throw Error('no git');}});
  assert.equal(b.buildKind,'candidate');assert.equal(b.revision,revision);
});
test('invalid explicit revision and absent Git fail closed without exposing config',()=>{
  const b=resolveBuildIdentity({manifest,frontendVersion:'0.1.0',env:{VITE_BUILD_REVISION:'password=hidden'},gitRevision:()=>revision});
  assert.equal(b.revision,'unknown');assert.equal(b.buildKind,'development');assert.doesNotMatch(identityMarker(b),/hidden/);
  assert.equal(resolveBuildIdentity({manifest,frontendVersion:'0.1.0',env:{},gitRevision:()=>{throw Error('no git');}}).revision,'unknown');
});
test('actual JS identity marker is required and a stale/wrong JS bundle fails despite accurate JSON manifest',()=>{
  const b=resolveBuildIdentity({manifest,frontendVersion:'0.1.0',env:{VITE_BUILD_REVISION:revision},gitRevision:()=>''});
  assert.equal(verifyEmbeddedIdentity('const a='+JSON.stringify(identityMarker(b))+';',b),true);
  assert.throws(()=>verifyEmbeddedIdentity('const a='+JSON.stringify(identityMarker({...b,frontendVersion:'0.1.1'}))+';',b),/mismatch/);
  assert.throws(()=>verifyEmbeddedIdentity('console.log("ok");',b),/marker/);
  assert.throws(()=>verifyEmbeddedIdentity(identityMarker({...b,revision:'b'.repeat(40)})+' '+identityMarker(b),b),/marker/);
});
