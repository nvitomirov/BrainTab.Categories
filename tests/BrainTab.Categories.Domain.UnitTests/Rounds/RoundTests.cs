using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Domain.UnitTests.Rounds;

public class RoundTests
{
    [TestCase("en", "A B C D E F G H I J K L M N O P Q R S T U V W X Y Z", "Č Ć Dž Đ Lj Nj Š Ž")]
    [TestCase("sr-Latn", "A B C Č Ć D Dž Đ E F G H I J K L Lj M N Nj O P R S Š T U V Z Ž", "Q W X Y")]
    public void GameLanguage_CopiedRoomUsesExactlyItsAlphabet(string language, string allowed, string rejected)
    {
        var room = Room.Create(Guid.NewGuid(), "ABC123", TestGame.Configuration(gameLanguage: language));
        room.Configuration.GameLanguage.Should().Be(language);
        var letters = allowed.Split(' ');
        room.Configuration.Alphabet.Should().Equal(letters);
        foreach (var letter in letters)
            Round.Start(room, DateTimeOffset.UnixEpoch, letter).Letter.Should().Be(letter);
        foreach (var letter in rejected.Split(' '))
        {
            Action start = () => Round.Start(room, DateTimeOffset.UnixEpoch, letter);
            start.Should().Throw<ArgumentException>().WithParameterName("letter");
        }
    }

