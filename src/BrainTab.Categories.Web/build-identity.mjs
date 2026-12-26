import {execFileSync} from 'node:child_process';
import process from 'node:process';
const semver=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const validVersion=value=>typeof value==='string'&&value.length<=64&&semver.test(value)?value:'unknown';
const validRevision=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value)?value.toLowerCase():'unknown';
export function resolveBuildIdentity({manifest,frontendVersion,env=process.env,gitRevision=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:2000}).trim()}) {
  const explicit=env.VITE_BUILD_REVISION??env.RENDER_GIT_COMMIT;
  let revision='unknown';
  if(explicit!==undefined) revision=validRevision(explicit);
  else {try {revision=validRevision(gitRevision());} catch { /* Source archive or git missing. */ }}
  return {revision,releaseVersion:validVersion(manifest.release),backendVersion:validVersion(manifest.backend),
    frontendVersion:validVersion(frontendVersion),buildKind:explicit!==undefined&&revision!=='unknown'?'candidate':'development'};
}
export function identityMarker(b) {
  return 'braintab-build:v1|'+[b.revision,b.releaseVersion,b.backendVersion,b.frontendVersion,b.buildKind].join('|');
}
