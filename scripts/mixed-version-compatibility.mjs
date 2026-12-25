const revisionPattern = /^[0-9a-f]{40}$/;

function exactRevision(value, name) {
  if (!revisionPattern.test(value ?? '')) {
    throw new TypeError(`${name} must be a full lowercase Git commit SHA.`);
  }
  return value;
}

export function compatibilityMatrix({ sourceRevision, targetRevision }) {
  const source = exactRevision(sourceRevision, 'sourceRevision');
  const target = exactRevision(targetRevision, 'targetRevision');
  if (source === target) {
    throw new TypeError('sourceRevision and targetRevision must identify different commits.');
  }

  return [
    {
      name: 'previous API after candidate migration',
      apiRevision: source,
      schemaRevision: target,
      clientRevision: source,
    },
    {
      name: 'previous client after candidate API',
      apiRevision: target,
      schemaRevision: target,
      clientRevision: source,
    },
  ];
}


export function compatibilityRunPlan({ sourceRevision, targetRevision }) {
  const [sourcePhase, targetPhase] = compatibilityMatrix({ sourceRevision, targetRevision });
  const sourceImage = 'categories-compat-source:' + sourcePhase.apiRevision.slice(0, 12);
  const targetImage = 'categories-compat-target:' + targetPhase.apiRevision.slice(0, 12);
  return {
    sourceImage,
    targetImage,
    phases: [
      {
        name: sourcePhase.name,
        migrationImage: targetImage,
        apiImage: sourceImage,
        clientImage: sourceImage,
      },
      {
        name: targetPhase.name,
        migrationImage: targetImage,
        apiImage: targetImage,
        clientImage: sourceImage,
      },
    ],
  };
}


export function observeBrowserRecovery(page) {
  let count = 0;
  const waiters = new Set();
  page.on('websocket', socket => {
    const pathname = new URL(socket.url()).pathname;
    if (pathname !== '/hubs/game') return;
    count++;
    for (const waiter of waiters) {
      if (count < waiter.target) continue;
      clearTimeout(waiter.timer);
      waiters.delete(waiter);
      waiter.resolve();
    }
  });

  return {
    get count() { return count; },
    waitForCount(target, timeoutMs = 30_000) {
      if (!Number.isInteger(target) || target < 1) {
        return Promise.reject(new TypeError('target must be a positive integer.'));
      }
      if (count >= target) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const waiter = { target, resolve, timer: undefined };
        waiter.timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(new Error(`Browser opened ${count} game WebSocket(s); expected at least ${target}.`));
        }, timeoutMs);
        waiters.add(waiter);
      });
    },
  };
}


export function compatibilityRecoveryScenarios() {
  return [
    {
      name: 'lost response',
      expected: 'repeating the same command observes one persisted action',
    },
    {
      name: 'replaced tab',
      expected: 'the new tab takes over and the previous tab cannot mutate the game',
    },
    {
      name: 'expired session',
      expected: 'the open client cannot mutate the game after its session expires',
    },
  ];
}
