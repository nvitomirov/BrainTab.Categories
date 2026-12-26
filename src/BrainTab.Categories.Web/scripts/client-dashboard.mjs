import { Buffer } from 'node:buffer';
import { setTimeout as delay } from 'node:timers/promises';

function positive(rows, revision, name) {
  return rows.some(({ metric, value }) => metric?.revision === revision && metric.event === name &&
    Number.isFinite(Number(value?.[1])) && Number(value[1]) > 0);
}

export function hasClientSignals(rows, revision) {
  return /^[a-f0-9]{40}$/.test(revision) &&
    positive(rows, revision, 'round.answer_save_failed') && positive(rows, revision, 'signalr.reconnected');
}

export async function checkClientDashboard(address, password, revision) {
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Unexpected Grafana binding');
  const authorization = 'Basic ' + Buffer.from('admin:' + password).toString('base64');
  async function read(path) {
    const response = await globalThis.fetch('http://' + address + path, {
      headers: { authorization }, redirect: 'error', signal: globalThis.AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('Pilot Grafana returned HTTP ' + response.status);
    return response.json();
  }

  const { dashboard } = await read('/api/dashboards/uid/braintab-client');
  const panel = dashboard.panels.find(item => item.id === 1);
  if (panel?.datasource?.uid !== 'prometheus') throw new Error('Missing client panel data source');
  const query = encodeURIComponent(panel.targets[0].expr);
  for (let attempt = 0; attempt < 15; attempt++) {
    const result = await read('/api/datasources/proxy/uid/prometheus/api/v1/query?query=' + query);
    const rows = result.data?.result ?? [];
    if (hasClientSignals(rows, revision) &&
        ['signalr.delivery_received', 'signalr.delivery_displayed', 'signalr.recovery_succeeded', 'performance.lcp', 'performance.inp', 'performance.cls'].every(event => positive(rows, revision, event))) {
      console.log('Grafana panel verified failed save, reconnect, restored room, delivery, LCP, INP and CLS for build ' + revision);
      return;
    }
    await delay(2000);
  }
  throw new Error('Missing client event counts for this build on the provisioned Grafana panel');
}
