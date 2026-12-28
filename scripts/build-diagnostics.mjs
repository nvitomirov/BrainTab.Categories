import {identityMarker} from '../src/BrainTab.Categories.Web/build-identity.mjs';
const marker=/braintab-build:v1\|(?:[a-f0-9]{40}|unknown)\|[\w.+-]+\|[\w.+-]+\|[\w.+-]+\|(?:candidate|development)/g;
export function verifyEmbeddedIdentity(bundle,expected) {
  const found=bundle.match(marker)??[];
  if(found.length!==1) throw new Error('Expected exactly one embedded build identity marker');
  if(found[0]!==identityMarker(expected)) throw new Error('Embedded build identity mismatch');
  return true;
}
