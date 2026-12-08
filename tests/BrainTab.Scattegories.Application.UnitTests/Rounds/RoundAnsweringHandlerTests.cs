using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Application.Rounds.Commands.ExpireRound;
using BrainTab.Scattegories.Application.Rounds.Commands.SaveRoundDraft;
using BrainTab.Scattegories.Application.Rounds.Commands.SubmitRoundAnswers;
using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Domain.Rounds.Events;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Scattegories.Application.UnitTests.Rounds;

public class RoundAnsweringHandlerTests
{
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 8, 12, 0, 0, TimeSpan.Zero);

    [Test]
    public async Task SaveDraft_RejectsAWritingRequestWhenTheDeadlinePassesWhileWaitingForTheStore()
    {
        var (round, host, _) = StartRound();
        var clock = new TestClock { Now = round.EndsAt.AddTicks(-1) };
        var store = new TestRoundStore(round);
        var handler = new SaveRoundDraftHandler(store, clock);
        var draft = new[] { new RoundAnswer("city", "Niš") };
        await handler.HandleAsync(round.Id, host, draft);
        store.BeforeUpdate = () => clock.Now = round.EndsAt;

        Func<Task> saveLateDraft = () => handler.HandleAsync(round.Id, host, []);

        await saveLateDraft.Should().ThrowAsync<InvalidOperationException>();
        round.GetSubmission(host).Answers.Should().Equal(draft);
        store.Events.Should().BeEmpty();
    }

    [Test]
    public async Task SubmitAnswers_UsesServerTimeAndReturnsTheEventFromTheFinalSubmission()
    {
        var (round, host, guest) = StartRound();
        var clock = new TestClock { Now = round.EndsAt.AddSeconds(-2) };
        var store = new TestRoundStore(round);
        var handler = new SubmitRoundAnswersHandler(store, clock);
        (await handler.HandleAsync(round.Id, host, [new("city", "Niš")])).Should().BeNull();
        var finalSubmissionAt = round.EndsAt.AddSeconds(-1);
        store.BeforeUpdate = () => clock.Now = finalSubmissionAt;

        var review = await handler.HandleAsync(round.Id, guest, [new("city", "Novi Sad")]);

        round.GetSubmission(guest).SubmittedAt.Should().Be(finalSubmissionAt);
        review.Should().Be(new RoundReviewStarted(round.RoomId, round.Id, "city", finalSubmissionAt,
            finalSubmissionAt + round.ReviewDuration));
        store.Events.Should().ContainSingle().Which.Should().BeSameAs(review);
    }

    [Test]
    public async Task SubmitAnswers_AfterDeadlineKeepsTheLastSavedDraftForReview()
    {
        var (round, host, guest) = StartRound();
        var clock = new TestClock { Now = round.EndsAt.AddSeconds(-1) };
        var store = new TestRoundStore(round);
        var submit = new SubmitRoundAnswersHandler(store, clock);
        var savedDraft = new[] { new RoundAnswer("city", "Niš") };
        await new SaveRoundDraftHandler(store, clock).HandleAsync(round.Id, guest, savedDraft);
        await submit.HandleAsync(round.Id, host, [new("city", "Kraljevo")]);
        clock.Now = round.EndsAt.AddTicks(1);

        Func<Task> submitLate = () => submit.HandleAsync(round.Id, guest, [new("city", "Novi Sad")]);

        await submitLate.Should().ThrowAsync<InvalidOperationException>();
        store.Events.Should().BeEmpty();
        var review = await new ExpireRoundHandler(store, clock).HandleAsync(round.Id);

        review.Should().NotBeNull();
        round.GetSubmission(guest).Answers.Should().Equal(savedDraft);
        round.GetSubmission(guest).SubmittedAt.Should().BeNull();
        store.Events.Should().ContainSingle().Which.Should().BeSameAs(review);
    }

    [Test]
    public async Task Expire_OpensReviewAtServerDeadlineWithSavedDraftAndProducesNoSecondEvent()
    {
        var (round, host, _) = StartRound();
        var clock = new TestClock { Now = round.EndsAt.AddTicks(-1) };
        var store = new TestRoundStore(round);
        var handler = new ExpireRoundHandler(store, clock);
        var draft = new[] { new RoundAnswer("city", "Niš") };
        await new SaveRoundDraftHandler(store, clock).HandleAsync(round.Id, host, draft);
        (await handler.HandleAsync(round.Id)).Should().BeNull();
        store.BeforeUpdate = () => clock.Now = round.EndsAt;

        var review = await handler.HandleAsync(round.Id);

        review.Should().Be(new RoundReviewStarted(round.RoomId, round.Id, "city", round.EndsAt,
            round.EndsAt + round.ReviewDuration));
        round.GetSubmission(host).Answers.Should().Equal(draft);
        (await handler.HandleAsync(round.Id)).Should().BeNull();
        store.Events.Should().ContainSingle().Which.Should().BeSameAs(review);
    }

    private static (Round Round, Guid Host, Guid Guest) StartRound()
    {
        var room = Room.Create(Guid.NewGuid(), "K7M4PX");
        room.Join(Guid.NewGuid());
        return (Round.Start(room, StartedAt), room.HostMemberId, room.Members[1].Id);
    }

    private sealed class TestClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; }
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class TestRoundStore(Round round) : IRoundStore
    {
        public Action? BeforeUpdate { get; set; }
        public List<RoundReviewStarted> Events { get; } = [];

        public Task<RoundReviewStarted?> UpdateAsync(Guid roundId, Func<Round, RoundReviewStarted?> update,
            CancellationToken cancellationToken = default)
        {
            roundId.Should().Be(round.Id);
            BeforeUpdate?.Invoke();
            var review = update(round);
            if (review is not null)
            {
                Events.Add(review);
            }

            return Task.FromResult(review);
        }
    }
}
