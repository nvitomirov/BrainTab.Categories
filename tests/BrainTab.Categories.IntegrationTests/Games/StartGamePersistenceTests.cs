using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rounds.Commands.SaveRoundDraft;
using BrainTab.Categories.Application.Rounds.Commands.SubmitRoundAnswers;
using BrainTab.Categories.Application.Rounds.Commands.ExpireRound;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rooms.Events;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Games;
using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using FluentAssertions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using System.Data.Common;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Games;

public class StartGamePersistenceTests
{
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);

    private PostgreSqlContainer? _postgres;
    private DbContextOptions<CategoriesDbContext> _options = null!;

    [OneTimeSetUp]
    public async Task SetUpDatabase()
    {
        _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await _postgres.StartAsync();
        _options = new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(_postgres.GetConnectionString())
            .Options;

        await using var db = new CategoriesDbContext(_options);
        await db.Database.MigrateAsync();
    }

    [OneTimeTearDown]
    public async Task TearDownDatabase()
    {
        if (_postgres is not null)
        {
            await _postgres.DisposeAsync();
        }
    }

    [Test]
    public async Task Start_AtMaximumRoomVersionLeavesTheLobbyAndOutboxIntact()
    {
        var room = await SaveLobbyAsync();
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlAsync($"UPDATE rooms SET version = {int.MaxValue} WHERE id = {room.Id}");

        Func<Task> start = () => StartAsync(room);
        await start.Should().ThrowAsync<GameStartConflictException>();

        var saved = await RoomStoreFactory.Create(db).LoadRoomAsync(room.Id);
        saved!.Value.Version.Should().Be(int.MaxValue);
        saved.Value.Room.Status.Should().Be(RoomStatus.Lobby);
        (await ReadRoundsAsync(db, room.Id)).Should().BeEmpty();
        (await ReadOutboxMessagesAsync(db, room.Id)).Should().BeEmpty();
    }

    [Test]
    public async Task HandleAsync_PersistsTheStartedRoomItsFirstRoundAndTheOutboxMessage()
    {
        var room = await SaveLobbyAsync();

        var result = await StartAsync(room);

        await using var verificationDb = new CategoriesDbContext(_options);
        var saved = await RoomStoreFactory.Create(verificationDb).LoadRoomAsync(room.Id);
        saved.Should().NotBeNull();
        saved!.Value.Room.Status.Should().Be(RoomStatus.InGame);
        saved.Value.Room.HostMemberId.Should().Be(room.HostMemberId);
        saved.Value.Room.Members.Select(member => member.Id)
            .Should().Equal(room.Members.Select(member => member.Id));
        saved.Value.Room.Configuration.Columns.Should().Equal(room.Configuration.Columns);
        saved.Value.Room.PlayerJoinedEvents.Should().BeEmpty();
        saved.Value.Version.Should().Be(2);

        var rounds = await ReadRoundsAsync(verificationDb, room.Id);
        var firstRound = rounds.Should().ContainSingle().Which;
        firstRound.Id.Should().Be(result.FirstRound.Id);
        firstRound.Number.Should().Be(1);
        firstRound.StartedAt.Should().Be(StartedAt);
        firstRound.EndsAt.Should().Be(new DateTimeOffset(2026, 12, 3, 12, 2, 0, TimeSpan.Zero));
        var round = await verificationDb.Set<Round>().AsNoTracking().SingleAsync(round => round.Id == firstRound.Id);
        round.Submissions.Select(submission => submission.MemberId)
            .Should().BeEquivalentTo(room.Members.Select(member => member.Id));
        round.Categories.OrderBy(category => category.Position).Select(category => category.Key)
            .Should().Equal(room.Columns.Select(column => column.Key));
        round.ReviewDuration.Should().Be(room.Configuration.ReviewDurationPerCategory);
        result.Event.RoomId.Should().Be(room.Id);

        var messages = await ReadOutboxMessagesAsync(verificationDb, room.Id);
        var message = messages.Should().ContainSingle().Which;
        message.Id.Should().NotBeEmpty();
        message.EventType.Should().Be(nameof(GameStarted));
        message.RoomId.Should().Be(room.Id);
        message.RoundId.Should().Be(firstRound.Id);
        message.OccurredAt.Should().Be(StartedAt);
        message.ProcessedAt.Should().BeNull();
    }

    [Test]
    public async Task AddRoomAsync_PersistsSeparateRoomsCreatedWithTheSameConfiguration()
    {
        var configuration = RoomConfiguration.Create();
        var first = Room.Create(Guid.NewGuid(), Guid.NewGuid().ToString("N"), configuration);
        var second = Room.Create(Guid.NewGuid(), Guid.NewGuid().ToString("N"), configuration);
        await using (var db = new CategoriesDbContext(_options))
        {
            var store = RoomStoreFactory.Create(db);
            await store.AddRoomAsync(first);
            await store.AddRoomAsync(second);
        }

        await using var verificationDb = new CategoriesDbContext(_options);
        var verificationStore = RoomStoreFactory.Create(verificationDb);
        var savedFirst = (await verificationStore.LoadRoomAsync(first.Id))!.Value.Room;
        var savedSecond = (await verificationStore.LoadRoomAsync(second.Id))!.Value.Room;

        savedFirst.Columns.Should().Equal(configuration.Columns);
        savedSecond.Columns.Should().Equal(configuration.Columns);
        savedFirst.HostMemberId.Should().Be(first.HostMemberId);
        savedSecond.HostMemberId.Should().Be(second.HostMemberId);
    }

    [Test]
    public async Task HandleAsync_RollsBackTheRoomChangeWhenTheRoundInsertFails()
    {
        var room = await SaveLobbyAsync();
        var existingRoundId = Guid.NewGuid();
        await using (var db = new CategoriesDbContext(_options))
        {
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO rounds (id, room_id, round_number, started_at, ends_at, letter)
                VALUES ({existingRoundId}, {room.Id}, 1, {StartedAt}, {StartedAt.AddMinutes(2)}, 'A')
                """);
        }

        Func<Task> start = () => StartAsync(room);

        await start.Should().ThrowAsync<DbUpdateException>();
        await using var verificationDb = new CategoriesDbContext(_options);
        var saved = await RoomStoreFactory.Create(verificationDb).LoadRoomAsync(room.Id);
        saved!.Value.Room.Status.Should().Be(RoomStatus.Lobby);
        saved.Value.Version.Should().Be(1);
        var rounds = await ReadRoundsAsync(verificationDb, room.Id);
        rounds.Should().ContainSingle().Which.Id.Should().Be(existingRoundId);
        (await ReadOutboxMessagesAsync(verificationDb, room.Id)).Should().BeEmpty();
    }

    [Test]
    public async Task HandleAsync_RollsBackRoomAndRoundWhenTheOutboxInsertFails()
    {
        var room = await SaveLobbyAsync();
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE outbox_messages
            ADD CONSTRAINT reject_game_started_for_test CHECK (event_type <> 'GameStarted') NOT VALID
            """);

        try
        {
            Func<Task> start = () => StartAsync(room);
            var failure = await start.Should().ThrowAsync<DbUpdateException>();
            var databaseError = failure.Which.InnerException.Should().BeOfType<PostgresException>().Which;
            databaseError.SqlState.Should().Be(PostgresErrorCodes.CheckViolation);
            databaseError.ConstraintName.Should().Be("reject_game_started_for_test");
        }
        finally
        {
            await db.Database.ExecuteSqlRawAsync(
                "ALTER TABLE outbox_messages DROP CONSTRAINT reject_game_started_for_test");
        }

        var saved = await RoomStoreFactory.Create(db).LoadRoomAsync(room.Id);
        saved!.Value.Room.Status.Should().Be(RoomStatus.Lobby);
        saved.Value.Version.Should().Be(1);
        (await ReadRoundsAsync(db, room.Id)).Should().BeEmpty();
        (await ReadOutboxMessagesAsync(db, room.Id)).Should().BeEmpty();
    }

    [Test]
    public async Task StartFromTwoLoadedVersions_PersistsExactlyOneRoundAndOneOutboxMessage()
    {
        var room = await SaveLobbyAsync();
        await using var firstDb = new CategoriesDbContext(_options);
        await using var secondDb = new CategoriesDbContext(_options);
        var firstStore = new GameStore(firstDb);
        var secondStore = new GameStore(secondDb);
        var first = (await firstStore.LoadRoomAsync(room.Id))!.Value;
        var second = (await secondStore.LoadRoomAsync(room.Id))!.Value;

        var outcomes = await Task.WhenAll(
            TryStartAsync(new GameStoreWithLoadedRoom(firstStore, first), room),
            TryStartAsync(new GameStoreWithLoadedRoom(secondStore, second), room));

        outcomes.Should().ContainSingle(outcome => outcome);
        await using var verificationDb = new CategoriesDbContext(_options);
        var saved = await RoomStoreFactory.Create(verificationDb).LoadRoomAsync(room.Id);
        saved!.Value.Room.Status.Should().Be(RoomStatus.InGame);
        saved.Value.Version.Should().Be(2);
        var rounds = await ReadRoundsAsync(verificationDb, room.Id);
        var round = rounds.Should().ContainSingle().Which;
        var messages = await ReadOutboxMessagesAsync(verificationDb, room.Id);
        messages.Should().ContainSingle().Which.RoundId.Should().Be(round.Id);
    }

    [Test]
    public async Task SaveDraft_CanReloadAndClearAnswers()
    {
        var room = await SaveLobbyAsync();
        var round = (await StartAsync(room)).FirstRound;
        var handler = new SaveRoundDraftHandler(new RoundStore(_options), new FixedClock(StartedAt));
        var answer = new RoundAnswer("city", "Beograd");

        await handler.HandleAsync(round.Id, room.HostMemberId, [answer]);
        (await ReloadRoundAsync(round.Id)).GetSubmission(room.HostMemberId).Answers.Should().Equal(answer);

        await handler.HandleAsync(round.Id, room.HostMemberId, []);
        var saved = await ReloadRoundAsync(round.Id);
        saved.GetSubmission(room.HostMemberId).Answers.Should().BeEmpty();
        saved.Phase.Should().Be(RoundPhase.Answering);
        await using var db = new CategoriesDbContext(_options);
        (await ReadOutboxMessagesAsync(db, room.Id)).Should().ContainSingle().Which.EventType.Should().Be(nameof(GameStarted));
    }

    [Test]
    public async Task FinalSubmissionAndExpiration_StartReviewOnlyOnce()
    {
        var room = await SaveLobbyAsync();
        var round = (await StartAsync(room)).FirstRound;
        var store = new RoundStore(_options);
        var submit = new SubmitRoundAnswersHandler(store, new FixedClock(round.EndsAt.AddSeconds(-1)));
        var expire = new ExpireRoundHandler(store, new FixedClock(round.EndsAt));
        var lastMember = room.Members.Single(member => member.Id != room.HostMemberId);
        await submit.HandleAsync(round.Id, room.HostMemberId, [new("country", "Srbija")]);

        var submission = TrySubmitLastAsync();
        var expiration = expire.HandleAsync(round.Id);
        await Task.WhenAll(submission, expiration);

        new[] { await submission, await expiration }.OfType<RoundReviewStarted>().Should().ContainSingle();
        (await expire.HandleAsync(round.Id)).Should().BeNull();
        var saved = await ReloadRoundAsync(round.Id);
        saved.Phase.Should().Be(RoundPhase.Reviewing);
        saved.GetSubmission(room.HostMemberId).SubmittedAt.Should().Be(round.EndsAt.AddSeconds(-1));
        await using var db = new CategoriesDbContext(_options);
        (await ReadOutboxMessagesAsync(db, room.Id))
            .Should().ContainSingle(message => message.EventType == nameof(RoundReviewStarted));

        async Task<RoundReviewStarted?> TrySubmitLastAsync()
        {
            try
            {
                return await submit.HandleAsync(round.Id, lastMember.Id, [new("city", "Beograd")]);
            }
            catch (InvalidOperationException exception) when (exception.Message == "Answer entry is closed.")
            {
                return null;
            }
        }
    }

    [Test]
    public async Task FinalSubmission_RollsBackAnswersAndReviewWhenOutboxInsertFails()
    {
        var room = await SaveLobbyAsync();
        var round = (await StartAsync(room)).FirstRound;
        var submit = new SubmitRoundAnswersHandler(new RoundStore(_options), new FixedClock(StartedAt));
        var lastMember = room.Members.Single(member => member.Id != room.HostMemberId);
        await submit.HandleAsync(round.Id, room.HostMemberId, []);
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE outbox_messages ADD CONSTRAINT reject_round_review_for_test
            CHECK (event_type <> 'RoundReviewStarted') NOT VALID
            """);
        try
        {
            var exception = Assert.ThrowsAsync<DbUpdateException>(
                async () => await submit.HandleAsync(round.Id, lastMember.Id, [new("city", "Beograd")]));
            ((PostgresException)exception!.InnerException!).ConstraintName.Should().Be("reject_round_review_for_test");
            var saved = await ReloadRoundAsync(round.Id);
            saved.Phase.Should().Be(RoundPhase.Answering);
            saved.GetSubmission(lastMember.Id).SubmittedAt.Should().BeNull();
            saved.GetSubmission(lastMember.Id).Answers.Should().BeEmpty();
        }
        finally
        {
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE outbox_messages DROP CONSTRAINT reject_round_review_for_test");
        }
    }

    [Test]
    public async Task RoundExpirationWorkers_SkipLockedRoundAndPickItUpAfterRelease()
    {
        var lockedRoom = await SaveLobbyAsync();
        var locked = (await StartAsync(lockedRoom, StartedAt.AddSeconds(-1))).FirstRound;
        var room = await SaveLobbyAsync();
        var overdue = (await StartAsync(room)).FirstRound;
        var futureRoom = await SaveLobbyAsync();
        var future = (await StartAsync(futureRoom, overdue.EndsAt)).FirstRound;
        var draft = new RoundAnswer("city", "Beograd");
        await new SaveRoundDraftHandler(new RoundStore(_options), new FixedClock(StartedAt))
            .HandleAsync(overdue.Id, room.HostMemberId, [draft]);

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDbContext<CategoriesDbContext>(options => options.UseNpgsql(_postgres!.GetConnectionString()));
        services.AddSingleton<TimeProvider>(new FixedClock(overdue.EndsAt));
        services.AddRoundExpiration();
        await using var firstHost = services.BuildServiceProvider();
        await using var secondHost = services.BuildServiceProvider();
        var workers = new[] { firstHost.GetRequiredService<IHostedService>(), secondHost.GetRequiredService<IHostedService>() };

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await using var lockDb = new CategoriesDbContext(_options);
        await using var hold = await lockDb.Database.BeginTransactionAsync(timeout.Token);
        await lockDb.Database.SqlQuery<Guid>($"""
            SELECT id FROM rounds WHERE id = {locked.Id} FOR UPDATE
            """).ToListAsync(timeout.Token);
        try
        {
            await Task.WhenAll(workers.Select(worker => worker.StartAsync(timeout.Token)));
            while ((await ReloadRoundAsync(overdue.Id)).Phase == RoundPhase.Answering)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(50), timeout.Token);
            }

            (await ReloadRoundAsync(locked.Id)).Phase.Should().Be(RoundPhase.Answering);
            await hold.RollbackAsync(timeout.Token);
            while ((await ReloadRoundAsync(locked.Id)).Phase == RoundPhase.Answering)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(50), timeout.Token);
            }
        }
        finally
        {
            await Task.WhenAll(workers.Select(worker => worker.StopAsync(CancellationToken.None)));
        }

        var saved = await ReloadRoundAsync(overdue.Id);
        saved.GetSubmission(room.HostMemberId).Answers.Should().Equal(draft);
        (await ReloadRoundAsync(future.Id)).Phase.Should().Be(RoundPhase.Answering);
        await using var db = new CategoriesDbContext(_options);
        (await ReadOutboxMessagesAsync(db, room.Id))
            .Should().ContainSingle(message => message.EventType == nameof(RoundReviewStarted));
        (await ReadOutboxMessagesAsync(db, lockedRoom.Id))
            .Should().ContainSingle(message => message.EventType == nameof(RoundReviewStarted));
        (await ReadOutboxMessagesAsync(db, futureRoom.Id))
            .Should().ContainSingle().Which.EventType.Should().Be(nameof(GameStarted));
    }

    private async Task<(Room Room, Round Round, Guid Guest, RoundReviewStarted Review)> LastVoteAsync()
    {
        var room = await SaveLobbyAsync();
        var round = (await StartAsync(room)).FirstRound;
        var store = new RoundStore(_options);
        await new SaveRoundDraftHandler(store, new FixedClock(StartedAt))
            .HandleAsync(round.Id, room.HostMemberId, [new("city", "Paris")]);
        var first = await new ExpireRoundHandler(store, new FixedClock(round.EndsAt)).HandleAsync(round.Id);
        var last = await store.UpdateAsync(round.Id, r => r.AdvanceReview(first!.ReviewEndsAt));
        last!.CategoryKey.Should().Be("city");
        return (room, round, room.Members.Single(m => m.Id != room.HostMemberId).Id, last);
    }

    private sealed class CommitGate : DbTransactionInterceptor
    {
        public TaskCompletionSource<int> Waiting { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<InterceptionResult> TransactionCommittingAsync(
            DbTransaction transaction, TransactionEventData eventData, InterceptionResult result,
            CancellationToken cancellationToken = default)
        {
            Waiting.TrySetResult(((NpgsqlConnection)transaction.Connection!).ProcessID);
            await Release.Task.WaitAsync(cancellationToken);
            return result;
        }
    }

    private static HttpClient Voter(WebApplicationFactory<Program> app, Room room, Guid memberId)
    {
        var client = app.CreateClient();
        var participant = room.Members.Single(m => m.Id == memberId).ParticipantId;
        client.DefaultRequestHeaders.Add(TestParticipantAuthentication.Header, participant.ToString());
        return client;
    }

    private static string VotePath(Room room, Round round, Guid author)
        => $"/api/rooms/{room.Code}/rounds/{round.Id}/reviews/{author}/votes";

    private async Task WaitForBlockedVoteAsync(CommitGate gate, Task vote, CancellationToken token)
    {
        try
        {
            var pid = await gate.Waiting.Task.WaitAsync(token);
            await using var monitor = new CategoriesDbContext(_options);
            while (!vote.IsCompleted && !await monitor.Database.SqlQuery<bool>($"""
                SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE {pid} = ANY(pg_blocking_pids(pid))) AS "Value"
                """).SingleAsync(token))
                await Task.Delay(10, token);
            vote.IsCompleted.Should().BeFalse();
        }
        finally { gate.Release.TrySetResult(); }
    }

    [TestCase(true)]
    [TestCase(false)]
    public async Task LastVote_WaitsForFinishOrLeaveAndRejectsStaleMembership(bool finish)
    {
        var (room, round, guest, review) = await LastVoteAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var gate = new CommitGate();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>(_options).AddInterceptors(gate).Options;
        await using var db = new CategoriesDbContext(options);
        var participant = room.Members.Single(m => m.Id == (finish ? room.HostMemberId : guest)).ParticipantId;
        var exit = RoomStoreFactory.Create(db).ExitAsync(participant, room.Code.ToUpperInvariant(), Guid.NewGuid(), finish, timeout.Token);
        if (await Task.WhenAny(exit, gate.Waiting.Task) == exit) await exit;
        await gate.Waiting.Task.WaitAsync(timeout.Token);
        using var app = CreateVotingApp(Environments.Development, review.ReviewStartedAt);
        using var client = Voter(app, room, guest);
        var vote = client.PostAsJsonAsync(VotePath(room, round, room.HostMemberId),
            new { commandId = Guid.NewGuid(), columnId = "city", accepted = true }, timeout.Token);
        await WaitForBlockedVoteAsync(gate, vote, timeout.Token);
        await exit;
        (await vote).StatusCode.Should().Be(HttpStatusCode.NotFound);
        var saved = await ReloadRoundAsync(round.Id);
        saved.Votes.Should().BeEmpty();
        saved.ScoredAt.Should().BeNull();
        (await ReadOutboxMessagesAsync(db, room.Id)).Should().NotContain(m =>
            m.EventType == "ResultsReady" || m.EventType == "RoundReviewCompleted");
    }

    [TestCase(true)]
    [TestCase(false)]
    public async Task LastVote_AfterTimeoutOrCompetingVoteProducesOnlyOneResult(bool timeoutFirst)
    {
        var (room, round, guest, review) = await LastVoteAsync();
        using var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var token = cancellation.Token;
        var gate = new CommitGate();
        var firstStore = new RoundStore(new DbContextOptionsBuilder<CategoriesDbContext>(_options).AddInterceptors(gate).Options);
        using var app = CreateVotingApp(Environments.Development, review.ReviewStartedAt, gate);
        using var client = Voter(app, room, guest);
        var route = VotePath(room, round, room.HostMemberId);
        async Task FirstVoteAsync()
        {
            using var response = await client.PostAsJsonAsync(route,
                new { commandId = Guid.NewGuid(), columnId = "city", accepted = false }, token);
            response.StatusCode.Should().Be(HttpStatusCode.OK);
        }
        Task first = timeoutFirst
            ? firstStore.UpdateAsync(round.Id, r => r.AdvanceReview(review.ReviewEndsAt), token)
            : FirstVoteAsync();
        if (await Task.WhenAny(first, gate.Waiting.Task) == first) await first;
        await gate.Waiting.Task.WaitAsync(token);
        var second = client.PostAsJsonAsync(route,
            new { commandId = Guid.NewGuid(), columnId = "city", accepted = true }, token);
        await WaitForBlockedVoteAsync(gate, second, token);
        await first;
        (await second).StatusCode.Should().Be(HttpStatusCode.Conflict);
        var saved = await ReloadRoundAsync(round.Id);
        saved.Votes.Should().HaveCount(timeoutFirst ? 0 : 1);
        saved.ScoredAt.Should().NotBeNull();
        await using var db = new CategoriesDbContext(_options);
        var events = await ReadOutboxMessagesAsync(db, room.Id);
        events.Should().ContainSingle(m => m.EventType == "ResultsReady");
        events.Should().ContainSingle(m => m.EventType == "RoundReviewCompleted");
        (await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM round_player_results WHERE round_id = {round.Id}")
            .SingleAsync(token)).Should().Be(2);
    }

    [Test]
    public async Task CastVote_ConcurrentLastVotesAdvanceExactlyOneCategory()
    {
        var room = await SaveLobbyAsync();
        var round = (await StartAsync(room)).FirstRound;
        var store = new RoundStore(_options);
        await new SaveRoundDraftHandler(store, new FixedClock(StartedAt))
            .HandleAsync(round.Id, room.HostMemberId, [new("country", "Serbia")]);
        var guestId = room.Members.Single(member => member.Id != room.HostMemberId).Id;
        await new SaveRoundDraftHandler(store, new FixedClock(StartedAt))
            .HandleAsync(round.Id, guestId, [new("country", "Spain")]);
        var review = await new ExpireRoundHandler(store, new FixedClock(round.EndsAt)).HandleAsync(round.Id);
        using var app = CreateVotingApp(Environments.Development, review!.ReviewStartedAt);
        using var guest = Voter(app, room, guestId);
        using var host = Voter(app, room, room.HostMemberId);
        var body = new { commandId = Guid.NewGuid(), columnId = "country", accepted = false };
        var replies = await Task.WhenAll(
            guest.PostAsJsonAsync(VotePath(room, round, room.HostMemberId), body),
            host.PostAsJsonAsync(VotePath(room, round, guestId), body with { accepted = true }));
        replies.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.OK);

        var saved = await ReloadRoundAsync(round.Id);
        saved.Votes.Should().HaveCount(2);
        saved.Votes.Single(v => v.VoterId == guestId).IsRejection.Should().BeTrue();
        saved.GetCurrentReview()!.CategoryKey.Should().Be("city");
    }

    [Test]
    public async Task SubmitVoteOverHttp_ParallelFinalVotesReplayOneReceiptAndOneScore()
    {
        var (room, round, guest, review) = await LastVoteAsync();
        var participant = room.Members.Single(m => m.Id == guest).ParticipantId;
        await using var db = new CategoriesDbContext(_options);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var gate = new CommitGate();
        using var app = CreateVotingApp(Environments.Development, review.ReviewStartedAt, gate);
        using var client = Voter(app, room, guest);
        var route = VotePath(room, round, room.HostMemberId);
        var body = new { commandId = Guid.NewGuid(), accepted = true, columnId = "city" };
        var first = client.PostAsJsonAsync(route, body, timeout.Token);
        if (await Task.WhenAny(first, gate.Waiting.Task) == first)
            Assert.Fail($"Vote returned {(await first).StatusCode} before reaching the commit gate.");
        await gate.Waiting.Task.WaitAsync(timeout.Token);
        var retry = client.PostAsJsonAsync(route, body, timeout.Token);
        await WaitForBlockedVoteAsync(gate, retry, timeout.Token);
        var replies = await Task.WhenAll(first, retry);
        replies.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.OK);
        var receipt = await replies[0].Content.ReadAsStringAsync();
        (await replies[1].Content.ReadAsStringAsync()).Should().Be(receipt);
        (await client.PostAsJsonAsync(route, body with { accepted = false })).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PostAsJsonAsync(route, body with { columnId = "country" })).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PostAsJsonAsync(route, body with { commandId = Guid.NewGuid() })).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await ReloadRoundAsync(round.Id)).Votes.Should().ContainSingle();
        var events = await ReadOutboxMessagesAsync(db, room.Id);
        events.Should().ContainSingle(m => m.EventType == "ResultsReady");
        events.Should().ContainSingle(m => m.EventType == "RoundReviewCompleted");
        (await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM round_player_results WHERE round_id = {round.Id}")
            .SingleAsync()).Should().Be(2);
        (await db.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM room_command_receipts WHERE participant_id = {participant}")
            .SingleAsync()).Should().Be(1);
    }

    [Test]
    public async Task SubmitVoteOverHttp_ReceiptFailureRollsBackFinalVoteAndScoring()
    {
        var (room, round, guest, review) = await LastVoteAsync();
        var participant = room.Members.Single(m => m.Id == guest).ParticipantId;
        await using var db = new CategoriesDbContext(_options);
        using var app = CreateVotingApp(Environments.Development, review.ReviewStartedAt);
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Add(TestParticipantAuthentication.Header, participant.ToString());
        var route = $"/api/rooms/{room.Code}/rounds/{round.Id}/reviews/{room.HostMemberId}/votes";
        var body = new { commandId = Guid.NewGuid(), accepted = true, columnId = "city" };
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE room_command_receipts ADD CONSTRAINT reject_test_vote CHECK (false) NOT VALID");
        try
        {
            (await client.PostAsJsonAsync(route, body)).StatusCode.Should().Be(HttpStatusCode.InternalServerError);
            var saved = await ReloadRoundAsync(round.Id);
            saved.Votes.Should().BeEmpty();
            saved.GetCurrentReview()!.CategoryKey.Should().Be("city");
            saved.ScoredAt.Should().BeNull();
            (await ReadOutboxMessagesAsync(db, room.Id)).Should().NotContain(m =>
                m.EventType == "ResultsReady" || m.EventType == "RoundReviewCompleted");
        }
        finally
        {
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE room_command_receipts DROP CONSTRAINT reject_test_vote");
        }
        (await client.PostAsJsonAsync(route, body)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Test]
    public async Task SubmitVoteOverHttp_ValidatesRequestAndPersistsTheVote()
    {
        var room = await SaveLobbyAsync();
        var round = (await StartAsync(room)).FirstRound;
        var store = new RoundStore(_options);
        await new SaveRoundDraftHandler(store, new FixedClock(StartedAt))
            .HandleAsync(round.Id, room.HostMemberId, [new("country", "Serbia")]);
        var review = await new ExpireRoundHandler(store, new FixedClock(round.EndsAt)).HandleAsync(round.Id);
        var voter = room.Members.Single(member => member.Id != room.HostMemberId);
        var route = $"/api/rooms/{room.Code}/rounds/{round.Id}/reviews/{room.HostMemberId}/votes";
        var body = new { commandId = Guid.NewGuid(), accepted = false, columnId = "country" };

        using var development = CreateVotingApp(Environments.Development, review!.ReviewStartedAt);
        using var client = development.CreateClient();
        (await client.PostAsJsonAsync(route, body)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        client.DefaultRequestHeaders.Add("X-Development-Participant-Id", room.Members[0].ParticipantId.ToString());
        (await client.PostAsJsonAsync(route, body)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        client.DefaultRequestHeaders.Add(TestParticipantAuthentication.Header, voter.ParticipantId.ToString());
        (await client.PostAsJsonAsync(route.Replace(room.Code, "wrong-room"), body))
            .StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await client.PostAsJsonAsync(route, new { commandId = Guid.NewGuid(), columnId = "country" }))
            .StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await client.PostAsJsonAsync(route, new { commandId = Guid.NewGuid(), accepted = true, columnId = "city" }))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);

        using var production = CreateVotingApp(Environments.Production, review.ReviewStartedAt);
        using var productionClient = production.CreateClient();
        productionClient.DefaultRequestHeaders.Add("X-Development-Participant-Id", voter.ParticipantId.ToString());
        (await productionClient.PostAsJsonAsync(route, body)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        (await ReloadRoundAsync(round.Id)).Votes.Should().BeEmpty();
        using var result = await client.PostAsJsonAsync(route, body);
        result.StatusCode.Should().Be(HttpStatusCode.OK);
        result.Headers.Contains("X-Mock-Api").Should().BeFalse();
        using var retry = await client.PostAsJsonAsync(route, body);
        retry.StatusCode.Should().Be(HttpStatusCode.OK);
        (await retry.Content.ReadAsStringAsync()).Should().Be(await result.Content.ReadAsStringAsync());
        (await client.PostAsJsonAsync(route.Replace(room.Code, "ANOTHER"), body))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        using var outsider = development.CreateClient();
        outsider.DefaultRequestHeaders.Add(TestParticipantAuthentication.Header, Guid.NewGuid().ToString());
        (await outsider.PostAsJsonAsync(route, body)).StatusCode.Should().Be(HttpStatusCode.NotFound);
        var vote = (await ReloadRoundAsync(round.Id)).Votes.Should().ContainSingle().Which;
        vote.VoterId.Should().Be(voter.Id);
        vote.AuthorId.Should().Be(room.HostMemberId);
        vote.IsRejection.Should().BeTrue();
    }

    [Test]
    public async Task GetReviewOverHttp_ReturnsOnlyActiveAnswersToRoundMembers()
    {
        var room = await SaveLobbyAsync();
        var round = (await StartAsync(room)).FirstRound;
        var store = new RoundStore(_options);
        var draft = new SaveRoundDraftHandler(store, new FixedClock(StartedAt));
        var host = room.Members.Single(member => member.Id == room.HostMemberId);
        var guest = room.Members.Single(member => member.Id != room.HostMemberId);
        await draft.HandleAsync(round.Id, host.Id, [new("country", "Serbia"), new("city", "Belgrade")]);
        await draft.HandleAsync(round.Id, guest.Id, [new("country", "Sweden"), new("city", "Stockholm")]);

        var route = $"/api/rooms/{room.Code}/rounds/{round.Id}/reviews/current";
        using var development = CreateVotingApp(Environments.Development, round.EndsAt);
        using var client = development.CreateClient();
        using var anonymous = await client.GetAsync(route);
        anonymous.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        const string participantHeader = TestParticipantAuthentication.Header;
        client.DefaultRequestHeaders.Add(participantHeader, Guid.NewGuid().ToString());
        using var outsider = await client.GetAsync(route);
        outsider.StatusCode.Should().Be(HttpStatusCode.NotFound);
        client.DefaultRequestHeaders.Remove(participantHeader);
        client.DefaultRequestHeaders.Add(participantHeader, host.ParticipantId.ToString());
        using var answering = await client.GetAsync(route);
        answering.StatusCode.Should().Be(HttpStatusCode.Conflict);

        var review = await new ExpireRoundHandler(store, new FixedClock(round.EndsAt)).HandleAsync(round.Id);
        using var response = await client.GetAsync(route);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Headers.Contains("X-Mock-Api").Should().BeFalse();
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("mock").GetBoolean().Should().BeFalse();
        body.GetProperty("column").GetProperty("id").GetString().Should().Be("country");
        body.GetProperty("column").GetProperty("name").GetString().Should().Be("Država");
        body.GetProperty("endsAt").GetDateTimeOffset().Should().Be(review!.ReviewEndsAt);
        var answers = body.GetProperty("answers").EnumerateArray()
            .ToDictionary(answer => answer.GetProperty("answerId").GetGuid());
        answers.Keys.Should().BeEquivalentTo(new[] { host.Id, guest.Id });
        answers[host.Id].GetProperty("text").GetString().Should().Be("Serbia");
        answers[host.Id].GetProperty("canVote").GetBoolean().Should().BeFalse();
        answers[guest.Id].GetProperty("text").GetString().Should().Be("Sweden");
        answers[guest.Id].GetProperty("canVote").GetBoolean().Should().BeTrue();

        var answerId = answers[guest.Id].GetProperty("answerId").GetGuid();
        using var vote = await client.PostAsJsonAsync(
            $"/api/rooms/{room.Code}/rounds/{round.Id}/reviews/{answerId}/votes",
            new { commandId = Guid.NewGuid(), columnId = "country", accepted = true });
        vote.StatusCode.Should().Be(HttpStatusCode.OK);
        (await ReloadRoundAsync(round.Id)).Votes.Should().ContainSingle()
            .Which.AuthorId.Should().Be(guest.Id);

        using var afterDeadline = CreateVotingApp(Environments.Development, review.ReviewEndsAt);
        using var lateClient = afterDeadline.CreateClient();
        lateClient.DefaultRequestHeaders.Add(participantHeader, host.ParticipantId.ToString());
        using var lateResponse = await lateClient.GetAsync(route);
        lateResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        var lateBody = await lateResponse.Content.ReadFromJsonAsync<JsonElement>();
        lateBody.GetProperty("answers").EnumerateArray().Should()
            .OnlyContain(answer => !answer.GetProperty("canVote").GetBoolean());
    }

    private WebApplicationFactory<Program> CreateVotingApp(string environment, DateTimeOffset now, CommitGate? gate = null)
        => new VotingApp(environment, now, _postgres!.GetConnectionString(), gate);

    private sealed class VotingApp(string environment, DateTimeOffset now, string connectionString, CommitGate? gate)
        : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment(environment);
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?> { ["ReviewVoting:AllowDevelopmentIdentity"] = "true" }));
            builder.ConfigureServices(services =>
            {
                services.AddDbContext<CategoriesDbContext>(options =>
                {
                    options.UseNpgsql(connectionString);
                    if (gate is not null) options.AddInterceptors(gate);
                });
                services.AddSingleton<TimeProvider>(new FixedClock(now));
                services.AddRoundReviews();
                services.AddAuthentication(TestParticipantAuthentication.SchemeName)
                    .AddScheme<AuthenticationSchemeOptions, TestParticipantAuthentication>(
                        TestParticipantAuthentication.SchemeName, _ => { });
            });
        }
    }

    private sealed class TestParticipantAuthentication(
        IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string Header = "X-Test-Participant-Id";
        public const string SchemeName = "TestParticipant";

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Guid.TryParse(Request.Headers[Header], out var participantId))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, participantId.ToString())], SchemeName);
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName)));
        }
    }

    private async Task<Round> ReloadRoundAsync(Guid roundId)
    {
        await using var db = new CategoriesDbContext(_options);
        return await db.Set<Round>().AsNoTracking().AsSplitQuery().SingleAsync(round => round.Id == roundId);
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private async Task<Room> SaveLobbyAsync()
    {
        var configuration = RoomConfiguration.Create(
            columns: [new("country", "Država"), new("city", "Grad")],
            roundDuration: TimeSpan.FromMinutes(2));
        var room = Room.Create(Guid.NewGuid(), Guid.NewGuid().ToString("N"), configuration);
        room.Join(Guid.NewGuid());

        await using var db = new CategoriesDbContext(_options);
        // Command receipts reference the authenticated participants, not their room member IDs.
        foreach (var member in room.Members)
            await db.Database.ExecuteSqlAsync($"INSERT INTO participants (id, nickname) VALUES ({member.ParticipantId}, 'Player')");
        await RoomStoreFactory.Create(db).AddRoomAsync(room);
        return room;
    }

    private async Task<StartGameResult> StartAsync(Room room, DateTimeOffset? startedAt = null)
    {
        await using var db = new CategoriesDbContext(_options);
        return await new StartGameHandler().HandleAsync(new GameStore(db), room.Id, room.HostMemberId, startedAt ?? StartedAt);
    }

    private static async Task<bool> TryStartAsync(IGameStore store, Room room)
    {
        try
        {
            await new StartGameHandler().HandleAsync(store, room.Id, room.HostMemberId, StartedAt);
            return true;
        }
        catch (GameStartConflictException)
        {
            return false;
        }
    }

    private sealed class GameStoreWithLoadedRoom(GameStore store, (Room Room, int Version) snapshot) : IGameStore
    {
        public Task<(Room Room, int Version)?> LoadRoomAsync(
            Guid roomId, CancellationToken cancellationToken = default)
            => Task.FromResult<(Room, int)?>(snapshot.Room.Id == roomId ? snapshot : null);

        public Task SaveStartedGameAsync(
            Room room, StartGameResult startedGame, int expectedVersion, CancellationToken cancellationToken = default)
            => store.SaveStartedGameAsync(room, startedGame, expectedVersion, cancellationToken);
    }

    private static Task<List<SavedRound>> ReadRoundsAsync(CategoriesDbContext db, Guid roomId)
        => db.Database.SqlQuery<SavedRound>($"""
            SELECT id AS "Id", round_number AS "Number", started_at AS "StartedAt", ends_at AS "EndsAt"
            FROM rounds
            WHERE room_id = {roomId}
            """).ToListAsync();

    private static Task<List<SavedOutboxMessage>> ReadOutboxMessagesAsync(CategoriesDbContext db, Guid roomId)
        => db.Database.SqlQuery<SavedOutboxMessage>($"""
            SELECT id AS "Id", event_type AS "EventType",
                   (payload ->> 'roomId')::uuid AS "RoomId",
                   (payload ->> 'roundId')::uuid AS "RoundId",
                   occurred_at AS "OccurredAt", processed_at AS "ProcessedAt"
            FROM outbox_messages
            WHERE payload ->> 'roomId' = {roomId.ToString("D")}
            """).ToListAsync();

    private sealed record SavedRound(Guid Id, int Number, DateTimeOffset StartedAt, DateTimeOffset EndsAt);

    private sealed record SavedOutboxMessage(
        Guid Id, string EventType, Guid RoomId, Guid? RoundId, DateTimeOffset OccurredAt, DateTimeOffset? ProcessedAt);
}
