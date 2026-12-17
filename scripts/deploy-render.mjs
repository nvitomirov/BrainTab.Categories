import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export function validateRevision(revision) {
  if (typeof revision !== 'string' || revision.length !== 40 || !/^[a-f0-9]+$/i.test(revision)) {
    throw new Error('A full 40-character Git commit SHA is required.');
  }
  return revision.toLowerCase();
}

export async function triggerDeploy({ hook, revision, fetchImpl = fetch }) {
  const sha = validateRevision(revision);
  const url = new URL(hook);
  if (url.protocol !== 'https:' || url.hostname !== 'api.render.com' || url.username || url.password ||
      !/^\/deploy\/srv-[a-z0-9]+$/.test(url.pathname) || !url.searchParams.get('key')) {
    throw new Error('Expected a Render HTTPS deploy hook.');
  }
  url.searchParams.set('ref', sha);
  try {
    const response = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (![200, 202].includes(response.status)) throw new Error('Deploy rejected.');
  } catch {
    // Fetch errors can contain the entire secret hook URL. Never print them.
    throw new Error('Render did not accept the deployment request. Check the service and hook configuration.');
  }
}

export async function waitForRevision({ origin, revision, timeoutMs = 15 * 60_000, pollMs = 5000,
  fetchImpl = fetch, sleep = delay }) {
  const sha = validateRevision(revision);
  const url = new URL('/api/health/ready', origin);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Expected an HTTPS application origin.');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetchImpl(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (response.ok) {
        const body = await response.json();
        if (body.status === 'ready' && body.revision === sha) return;
      }
    } catch {
      // Cold starts and HTML loading pages are expected while Render switches versions.
    }
    await sleep(pollMs);
  }
  throw new Error('The selected revision is not ready before the deployment deadline.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const revision = process.env.DEPLOY_REVISION;
    if (process.argv[2] === 'trigger') {
      await triggerDeploy({ hook: process.env.RENDER_DEPLOY_HOOK_URL, revision });
      console.log('Render accepted the deployment request.');
    } else if (process.argv[2] === 'wait') {
      await waitForRevision({ origin: process.env.BRAINTAB_DEPLOY_URL, revision });
      console.log('The selected revision is ready.');
    } else throw new Error('Use trigger or wait.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
