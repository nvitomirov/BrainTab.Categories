import { test, expect } from '../fixtures/players';
import { RoundPage } from '../pages/RoundPage';
import { ReviewPage } from '../pages/ReviewPage';
import { ResultsPage } from '../pages/ResultsPage';
import { startedRounds } from '../helpers/events';
import { answers } from '../helpers/answers';

test('FE-11 @smoke two players complete two rounds in one room', async ({ host, guest }) => {
  test.setTimeout(180_000);
  const room = await test.step('Ana creates a three-column room and Boris follows the invitation', async () => {
    const created = await host.createRoom(2, true);
    expect(created.configuration).toMatchObject({
      roundDurationSeconds: 30, reviewDurationSeconds: 15, gameLanguage: 'sr-Latn',
    });
    expect(created.configuration.columns).toHaveLength(3);
    const id = await guest.followInvitation(created, 'Boris');
    expect(id).not.toBe(created.currentPlayerId);
    await expect(guest.button('Pokreni rundu')).toHaveCount(0);
    return created;
  });

  const ana = new RoundPage(host, room);
  const boris = new RoundPage(guest, room);
  const players = [ana, boris];
  const review = new ReviewPage(ana, boris);
  const results = new ResultsPage(ana, boris);

  const first = await test.step('Start round 1 with the same letter and deadline', async () => {
    const snapshot = await host.startAndConfirm(room.roomCode);
    if (!snapshot.round) throw new Error('Missing confirmed round');
    const firstRound = snapshot.round;
    await Promise.all(players.map(player => player.expectRound(1, firstRound)));
    return firstRound;
  });
  const one = answers(first.letter);
  await test.step('Save private answers, edit, reload and verify server persistence', async () => {
    await Promise.all(players.map(player => player.save(0, one.shared)));
    await Promise.all([ana.save(1, one.draft), boris.save(2, one.boris)]);
    await ana.save(1, one.ana);
    await host.page.reload();
    await ana.expectRound(1, first);
    await ana.expectPrivate([one.shared, one.ana, ''], ['BorisOnly']);
    await boris.expectPrivate([one.shared, '', one.boris], ['AnaOnly', 'AnaDraft']);
  });
  await test.step('Server closes entry and rejects a fresh late edit', async () => {
    await review.category(1, 45_000);
    await ana.rejectLateEdit(first.roundId, one.draft);
  });
  await test.step('Accept duplicates, restore a final vote and advance immediately', async () => {
    await review.checkAnswers(one.shared, one.shared);
    await review.vote(ana, true);
    await host.page.reload();
    await review.category(1);
    await expect(host.button('Prihvati')).toHaveAttribute('aria-pressed', 'true');
    await expect(host.button('Odbij')).toBeDisabled();
    await review.vote(boris, true);
    await review.category(2);
  });
  await test.step('Boris abstains for the 15-second review window', async () => {
    await review.checkAnswers(one.ana, '');
    await review.expire(15, () => review.category(3, 23_000));
  });
  await test.step('Reject the only answer and verify 25–5 on both screens', async () => {
    await review.checkAnswers('', one.boris);
    await review.vote(ana, false);
    await results.scores(1, [5, 20, 0], [5, 0, 0]);
    await results.standings(25, 5);
    await results.checkEmptyCell();
  });

  const offsets = players.map(({ player }) => player.frames.length);
  const starts = (index: number) => startedRounds(players[index].player.frames.slice(offsets[index]));
  const second = await test.step('Wait for both confirmations and create exactly round 2', async () => {
    await results.confirm(ana, first.roundId);
    await expect(guest.page.getByText('Ana ✓', { exact: true })).toBeVisible();
    for (const player of players) {
      expect(await player.snapshot()).toMatchObject({ phase: 'results', round: { roundId: first.roundId } });
    }
    expect(players.map((_, index) => starts(index))).toEqual([[], []]);
    await results.confirm(boris, first.roundId);
    await expect(host.button('Potvrdi slovo')).toBeVisible();
    const preview = await ana.snapshot();
    expect(preview.phase).toBe('preview');
    await host.confirmLetter(room.roomCode, preview.round!.roundId);
    await ana.waitForRound(2);
    const next = (await ana.snapshot()).round!;
    expect(next.roundId).not.toBe(first.roundId);
    expect(next.letter).not.toBe(first.letter);
    for (const player of players) {
      await player.expectRound(2, next);
      await player.expectPrivate(['', '', ''], []);
    }
    for (const index of players.keys()) await expect.poll(() => starts(index)).toEqual([next.roundId]);
    return next;
  });

  const two = answers(second.letter);
  await test.step('Recover Boris in the same round and submit both players early', async () => {
    await Promise.all([ana.save(0, two.ana), boris.save(0, two.boris)]);
    await boris.reconnect(second);
    await boris.expectPrivate([two.boris, '', ''], ['AnaOnly']);
    await boris.save(1, two.extra);
    await Promise.all(players.map(player => player.submit(second.roundId)));
    await review.category(1);
    expect(Date.now()).toBeLessThan(Date.parse(second.endsAt));
  });
  await test.step('Accept distinct answers without carrying votes over', async () => {
    await review.checkAnswers(two.ana, two.boris);
    await Promise.all(players.map(player => review.vote(player, true)));
    await review.category(2);
    await review.checkAnswers('', two.extra);
    await review.vote(ana, true);
  });
  await test.step('Show the empty category for three seconds and verify 10–30', async () => {
    await review.category(3);
    await review.checkAnswers('', '');
    await review.expire(3, () => results.scores(2, [10, 0, 0], [10, 20, 0]));
    await results.standings(35, 35);
    for (const [index, player] of players.entries()) {
      expect(starts(index)).toEqual([second.roundId]);
      expect(await player.snapshot()).toMatchObject({ phase: 'results', round: { number: 2, roundId: second.roundId } });
    }
  });
});
