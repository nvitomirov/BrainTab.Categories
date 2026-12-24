// Serilog's compact JSON and nginx combined logs can contain sensitive data.
// Never pass through free text, URLs, request bodies or unrecognized levels.
const levels = new Set(['Verbose', 'Debug', 'Information', 'Warning', 'Error', 'Fatal']);

export function serviceTimeline(logs) {
  const timeline = [];
  for (const line of logs.split('\n')) {
    const match = /^(api|web|migrate)-\d+\s+\| (\d{4}-[\dT:.Z-]+) (.*)$/.exec(line);
    if (!match) continue;
    const [, service, time, body] = match;
    if (service === 'web') {
      const status = /"[^"]* HTTP\/[\d.]+" ([1-5]\d\d) /.exec(body)?.[1];
      if (status) timeline.push(time + ' web ' + status);
    } else {
      try {
        const entry = JSON.parse(body);
        const level = entry['@l'] ?? 'Information';
        if (levels.has(level)) timeline.push(time + ' ' + service + ' ' + level);
      } catch {
        // Ignore unstructured Docker output.
      }
    }
  }
  return timeline;
}
