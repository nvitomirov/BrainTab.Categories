using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rounds.Commands.CastRoundVote;
using BrainTab.Categories.Application.Rounds.Commands.SubmitReviewVote;
using BrainTab.Categories.Application.Rounds.Queries.GetCurrentReview;
using BrainTab.Categories.Application.Rounds.Reviews;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Application.UnitTests.Rounds;

public sealed class ReviewHandlerTests
{
    [TestCase(false)]
    [TestCase(true)]
    public async Task GetCurrent_ReturnsActiveAnswersAndCalculatesVotingEligibility(bool atDeadline)
    {
        var (room, round, guest) = PrepareRound();
        var review = round.GetCurrentReview()!;
        var clock = new FixedClock(atDeadline ? review.ReviewEndsAt : review.ReviewStartedAt);
        var lookup = new ReviewRoomLookup(room, round);
        var access = new ReviewMembership(new CurrentParticipant(guest.ParticipantId), lookup);
        var handler = new GetCurrentReviewHandler(access, lookup, new ReviewRoundStore(round), clock);

        var current = await handler.HandleAsync(room.Code, round.Id, CancellationToken.None);

        current.Column.Id.Should().Be("city");
        current.Column.Name.Should().Be("City");
        current.EndsAt.Should().Be(review.ReviewEndsAt);
        current.Answers.Should().BeEquivalentTo(new[]
        {
            new CurrentReviewAnswer(room.HostMemberId, "Niš", !atDeadline),
            new CurrentReviewAnswer(guest.Id, "Novi Sad", false)
        });
    }

    [Test]
    public void GetCurrent_MissingAnswerIsEmptyAndCannotReceiveVotes()
    {
        var (room, round, guest) = PrepareRound(guestAnswersCity: false);
        var review = round.GetCurrentReview()!;
        var current = CurrentReview.FromRound(round, review, room.HostMemberId, "City", review.ReviewStartedAt);
        current.Answers.Single(answer => answer.AuthorId == guest.Id)
            .Should().Be(new CurrentReviewAnswer(guest.Id, string.Empty, false));
    }

    [Test]
    public async Task GetCurrent_RejectsAnOutsiderBeforeLoadingAnswers()
    {
        var (room, round, _) = PrepareRound();
        var lookup = new ReviewRoomLookup(room, round);
        var access = new ReviewMembership(new CurrentParticipant(Guid.NewGuid()), lookup);
        var store = new ReviewRoundStore(round);
        var handler = new GetCurrentReviewHandler(access, lookup, store, new FixedClock(round.EndsAt));

        var error = Assert.ThrowsAsync<ApplicationRequestException>(
            async () => await handler.HandleAsync(room.Code, round.Id, CancellationToken.None));

        error!.Failure.Should().Be(ApplicationRequestFailure.NotFound);
        store.LoadCount.Should().Be(0);
    }

    [Test]
    public async Task SubmitVote_UsesTheCurrentParticipantsMembership()
    {
        var (room, round, guest) = PrepareRound();
        var lookup = new ReviewRoomLookup(room, round);
        var access = new ReviewMembership(new CurrentParticipant(guest.ParticipantId), lookup);
        var store = new ReviewRoundStore(round);
        var handler = new SubmitReviewVoteHandler(access, new CastRoundVoteHandler(store, new FixedClock(round.EndsAt)));

        var voterId = await handler.HandleAsync(room.Code, round.Id, room.HostMemberId, "city", false, CancellationToken.None);

        voterId.Should().Be(guest.Id);
        var vote = round.Votes.Should().ContainSingle().Which;
        vote.VoterId.Should().Be(guest.Id);
        vote.IsRejection.Should().BeTrue();
    }

    [TestCase(false)]
    [TestCase(true)]
    public void SubmitVote_RejectsMissingIdentityOrWrongRoomWithoutWriting(bool hasIdentity)
    {
        var (room, round, guest) = PrepareRound();
        var lookup = new ReviewRoomLookup(room, round);
        var access = new ReviewMembership(new CurrentParticipant(hasIdentity ? guest.ParticipantId : null), lookup);
        var store = new ReviewRoundStore(round);
        var handler = new SubmitReviewVoteHandler(access, new CastRoundVoteHandler(store, new FixedClock(round.EndsAt)));

        var error = Assert.ThrowsAsync<ApplicationRequestException>(
            async () => await handler.HandleAsync("wrong-room", round.Id, room.HostMemberId, "city", false, CancellationToken.None));

        error!.Failure.Should().Be(hasIdentity ? ApplicationRequestFailure.NotFound : ApplicationRequestFailure.Unauthorized);
        store.UpdateCount.Should().Be(0);
    }

    private static (Room Room, Round Round, RoomMember Guest) PrepareRound(bool guestAnswersCity = true)
    {
        var configuration = RoomConfiguration.Create(columns: [new("city", "City"), new("country", "Country")]);
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", configuration);
        room.Join(Guid.NewGuid());
        var guest = room.Members[1];
        var round = Round.Start(room, new DateTimeOffset(2026, 12, 11, 12, 0, 0, TimeSpan.Zero));
        round.SaveDraft(room.HostMemberId, [new("city", "Niš"), new("country", "Serbia")], round.StartedAt);
        round.SaveDraft(guest.Id, guestAnswersCity ? [new("city", "Novi Sad")] : [new("country", "Serbia")], round.StartedAt);
        round.Expire(round.EndsAt);
        return (room, round, guest);
    }

    private sealed record CurrentParticipant(Guid? Id) : ICurrentParticipant;

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class ReviewRoomLookup(Room room, Round round) : IReviewRoomLookup
    {
        public Task<Guid?> FindRoundMemberIdAsync(Guid roundId, string roomCode, Guid participantId, CancellationToken cancellationToken)
            => Task.FromResult(roundId == round.Id && roomCode == room.Code
                ? room.Members.SingleOrDefault(member => member.ParticipantId == participantId)?.Id
                : null);

        public Task<string?> FindColumnLabelAsync(Guid roomId, string columnKey, CancellationToken cancellationToken)
            => Task.FromResult<string?>(room.Columns.Single(column => column.Key == columnKey).Label);
    }

    private sealed class ReviewRoundStore(Round round) : IRoundReviewReader, IRoundVoteStore
    {
        public int LoadCount { get; private set; }
        public int UpdateCount { get; private set; }

        public Task<Round?> LoadAsync(Guid roundId, CancellationToken cancellationToken)
        {
            LoadCount++;
            return Task.FromResult<Round?>(round);
        }

        public Task UpdateVoteAsync(Guid roundId, Guid voterId, Func<Round, RoundReviewStarted?> update,
            CancellationToken cancellationToken = default)
        {
            UpdateCount++;
            return Task.FromResult(update(round));
        }
    }
}
