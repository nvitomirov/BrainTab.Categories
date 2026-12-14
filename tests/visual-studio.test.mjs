import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL('../' + path.replaceAll('\\', '/'), import.meta.url), 'utf8');
const solution = await read('BrainTab.Categories.sln');

test('local startup uses the API and Web projects registered in the solution', async () => {
  const profiles = JSON.parse(await read('BrainTab.Categories.slnLaunch'));
  const local = profiles.find(profile => profile.Name === 'API + Web');
  assert.deepEqual(local.Projects.map(project => project.Action), ['Start', 'StartWithoutDebugging']);
  for (const project of local.Projects) {
    assert.ok(solution.includes('"' + project.Path + '"'), project.Path);
    await read(project.Path);
  }
  assert.match(local.Projects[0].Path, /Api\.csproj$/);
  assert.match(local.Projects[1].Path, /Web\.esproj$/);
});

test('Web and Compose are selectable without joining the default backend build', async () => {
  for (const extension of ['esproj', 'dcproj']) {
    const entry = solution.split('\n').find(line => line.includes('.' + extension + '"'));
    assert.ok(entry, extension);
    const [, path, guid] = entry.match(/, "([^"]+)", "(\{[^}]+\})"/);
    await read(path);
    if (extension === 'dcproj') {
      assert.equal(path, 'docker\\BrainTab.Categories.Docker.dcproj');
      assert.match(await read(path), /<DockerComposeProjectName[^>]*>braintab-categories<\/DockerComposeProjectName>/);
    }
    assert.ok(solution.includes(guid + '.Debug|Any CPU.ActiveCfg'));
    assert.ok(!solution.split('\n').some(line => line.includes(guid) && line.includes('.Build.0')));
  }
});
