export function createRecipientEventTracker() {
  const receipts = [];
  const displays = [];
  const acknowledgements = [];
  const normalizeId = value => typeof value === 'string' ? value.toLowerCase() : value;

  function matches(receipt, expectation, role) {
    return receipt.role === role && receipt.event === expectation.event &&
      receipt.roomId === normalizeId(expectation.roomId) &&
      (expectation.eventId === undefined || receipt.eventId === normalizeId(expectation.eventId)) &&
      (expectation.roomVersion === undefined || receipt.version === expectation.roomVersion) &&
      (expectation.roundId === undefined || receipt.roundId === normalizeId(expectation.roundId));
  }

  function missingRecipients(expectation) {
    return expectation.recipients.filter(role =>
      !receipts.some(receipt => matches(receipt, expectation, role)));
  }

  function elapsed(from, to) {
    if (!Number.isFinite(to) || to < from) throw new Error('Invalid observation clock');
    return to - from;
  }

  function p95(values) {
    if (!values.length) return null;
    return values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
  }

  function trial(expectations) {
    const arrival = [];
    const display = [];
    const confirmation = [];
    const versions = new Map();
    let expected = 0;
    for (const item of expectations) {
      const { createdAtMs, roomVersion } = item;
      if (!Number.isFinite(createdAtMs) || !Number.isInteger(roomVersion)) {
        throw new TypeError('Expected creation time and room version');
      }
      for (const role of new Set(item.recipients)) {
        expected++;
        const receipt = receipts.find(entry => matches(entry, item, role));
        if (!receipt) continue;
        arrival.push(elapsed(createdAtMs, receipt.atMs));
        const key = JSON.stringify([receipt.roomId, roomVersion, role]);
        const previous = versions.get(key);
        if (!previous || receipt.atMs < previous.receipt.atMs) versions.set(key, { receipt, createdAtMs });
      }
    }
    for (const { receipt, createdAtMs } of versions.values()) {
      const sameView = entry => entry.role === receipt.role && entry.roomId === receipt.roomId &&
        entry.version === receipt.version;
      const shown = displays.find(sameView);
      if (!shown) continue;
      elapsed(receipt.atMs, shown.atMs);
      display.push(elapsed(createdAtMs, shown.atMs));
      const ack = acknowledgements.find(sameView);
      if (ack) confirmation.push(elapsed(shown.atMs, ack.atMs));
    }
    const receiptP95Ms = p95(arrival);
    return { expected, received: arrival.length, missing: expected - arrival.length, displayed: display.length,
      acknowledged: confirmation.length, receiptP95Ms, displayP95Ms: p95(display),
      acknowledgementP95Ms: p95(confirmation), receiptBelowTarget: receiptP95Ms === null ? null : receiptP95Ms < 2000 };
  }

  return {
    record(role, event, payload = {}, atMs) {
      receipts.push({ role, event, roomId: normalizeId(payload.roomId), roundId: normalizeId(payload.roundId),
        eventId: normalizeId(payload.eventId), version: payload.roomVersion, atMs });
    },
    // Synthetic harness only. All timestamps must be measured on one clock.
    visible(role, roomId, version, atMs) {
      displays.push({ role, roomId: normalizeId(roomId), version, atMs });
    },
    acknowledge(role, roomId, version, atMs) {
      acknowledgements.push({ role, roomId: normalizeId(roomId), version, atMs });
    },
    delivery(expectation) {
      const { expected, received, missing, displayed, receiptP95Ms, displayP95Ms } = trial([expectation]);
      return { expected, received, missing, displayed, receiptP95Ms, displayP95Ms };
    },
    trial,
    hasAll(expectation) {
      return missingRecipients(expectation).length === 0;
    },
    assertAll(expectation) {
      const missing = missingRecipients(expectation);
      if (missing.length > 0) {
        throw new Error(`SignalR step "${expectation.step}" did not receive ${expectation.event} for ${missing.join(', ')}.`);
      }
    },
  };
}

export async function voteAcrossHostDisconnect({ host, guest, readReview, castVote, disconnectHost }) {
  async function vote(actor) {
    const reviewing = await readReview(actor);
    for (const answer of reviewing.round.review.answers.filter(answer => answer.canVote)) {
      await castVote(actor, answer);
    }
  }

  await vote(host);
  await disconnectHost();
  await vote(guest);
}
