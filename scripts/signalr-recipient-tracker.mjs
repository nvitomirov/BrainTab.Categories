export function createRecipientEventTracker() {
  const receipts = [];
  const normalizeId = value => typeof value === 'string' ? value.toLowerCase() : value;

  function matches(receipt, expectation, role) {
    return receipt.role === role && receipt.event === expectation.event &&
      receipt.roomId === normalizeId(expectation.roomId) &&
      (expectation.roundId === undefined || receipt.roundId === normalizeId(expectation.roundId));
  }

  function missingRecipients(expectation) {
    return expectation.recipients.filter(role =>
      !receipts.some(receipt => matches(receipt, expectation, role)));
  }

  return {
    record(role, event, payload = {}) {
      receipts.push({ role, event, roomId: normalizeId(payload.roomId), roundId: normalizeId(payload.roundId) });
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
