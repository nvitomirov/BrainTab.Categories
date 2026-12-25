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
