export function createRecipientEventTracker() {
  const receipts = [];
  const displays = [];
  const normalizeId = value => typeof value === 'string' ? value.toLowerCase() : value;

  function matches(receipt, expectation, role) {
    return receipt.role === role && receipt.event === expectation.event &&
      receipt.roomId === normalizeId(expectation.roomId) &&
      (expectation.roomVersion === undefined || receipt.version === expectation.roomVersion) &&
      (expectation.roundId === undefined || receipt.roundId === normalizeId(expectation.roundId));
  }

  function missingRecipients(expectation) {
    return expectation.recipients.filter(role =>
      !receipts.some(receipt => matches(receipt, expectation, role)));
  }

  return {
    record(role, event, payload = {}, atMs) {
      receipts.push({ role, event, roomId: normalizeId(payload.roomId), roundId: normalizeId(payload.roundId),
        version: payload.roomVersion, atMs });
    },
    // Synthetic harness only. All timestamps must be measured on one clock.
    visible(role, roomId, version, atMs) {
      displays.push({ role, roomId: normalizeId(roomId), version, atMs });
    },
    delivery(expectation) {
      const { createdAtMs, roomVersion } = expectation;
      if (!Number.isFinite(createdAtMs) || !Number.isInteger(roomVersion)) {
        throw new TypeError('Expected creation time and room version');
      }
      const recipients = new Set(expectation.recipients);
      const arrival = [];
      const display = [];
      for (const role of recipients) {
        const receipt = receipts.find(item => matches(item, expectation, role));
        if (!receipt) continue;
        if (!Number.isFinite(receipt.atMs) || receipt.atMs < createdAtMs) throw new Error('Invalid receipt clock');
        arrival.push(receipt.atMs - createdAtMs);
        const shown = displays.find(item => item.role === role && item.roomId === receipt.roomId &&
          item.version === roomVersion);
        if (!shown) continue;
        if (!Number.isFinite(shown.atMs) || shown.atMs < receipt.atMs) throw new Error('Invalid display clock');
        display.push(shown.atMs - createdAtMs);
      }
      const p95 = values => values.length ? values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] : null;
      return { expected: recipients.size, received: arrival.length, missing: recipients.size - arrival.length,
        displayed: display.length, receiptP95Ms: p95(arrival), displayP95Ms: p95(display) };
    },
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
