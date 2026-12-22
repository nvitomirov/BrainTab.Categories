import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

function isCommitSha(value) {
  return typeof value === 'string' && value.length === 40 && /^[a-f0-9]+$/i.test(value);
}

export function validateRevision(revision) {
  if (!isCommitSha(revision)) {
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

export async function isReady(origin, revision, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(new URL('/api/health/ready', origin), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return false;
    const body = await response.json();
    if (body?.status !== 'ready') return false;
    if (revision !== undefined) return body.revision === validateRevision(revision);
    return body.revision === 'unknown' || isCommitSha(body.revision);
  } catch {
    // A cold start can refuse connections or return an HTML loading page.
    return false;
  }
}

export async function waitForRevision({ origin, revision, timeoutMs = 15 * 60_000, pollMs = 5000,
  fetchImpl = fetch, sleep = delay }) {
  const sha = validateRevision(revision);
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Expected an HTTPS application origin.');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isReady(url, sha, fetchImpl)) return;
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
