import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const base = new URL('../observability/grafana/dashboards/', import.meta.url);
const domains = ['system', 'game', 'api', 'signalr', 'database', 'workers'];
test('six pilot dashboards are reproducibly provisioned with bounded selectors and diagnostic links', () => {
  const provisioning = readFileSync(new URL('../observability/grafana/provisioning/dashboards/dashboards.yaml', import.meta.url), 'utf8');
  assert.match(provisioning, /path: \/var\/lib\/grafana\/dashboards/);
  for (const domain of domains) {
    const dashboard = JSON.parse(readFileSync(new URL('pilot-' + domain + '.json', base), 'utf8'));
    assert.equal(dashboard.uid, 'braintab-pilot-' + domain);
    assert.equal(dashboard.editable, false);
    assert.equal(dashboard.time.from, 'now-1h');
    assert.deepEqual(dashboard.templating.list.map(v => v.name), ['environment', 'revision', 'workload']);
    assert.equal(dashboard.templating.list[2].current.value, 'live');
    assert.ok(dashboard.links.some(link => link.url.includes('/runbooks/README.md')));
    assert.ok(dashboard.panels.length >= 4);
    for (const panel of dashboard.panels) {
      assert.equal(panel.datasource.uid, 'prometheus');
      assert.equal(panel.fieldConfig.defaults.noValue, 'No data');
      assert.equal(panel.fieldConfig.defaults.custom.spanNulls, false);
      for (const target of panel.targets) {
        assert.doesNotMatch(target.expr, /(?:or\s+vector\(0\)|group_left\([^)]*(?:room|user|connection_id))/);
        if (target.expr.includes('histogram_quantile')) {
          assert.ok(panel.targets.some(candidate => candidate.expr.includes('_count') && candidate.expr.includes('increase(')), panel.title);
        }
      }
    }
  }
});