    [Test]
    public void DrawNeverRepeatsWithinOneRoomAndFreshRoomCanUseTheSameLetter()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), "ABC123");
        var now = DateTimeOffset.UnixEpoch;
        Round.Start(room, now, "Lj").Letter.Should().Be("Lj");
        Action repeat = () => Round.Start(room, now.AddMinutes(2), "Lj");
        repeat.Should().Throw<InvalidOperationException>();
        Round.Start(TestGame.CreateRoom(Guid.NewGuid(), "DEF123"), now, "Lj").Letter.Should().Be("Lj");
    }

    [Test]
    public void PreviewPreventsAnswerEntryUntilTheHostConfirms()
    {
        var room = Room.Create(Guid.NewGuid(), "ABC123", RoomConfiguration.Create(
            TestGame.Serbian, new RoomSelection(previewLetters: true)));
        var now = DateTimeOffset.UnixEpoch;
        var round = Round.Start(room, now, "Ć");
        round.Phase.ToString().Should().Be("Preview");
        Action save = () => round.SaveAnswer(room.HostMemberId, new RoundAnswer("city", "Ćuprija"), now);
        save.Should().Throw<InvalidOperationException>();
    }

    [Test]
    public void PreviewRedrawConsumesBothLettersAndAnsweringStartsWithFullDuration()
    {
        var selection = new RoomSelection(excludedLetters: TestGame.Serbian.Alphabet.Except(["Ć", "Lj"]).ToArray(),
            previewLetters: true);
        var room = Room.Create(Guid.NewGuid(), "ABC123", RoomConfiguration.Create(TestGame.Serbian, selection));
        var now = DateTimeOffset.UnixEpoch;
        var round = Round.Start(room, now, "Ć");
        round.CanRedraw(room, now).Should().BeTrue();
        round.Redraw(room, now.AddSeconds(2));
        round.DiscardedLetter.Should().Be("Ć");
        round.Letter.Should().Be("Lj");
        round.CanRedraw(room, now).Should().BeFalse();
        room.RemainingLetters().Should().BeEmpty();
        var confirmed = now.AddSeconds(3);
        round.ConfirmPreview(confirmed, room.Configuration.RoundDuration);
        round.StartedAt.Should().Be(confirmed);
        round.EndsAt.Should().Be(confirmed + room.Configuration.RoundDuration);
        round.Phase.Should().Be(RoundPhase.Answering);
        round.SaveAnswer(room.HostMemberId, new("city", "Ljubljana"), confirmed);
        Action repeat = () => round.ConfirmPreview(confirmed, room.Configuration.RoundDuration);
        repeat.Should().Throw<InvalidOperationException>();
    }

    [Test]
    public void DrawUsesHistoricalLettersRestoredFromPersistence()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), "ABC123");
        room.RestoreDrawnLetters(room.Configuration.Alphabet.Except(["Dž"]));
        Round.Start(room, DateTimeOffset.UnixEpoch).Letter.Should().Be("Dž");
        room.RemainingLetters().Should().BeEmpty();
        Action exhausted = () => Round.Start(room, DateTimeOffset.UnixEpoch.AddMinutes(2));
        exhausted.Should().Throw<InvalidOperationException>();
    }

    [Test]
    public void GameLanguage_OnlyLocalizesBuiltInKeysForLanguageAwareClients()
    {
        RoomColumn[] columns = [new("custom-1", "City"), new("city", "Mesto"), new("custom-2", "Grad")];
        TestGame.Configuration(columns: columns, gameLanguage: "sr-Latn").Columns
            .Should().Equal(columns[0], new RoomColumn("city", "Grad"), columns[2]);
        TestGame.Configuration(columns: columns).Columns.Should().Equal(columns);
    }

    [TestCase("Č")]
    [TestCase("Ć")]
    [TestCase("Dž")]
    [TestCase("Đ")]
    [TestCase("Lj")]
    [TestCase("Nj")]
    [TestCase("Š")]
    [TestCase("Ž")]
    public void Start_KeepsTheSelectedLetterThroughoutReview(string letter)
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), "ABC123");
        var round = Round.Start(room, DateTimeOffset.UnixEpoch, letter);
        round.Expire(round.EndsAt);
        round.Letter.Should().Be(letter);
    }

    [TestCase("")]
    [TestCase("AB")]
    [TestCase("X")]
    [TestCase("Dz")]
    [TestCase("Q")]
    public void Start_RejectsInvalidLetters(string letter)
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), "ABC123");
        Action start = () => Round.Start(room, DateTimeOffset.UnixEpoch, letter);
        start.Should().Throw<ArgumentException>().WithParameterName("letter")
            .WithMessage("Choose a letter from the current alphabet.*");
    }

    [Test]
    public void SaveAnswer_ChangesOnlyTheRequestedCell()
    {
        var (round, ana, marko) = StartRound();
        round.SaveDraft(ana, [new("city", "Paris"), new("country", "Portugal")], round.StartedAt);
        round.SaveAnswer(ana, new("city", " Porto "), round.StartedAt);
        round.GetSubmission(ana).Answers.Should().BeEquivalentTo(
            new[] { new RoundAnswer("city", " Porto "), new RoundAnswer("country", "Portugal") });
        round.GetSubmission(marko).Answers.Should().BeEmpty();
        round.SaveAnswer(ana, new("city", ""), round.StartedAt);
        round.GetSubmission(ana).Answers.Should().Equal(new RoundAnswer("country", "Portugal"));
    }

    [TestCase("")]
    [TestCase("Oslo")]
    public void SaveAnswer_RequiresAConfiguredColumnEvenWhenClearing(string text)
    {
        var (round, ana, _) = StartRound();
        Action edit = () => round.SaveAnswer(ana, new("unknown", text), round.StartedAt);
        edit.Should().Throw<ArgumentException>();
    }

    [Test]
    public void SaveAnswer_RejectsEditsDuringEarlyReview()
    {
        var (round, ana, marko) = StartRound();
        round.SubmitAnswers(ana, [], round.StartedAt);
        round.SubmitAnswers(marko, [], round.StartedAt);
        Action edit = () => round.SaveAnswer(ana, new("city", "Oslo"), round.StartedAt);
        edit.Should().Throw<InvalidOperationException>();
    }

    [Test]
    public void SubmitSavedAnswers_RecognizesOnlyTheFirstSubmissionWithoutShorteningTheDeadline()
    {
        var (round, ana, marko) = StartRound();
        var deadline = round.EndsAt;
        round.SaveAnswer(ana, new("city", "Niš"), round.StartedAt);
        var first = round.SubmitSavedAnswers(ana, round.StartedAt);
        first.IsFirstSubmission.Should().BeTrue();
        first.Review.Should().BeNull();
        round.EndsAt.Should().Be(deadline);
        round.GetSubmission(ana).Answers.Should().Equal(new RoundAnswer("city", "Niš"));
        var last = round.SubmitSavedAnswers(marko, round.StartedAt);
        last.IsFirstSubmission.Should().BeFalse();
        last.Review.Should().NotBeNull();
    }

    [Test]
    public void Start_SetsTheDeadlineFromTheRoomConfiguration()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), "K7M4PX");
        var startedAt = new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);

        var round = Round.Start(room, startedAt);

        round.Id.Should().NotBeEmpty();
        round.RoomId.Should().Be(room.Id);
        round.StartedAt.Should().Be(startedAt);
        round.EndsAt.Should().Be(new DateTimeOffset(2026, 12, 2, 12, 1, 30, TimeSpan.Zero));
    }

    [Test]
    public void Expire_AtTheDeadlineOpensReviewWithSubmittedAndSavedDraftAnswers()
    {
        var (round, ana, marko) = StartRound();
        var beforeDeadline = round.EndsAt.AddSeconds(-1);
        var anaAnswers = new[] { new RoundAnswer("country", "Serbia") };
        var markoDraft = new[] { new RoundAnswer("country", "Sweden") };
        round.SubmitAnswers(ana, anaAnswers, beforeDeadline).Should().BeNull();
        round.SaveDraft(marko, markoDraft, beforeDeadline);

        round.Expire(beforeDeadline).Should().BeNull();
        var review = round.Expire(round.EndsAt)!;

        review.CategoryKey.Should().Be("country");
        review.ReviewEndsAt.Should().Be(round.EndsAt.AddSeconds(15));
        round.Phase.Should().Be(RoundPhase.Reviewing);
        round.GetSubmission(ana).Answers.Should().Equal(anaAnswers);
        round.GetSubmission(marko).Answers.Should().Equal(markoDraft);
        Action edit = () => round.SaveDraft(marko, [], round.EndsAt);
        edit.Should().Throw<InvalidOperationException>();
        round.Expire(round.EndsAt).Should().BeNull();
    }

    [Test]
    public void SubmitAnswers_LastParticipantOpensReviewBeforeTheDeadline()
    {
        var (round, ana, marko) = StartRound();
        var submittedAt = round.EndsAt.AddSeconds(-10);
        round.SubmitAnswers(ana, [new("country", "Serbia")], submittedAt).Should().BeNull();

        var review = round.SubmitAnswers(marko, [new("country", "Sweden")], submittedAt)!;

        round.Phase.Should().Be(RoundPhase.Reviewing);
        review.ReviewEndsAt.Should().Be(submittedAt.AddSeconds(15));
        round.Expire(round.EndsAt).Should().BeNull();
    }

    [Test]
    public void AnswerWrites_AtTheDeadlineAreRejectedEvenBeforeExpirationRuns()
    {
        var (round, ana, marko) = StartRound();

        Action save = () => round.SaveDraft(ana, [], round.EndsAt);
        Action submit = () => round.SubmitAnswers(marko, [], round.EndsAt);

        save.Should().Throw<InvalidOperationException>();
        submit.Should().Throw<InvalidOperationException>();
        round.Phase.Should().Be(RoundPhase.Answering);
    }

    [Test]
    public void SaveDraft_AfterSubmissionCannotReplaceFinalAnswers()
    {
        var (round, ana, _) = StartRound();
        var submittedAt = round.EndsAt.AddSeconds(-10);
        var finalAnswers = new[] { new RoundAnswer("country", "Serbia") };
        round.SubmitAnswers(ana, finalAnswers, submittedAt);

        Action edit = () => round.SaveDraft(ana, [], submittedAt.AddSeconds(1));

        edit.Should().Throw<InvalidOperationException>();
        round.GetSubmission(ana).Answers.Should().Equal(finalAnswers);
    }

    [Test]
    public void Voting_RejectsIneligibleVotesAndVotesAtTheDeadline()
    {
        var (round, ana, marko) = StartRound();
        round.SaveDraft(ana, [new("country", "Serbia")], round.StartedAt);
        round.SaveDraft(marko, [new("country", " ")], round.StartedAt);
        var review = round.Expire(round.EndsAt)!;
        var now = review.ReviewStartedAt;

        Assert.Throws<RoundVoteRejectedException>(() => round.CastVote("city", marko, ana, true, now));
        Assert.Throws<RoundVoteRejectedException>(() => round.CastVote("country", ana, ana, true, now));
        Assert.Throws<RoundVoteRejectedException>(() => round.CastVote("country", ana, marko, true, now));
        Assert.Throws<RoundVoteRejectedException>(() => round.CastVote("country", Guid.NewGuid(), ana, true, now));
        Assert.Throws<RoundVoteRejectedException>(() => round.CastVote("country", marko, ana, true, review.ReviewEndsAt));
        round.Votes.Should().BeEmpty();
    }

    [Test]
    public void Voting_RequiresMoreThanHalfOfAllEligibleVotersToRejectAnAnswer()
    {
        var configuration = TestGame.Configuration(playerCapacity: 5, columns: [new("country", "Country")]);
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", configuration);
        for (var index = 0; index < 4; index++)
        {
            room.Join(Guid.NewGuid());
        }

        var round = Round.Start(room, new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero));
        var authorId = room.HostMemberId;
        var voters = room.Members.Where(member => member.Id != authorId).Select(member => member.Id).ToArray();
        round.SaveDraft(authorId, [new("country", "Serbia")], round.StartedAt);
        round.Expire(round.EndsAt);

        round.IsAnswerRejected("country", authorId).Should().BeFalse();
        round.CastVote("country", voters[0], authorId, true, round.EndsAt);
        round.CastVote("country", voters[1], authorId, true, round.EndsAt);
        round.IsAnswerRejected("country", authorId).Should().BeFalse();
        round.CastVote("country", voters[2], authorId, true, round.EndsAt);
        round.IsAnswerRejected("country", authorId).Should().BeTrue();
        Assert.Throws<RoundVoteRejectedException>(() => round.CastVote("country", voters[2], authorId, false, round.EndsAt));
        round.Votes.Should().HaveCount(3);
    }

    [Test]
    public void Review_WaitsForLastVoteThenShowsEmptyCityForThreeSeconds()
    {
        var (round, ana, marko) = StartRound();
        round.SaveDraft(ana, [new("country", "Serbia")], round.StartedAt);
        round.SaveDraft(marko, [new("country", "Spain")], round.StartedAt);
        var now = round.Expire(round.EndsAt)!.ReviewStartedAt;
        round.CastVote("country", marko, ana, false, now);
        round.AdvanceReview(now).Should().BeNull();
        round.CastVote("country", ana, marko, true, now);
        round.AdvanceReview(now)!.CategoryKey.Should().Be("city");
        round.ReviewEndsAt.Should().Be(now.AddSeconds(3));
        round.AdvanceReview(now.AddSeconds(2));
        round.ReviewCompletedAt.Should().BeNull();
        round.AdvanceReview(now.AddSeconds(3));
        round.ReviewCompletedAt.Should().Be(now.AddSeconds(3));
    }

    [Test]
    public void Review_TimeoutThenLastVoteCompletesRoundWithoutWaitingForBlankAnswer()
    {
        var (round, ana, marko) = StartRound();
        round.SaveDraft(ana, [new("country", "Serbia"), new("city", "Sofia")], round.StartedAt);
        var first = round.Expire(round.EndsAt)!;
        var now = first.ReviewEndsAt;
        var city = round.AdvanceReview(now)!;
        city.ReviewEndsAt.Should().Be(now.AddSeconds(15));
        round.CastVote("city", marko, ana, false, now);
        round.AdvanceReview(now);
        round.ReviewCompletedAt.Should().Be(now);
    }

    private static (Round Round, Guid Ana, Guid Marko) StartRound()
    {
        var configuration = TestGame.Configuration(columns: [new("country", "Država"), new("city", "Grad")]);
        var room = Room.Create(Guid.NewGuid(), "K7M4PX", configuration);
        room.Join(Guid.NewGuid());
        var startedAt = new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero);

        return (Round.Start(room, startedAt), room.HostMemberId, room.Members[1].Id);
    }
}
