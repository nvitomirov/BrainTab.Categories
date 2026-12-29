using System.Diagnostics;
using System.Data.Common;
using System.Diagnostics.Metrics;
using Microsoft.EntityFrameworkCore.Diagnostics;
using BrainTab.Categories.Infrastructure.Diagnostics;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Logging;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Games.Events;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Games;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Outbox;

public class OutboxDispatchTests
{
    private const string ValidTraceParent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 4, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset ProcessedAt = StartedAt.AddSeconds(5);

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

        await using var database = new CategoriesDbContext(_options);
        await database.Database.MigrateAsync();
    }

    [SetUp]
    public async Task ClearOutbox()
    {
        await using var database = new CategoriesDbContext(_options);
        await database.Database.ExecuteSqlRawAsync("DELETE FROM outbox_messages");
    }

    [OneTimeTearDown]
    public async Task TearDownDatabase()
    {
        if (_postgres is not null)
        {
            await _postgres.DisposeAsync();
        }
    }

    [TestCase("outbox_publish_failed")]
    [TestCase("operation_timeout")]
    [TestCase("outbox_payload_invalid")]
    [NonParallelizable]
    public async Task LifecycleFailurePreservesOnlySafeAttemptContext(string expectedCode)
    {
        var secret = Guid.NewGuid().ToString("N");
        var payload = JsonSerializer.Serialize(new { connectionId = secret, token = secret, cookie = secret, answer = secret });
        var id = Guid.NewGuid();
        await using var database = new CategoriesDbContext(_options);
        // The next dispatch (retry or later message) signals that reporting has finished.
        await database.Database.ExecuteSqlAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at)
            VALUES ({id}, 'RoomLifecycle', CAST({payload} AS jsonb), {StartedAt}),
                   ({Guid.NewGuid()}, 'RoomLifecycle', CAST({payload} AS jsonb), {StartedAt.AddSeconds(1)})
            """);
        using var host = new WebApplicationFactory<Program>();
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(host.Services.GetRequiredService<ILoggerFactory>());
        services.AddDbContext<CategoriesDbContext>(options => options.UseNpgsql(_postgres!.GetConnectionString()));
        services.AddSingleton<TimeProvider>(new TestClock());
        var probe = new FailureProbe(expectedCode);
        services.AddSingleton(probe);
        services.AddOutboxProcessing<LifecycleFailureHandler>();
        await using var provider = services.BuildServiceProvider();
        var worker = provider.GetServices<IHostedService>().Single(service => service.GetType().Name == "OutboxWorker");
        using var output = new StringWriter();
        var original = Console.Out;
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            await worker.StartAsync(CancellationToken.None);
            try { await probe.Reported.Task.WaitAsync(TimeSpan.FromSeconds(15)); }
            finally { await worker.StopAsync(CancellationToken.None); }
        }
        finally { Console.SetOut(original); }

        var poll = provider.GetRequiredService<WorkerHealthTracker>()[WorkerName.OutboxWorker].Read();
        Assert.That(poll.Status, Is.EqualTo(PollStatus.Active));
        Assert.That(poll.LastSuccess, Is.EqualTo(ProcessedAt));
        var json = output.ToString();
        Assert.That(json, Does.Not.Contain(secret));
        var attempt = json.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line))
            .Where(e => e.TryGetProperty("@l", out var level) && level.GetString() is "Warning" or "Error")
            .Single(e => e.TryGetProperty("outboxMessageId", out var message) && message.GetGuid() == id);
        Assert.That(attempt.GetProperty("workerName").GetString(), Is.EqualTo("OutboxWorker"));
        Assert.That(attempt.GetProperty("outboxEventType").GetString(), Is.EqualTo("RoomLifecycle"));
        Assert.That(attempt.GetProperty("attemptNumber").GetInt32(), Is.EqualTo(1));
        Assert.That(attempt.GetProperty("errorCode").GetString(), Is.EqualTo(expectedCode));
        Assert.That(attempt.GetProperty("eventName").GetString(), Is.EqualTo(expectedCode switch
        {
            "operation_timeout" => "OutboxRetryScheduled",
            "outbox_payload_invalid" => "OutboxMessageInvalidated",
            _ => "OutboxDispatchFailed"
        }));
        if (expectedCode == "operation_timeout")
        {
            var retry = await database.Database.SqlQuery<RetryState>($"""
                SELECT attempt_count AS "AttemptCount", next_attempt_at AS "NextAttemptAt", last_error AS "LastError"
                FROM outbox_messages WHERE id = {id}
                """).SingleAsync();
            Assert.That(attempt.GetProperty("nextAttemptAt").GetDateTimeOffset(), Is.EqualTo(retry.NextAttemptAt));
        }
        foreach (var key in new[] { "answer", "cookie", "connectionId", "token", "payload" })
            Assert.That(attempt.TryGetProperty(key, out _), Is.False, key);
    }

    private sealed class FailureProbe(string code)
    {
        public string Code { get; } = code;
        public TaskCompletionSource Reported { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool Failed { get; set; }
    }

    private sealed class LifecycleFailureHandler(FailureProbe probe) : IOutboxMessageHandler
    {
        public string EventType => "RoomLifecycle";

        public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
        {
            if (probe.Failed)
            {
                probe.Reported.TrySetResult();
                return Task.Delay(Timeout.Infinite, cancellationToken);
            }
            probe.Failed = true;
            throw probe.Code switch
            {
                "operation_timeout" => new TimeoutException(payload),
                "outbox_payload_invalid" => new InvalidOutboxMessageException(payload),
                _ => new InvalidOperationException(payload)
            };
        }
    }

    [Test]
    public async Task UpgradeKeepsPendingMessagesDeliverableWithoutValidTraceContext()
    {
        await using var postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await postgres.StartAsync();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(postgres.GetConnectionString()).Options;
        await using var database = new CategoriesDbContext(options);
        var migrator = database.GetService<IMigrator>();
        await migrator.MigrateAsync("20261221133312_GameLanguageCatalog");
        var legacyId = Guid.NewGuid();
        var invalidId = Guid.NewGuid();
        await database.Database.ExecuteSqlAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at)
            VALUES ({legacyId}, 'TestEvent', '[1]', {StartedAt}),
                   ({invalidId}, 'TestEvent', '[2]', {StartedAt.AddSeconds(1)})
            """);

        await migrator.MigrateAsync();
        (await ReadTraceParentAsync(database, legacyId)).Should().BeNull();
        await database.Database.ExecuteSqlAsync($"""
            UPDATE outbox_messages SET trace_parent = 'malformed' WHERE id = {invalidId}
            """);

        var handler = new TestOutboxHandler("TestEvent");
        var dispatcher = new OutboxDispatcher(database, [handler], new TestClock());
        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await dispatcher.DispatchNextAsync()).Should().BeFalse();
        handler.Received.Should().Equal((legacyId, "[1]"), (invalidId, "[2]"));
    }

    [TestCase(ValidTraceParent, ValidTraceParent)]
    [TestCase("malformed", null)]
    [TestCase("00-4bf92f3577b34da6a3ce929d0e0e4736:00f067aa0ba902b7-01", null)]
    [TestCase("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7:01", null)]
    public async Task DispatchMaterializesOnlyValidTraceParents(string stored, string? expected)
    {
        await using var database = new CategoriesDbContext(_options);
        var id = Guid.NewGuid();
        await database.Database.ExecuteSqlAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at, trace_parent)
            VALUES ({id}, 'TestEvent', '[1]', {StartedAt}, {stored})
            """);

        // Observe the converted value before the dispatcher detaches the message.
        var traceParents = new List<string?>();
        database.ChangeTracker.Tracked += (_, args) =>
            traceParents.Add((string?)args.Entry.Property("TraceParent").CurrentValue);
        var handler = new TestOutboxHandler("TestEvent");
        var dispatcher = new OutboxDispatcher(database, [handler], new TestClock());

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        traceParents.Should().ContainSingle().Which.Should().Be(expected);
        handler.Received.Should().Equal((id, "[1]"));
    }

    [Test]
    public async Task EnqueueOmitsNonW3CActivityIdentifiers()
    {
        using var activity = new Activity("Legacy")
            .SetIdFormat(ActivityIdFormat.Hierarchical)
            .SetParentId("private-player")
            .Start();
        var (_, id) = await StartGameAsync();

        await using var database = new CategoriesDbContext(_options);
        (await ReadTraceParentAsync(database, id)).Should().BeNull();
    }

    [Test]
    public async Task RestartAndRetryPreserveTheOriginalTraceParentAndEventId()
    {
        Guid messageId;
        string traceParent;
        using (var command = new Activity("StartGame").SetIdFormat(ActivityIdFormat.W3C).Start())
        {
            command.AddBaggage("player", "private-player");
            command.TraceStateString = "vendor=private-value";
            traceParent = command.Id!;
            (_, messageId) = await StartGameAsync();
        }

        var attempts = new List<Guid>();
        var clock = new TestClock();
        var publisher = new TestPublisher((notification, _) =>
        {
            attempts.Add(notification.EventId);
            if (attempts.Count == 1) throw new TimeoutException();
            return Task.CompletedTask;
        });
        for (var attempt = 1; attempt <= 2; attempt++)
        {
            await using var provider = CreateServices(publisher, clock);
            await using var scope = provider.CreateAsyncScope();
            var dispatcher = scope.ServiceProvider.GetRequiredService<OutboxDispatcher>();
            var database = scope.ServiceProvider.GetRequiredService<CategoriesDbContext>();
            (await ReadTraceParentAsync(database, messageId)).Should().Be(traceParent);
            var payload = await database.Database.SqlQuery<string>($"""
                SELECT payload::text AS "Value" FROM outbox_messages WHERE id = {messageId}
                """).SingleAsync();
            payload.Should().NotContain("private-").And.NotContain(traceParent);
            (await dispatcher.DispatchNextAsync()).Should().BeTrue();
            (await ReadTraceParentAsync(database, messageId)).Should().Be(traceParent);
            clock.UtcNow = clock.UtcNow.AddMinutes(1);
        }

        attempts.Should().Equal(messageId, messageId);
        (await ReadProcessedAtAsync(messageId)).Should().NotBeNull();
    }

    [Test]
    public async Task RetentionSkipsLockedCandidatesAndResumesAfterTheOtherTransactionRollsBack()
    {
        var cutoff = ProcessedAt.AddSeconds(1);
        await using var db = new CategoriesDbContext(_options);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at, processed_at)
            SELECT gen_random_uuid(), 'GameStarted', jsonb_build_object(), {StartedAt}, {ProcessedAt}
            FROM generate_series(1, 502)
            """);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        foreach (var invalid in new[] { 0, 501 })
            Assert.ThrowsAsync<ArgumentOutOfRangeException>(async () =>
            {
                await OutboxRetention.ProcessBatchAsync(db, cutoff, invalid, timeout.Token);
            });
        Assert.That(await OutboxRetention.PreviewAsync(db, cutoff, timeout.Token), Is.EqualTo(502));
        await using (var other = new CategoriesDbContext(_options))
        {
            await using var transaction = await other.Database.BeginTransactionAsync(timeout.Token);
            await other.Database.ExecuteSqlRawAsync(
                "SELECT id FROM outbox_messages ORDER BY processed_at, id LIMIT 1 FOR UPDATE", timeout.Token);
            var batch = await OutboxRetention.ProcessBatchAsync(db, cutoff, 500, timeout.Token);
            Assert.That(batch.Rows, Is.EqualTo(500));
            Assert.That(batch.Duration, Is.GreaterThanOrEqualTo(TimeSpan.Zero));
            Assert.That((await OutboxRetention.ProcessBatchAsync(db, cutoff, 1, timeout.Token)).Rows, Is.EqualTo(1));
            Assert.That((await OutboxRetention.ProcessBatchAsync(db, cutoff, 1, timeout.Token)).Rows, Is.Zero);
            Assert.That(await OutboxRetention.PreviewAsync(db, cutoff, timeout.Token), Is.EqualTo(1));
            await transaction.RollbackAsync(timeout.Token);
        }
        await using var resumed = new CategoriesDbContext(_options);
        Assert.That((await OutboxRetention.ProcessBatchAsync(resumed, cutoff, 1, timeout.Token)).Rows, Is.EqualTo(1));
        Assert.That(await OutboxRetention.PreviewAsync(resumed, cutoff, timeout.Token), Is.Zero);
    }

    [Test]
    public async Task MeasureSyntheticOutboxGrowthWithoutInferringReclaimedDiskSpace()
    {
        await using var db = new CategoriesDbContext(_options);
        const string logicalBytes = """
            SELECT COALESCE(sum(pg_column_size(m)), 0)::bigint AS "Value" FROM outbox_messages AS m
            """;
        const string allocatedBytes = """
            SELECT pg_total_relation_size('outbox_messages'::regclass) AS "Value"
            """;
        var baseline = await db.Database.SqlQueryRaw<long>(logicalBytes).SingleAsync();
        var allocated = await db.Database.SqlQueryRaw<long>(allocatedBytes).SingleAsync();
        Assert.That(baseline, Is.Zero);

        async Task<long> AppendSample()
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO outbox_messages (id, event_type, payload, occurred_at, processed_at)
                SELECT gen_random_uuid(), 'GameStarted', jsonb_build_object('sample', repeat('x', 128)),
                       {StartedAt}, {ProcessedAt}
                FROM generate_series(1, 128)
                """);
            return await db.Database.SqlQueryRaw<long>(logicalBytes).SingleAsync();
        }

        var first = await AppendSample();
        var second = await AppendSample();
        var after = await db.Database.SqlQueryRaw<long>(allocatedBytes).SingleAsync();
        TestContext.Progress.WriteLine($"Outbox rows=256 logicalBytes={second} allocatedDeltaBytes={after - allocated}");
        Assert.That(first, Is.GreaterThan(128L * 128));
        Assert.That(second, Is.EqualTo(first * 2));
        Assert.That(after, Is.GreaterThanOrEqualTo(allocated));
        Assert.That(await OutboxRetention.PreviewAsync(db, ProcessedAt.AddSeconds(1), CancellationToken.None),
            Is.EqualTo(256));
        Assert.That(await db.Database.SqlQueryRaw<long>(logicalBytes).SingleAsync(), Is.EqualTo(second));
    }

    [Test]
    public async Task PreviewCountsOnlyCompletedMessagesStrictlyBeforeTheCutoffWithoutChangingRows()
    {
        await using var db = new CategoriesDbContext(_options);
        var cutoff = ProcessedAt.AddDays(1);
        foreach (var offset in new[] { -1, 0, 1, 2, 3 })
        {
            var id = Guid.NewGuid();
            DateTimeOffset? processed = offset < 2 ? cutoff.AddSeconds(offset) : null;
            DateTimeOffset? retry = offset == 3 ? cutoff.AddMinutes(5) : null;
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO outbox_messages (id, event_type, payload, occurred_at, processed_at, attempt_count, next_attempt_at)
                VALUES ({id}, 'GameStarted', jsonb_build_object(), {StartedAt}, {processed}, 1, {retry})
                """);
        }
        const string sql = "SELECT to_jsonb(m)::text AS \"Value\" FROM outbox_messages m ORDER BY id";
        var before = await db.Database.SqlQueryRaw<string>(sql).ToListAsync();
        Assert.That(before.Count, Is.EqualTo(5));
        var count = await OutboxRetention.PreviewAsync(db, cutoff, CancellationToken.None);
        Assert.That(count, Is.EqualTo(1));
        Assert.That(await db.Database.SqlQueryRaw<string>(sql).ToListAsync(), Is.EqualTo(before));
    }

    [Test]
    public async Task RetentionResumesInBoundedBatchesAndProtectsPendingAndRecentMessages()
    {
        var cutoff = ProcessedAt.AddDays(1);
        var retained = new List<Guid>();
        await using (var db = new CategoriesDbContext(_options))
        {
            for (var index = 0; index < 7; index++)
            {
                var id = Guid.NewGuid();
                DateTimeOffset? processed = index < 5 ? cutoff.AddSeconds(index - 3) : null;
                DateTimeOffset? retry = index == 6 ? cutoff.AddSeconds(1) : null;
                if (index >= 3) retained.Add(id);
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT INTO outbox_messages (id, event_type, payload, occurred_at, processed_at, attempt_count, next_attempt_at)
                    VALUES ({id}, 'GameStarted', jsonb_build_object(), {StartedAt}, {processed}, 1, {retry})
                    """);
            }
            var first = await OutboxRetention.ProcessBatchAsync(db, cutoff, 2, CancellationToken.None);
            Assert.That(first.Rows, Is.EqualTo(2));
            Assert.That(first.Duration, Is.GreaterThanOrEqualTo(TimeSpan.Zero));
            using var stop = new CancellationTokenSource();
            stop.Cancel();
            Assert.CatchAsync<OperationCanceledException>(async () =>
                { await OutboxRetention.ProcessBatchAsync(db, cutoff, 2, stop.Token); });
        }

        await using var resumed = new CategoriesDbContext(_options);
        Assert.That(await OutboxRetention.PreviewAsync(resumed, cutoff, CancellationToken.None), Is.EqualTo(1));
        Assert.That((await OutboxRetention.ProcessBatchAsync(resumed, cutoff, 2, CancellationToken.None)).Rows, Is.EqualTo(1));
        Assert.That((await OutboxRetention.ProcessBatchAsync(resumed, cutoff, 2, CancellationToken.None)).Rows, Is.Zero);
        var ids = await resumed.Database.SqlQueryRaw<Guid>("SELECT id AS \"Value\" FROM outbox_messages").ToListAsync();
        Assert.That(ids, Is.EquivalentTo(retained));
    }

    [Test, NonParallelizable]
    public async Task CountOnlyCommittedGameStarts()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), Guid.NewGuid().ToString("N"));
        room.Join(Guid.NewGuid());
        await using var database = new CategoriesDbContext(_options);
        await RoomStoreFactory.Create(database).AddRoomAsync(room);
        using var host = new WebApplicationFactory<Program>();
        var store = ActivatorUtilities.CreateInstance<GameStore>(host.Services, database);
        var starts = new List<long>();
        using var listener = new System.Diagnostics.Metrics.MeterListener();
        listener.InstrumentPublished = (instrument, current) =>
        {
            if (instrument.Meter.Name == BrainTab.Categories.Application.Diagnostics.GameTelemetry.MeterName
                && instrument.Name == "game_games_started_total")
                current.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<long>((_, value, tags, _) =>
        {
            Assert.That(tags.Length, Is.Zero);
            starts.Add(value);
        });
        listener.Start();
        await using (var transaction = await database.Database.BeginTransactionAsync())
        {
            await new StartGameHandler().HandleAsync(store, room.Id, room.HostMemberId, StartedAt);
            await transaction.RollbackAsync();
        }
        Assert.That(starts, Is.Empty);
        await new StartGameHandler().HandleAsync(store, room.Id, room.HostMemberId, StartedAt);
        Assert.That(starts, Is.EqualTo(new long[] { 1 }));
    }

    [Test, NonParallelizable]
    public async Task OnlyTheStoreOwningTheCommitReportsGameStarted()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), Guid.NewGuid().ToString("N"));
        room.Join(Guid.NewGuid());
        await using var database = new CategoriesDbContext(_options);
        await RoomStoreFactory.Create(database).AddRoomAsync(room);
        using var host = new WebApplicationFactory<Program>();
        var store = ActivatorUtilities.CreateInstance<GameStore>(host.Services, database);
        using var output = new StringWriter();
        var original = Console.Out;
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            await using (var transaction = await database.Database.BeginTransactionAsync())
            {
                await new StartGameHandler().HandleAsync(store, room.Id, room.HostMemberId, StartedAt);
                await transaction.RollbackAsync();
            }
            Assert.That(output.ToString(), Does.Not.Contain("GameStarted"));
            await new StartGameHandler().HandleAsync(store, room.Id, room.HostMemberId, StartedAt);
        }
        finally { Console.SetOut(original); }

        var started = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line))
            .Single(e => e.GetProperty("eventName").GetString() == "GameStarted");
        Assert.That(started.GetProperty("roomId").GetGuid(), Is.EqualTo(room.Id));
    }

    [Test]
    public async Task RollbackRemovesTheEventAndItsTraceParentTogether()
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), Guid.NewGuid().ToString("N"));
        room.Join(Guid.NewGuid());
        await using var database = new CategoriesDbContext(_options);
        await RoomStoreFactory.Create(database).AddRoomAsync(room);
        using var command = new Activity("StartGame").SetIdFormat(ActivityIdFormat.W3C).Start();
        await using var transaction = await database.Database.BeginTransactionAsync();
        await new StartGameHandler().HandleAsync(new GameStore(database), room.Id, room.HostMemberId, StartedAt);
        var id = await database.Database.SqlQueryRaw<Guid>("""SELECT id AS "Value" FROM outbox_messages""").SingleAsync();
        (await ReadTraceParentAsync(database, id)).Should().Be(command.Id);

        await transaction.RollbackAsync();

        await using var verification = new CategoriesDbContext(_options);
        (await verification.Database.SqlQueryRaw<Guid>("""SELECT id AS "Value" FROM outbox_messages""").AnyAsync())
            .Should().BeFalse();
        var saved = await RoomStoreFactory.Create(verification).LoadRoomAsync(room.Id);
        saved!.Value.Room.Status.Should().Be(RoomStatus.Lobby);
    }

    private static Task<string?> ReadTraceParentAsync(CategoriesDbContext database, Guid id)
        => database.Database.SqlQuery<string?>($"""
            SELECT trace_parent AS "Value" FROM outbox_messages WHERE id = {id}
            """).SingleAsync();

    [Test]
    public async Task DispatchNextAsync_RoutesByEventTypeWithoutReadingThePayload()
    {
        const string eventType = "TestEvent";
        const string payload = "[42]";
        var messageId = Guid.NewGuid();
        var unsupportedMessageId = Guid.NewGuid();
        await using var database = new CategoriesDbContext(_options);
        await database.Database.ExecuteSqlAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at)
            VALUES ({unsupportedMessageId}, {"UnsupportedEvent"}, CAST({payload} AS jsonb), {StartedAt.AddSeconds(-1)}),
                   ({messageId}, {eventType}, CAST({payload} AS jsonb), {StartedAt})
            """);
        var handler = new TestOutboxHandler(eventType);
        var dispatcher = new OutboxDispatcher(database, [handler], new TestClock());

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await dispatcher.DispatchNextAsync()).Should().BeFalse();

        handler.Received.Should().Equal((messageId, payload));
        (await ReadProcessedAtAsync(messageId)).Should().Be(ProcessedAt);
        (await ReadProcessedAtAsync(unsupportedMessageId)).Should().BeNull();
    }

    [Test]
    public async Task DispatchNextAsync_PublishesAndThenMarksTheMessageProcessed()
    {
        var (result, messageId) = await StartGameAsync();
        var published = new List<GameStartedNotification>();
        var publisher = new TestPublisher(async (notification, _) =>
        {
            (await ReadProcessedAtAsync(messageId)).Should().BeNull();
            published.Add(notification);
        });
        await using var provider = CreateServices(publisher);
        await using var scope = provider.CreateAsyncScope();
        var dispatcher = scope.ServiceProvider.GetRequiredService<OutboxDispatcher>();

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await dispatcher.DispatchNextAsync()).Should().BeFalse();

        published.Should().Equal(new GameStartedNotification(messageId, result.Event.RoomId, result.FirstRound.Id, 2));
        (await ReadProcessedAtAsync(messageId)).Should().Be(ProcessedAt);
    }

    [Test]
    public async Task DispatchNextAsync_DefersATimedOutMessageAndProcessesOtherDueMessages()
    {
        var (_, firstMessageId) = await StartGameAsync();
        var (_, secondMessageId) = await StartGameAsync(StartedAt.AddSeconds(1));
        var clock = new TestClock();
        var attempts = new List<Guid>();
        var traces = new List<ActivityTraceId?>();
        var original = Activity.Current;
        var publisher = new TestPublisher((notification, _) =>
        {
            traces.Add(Activity.Current?.TraceId);
            attempts.Add(notification.EventId);
            if (attempts.Count == 1)
            {
                return Task.FromException(new TimeoutException("Publisher timed out."));
            }

            return Task.CompletedTask;
        });
        await using var provider = CreateServices(publisher, clock);
        await using var scope = provider.CreateAsyncScope();
        var dispatcher = scope.ServiceProvider.GetRequiredService<OutboxDispatcher>();

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();

        await using var database = new CategoriesDbContext(_options);
        var retry = await database.Database.SqlQuery<RetryState>($"""
            SELECT attempt_count AS "AttemptCount", next_attempt_at AS "NextAttemptAt", last_error AS "LastError"
            FROM outbox_messages
            WHERE id = {firstMessageId}
            """).SingleAsync();
        retry.AttemptCount.Should().Be(1);
        retry.NextAttemptAt.Should().BeAfter(ProcessedAt);
        retry.LastError.Should().Be("operation_timeout");
        (await ReadProcessedAtAsync(firstMessageId)).Should().BeNull();

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await ReadProcessedAtAsync(secondMessageId)).Should().Be(ProcessedAt);
        (await dispatcher.DispatchNextAsync()).Should().BeFalse();

        clock.UtcNow = retry.NextAttemptAt;

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await ReadProcessedAtAsync(firstMessageId)).Should().Be(retry.NextAttemptAt);
        attempts.Should().Equal(firstMessageId, secondMessageId, firstMessageId);
        Assert.That(traces, Has.None.Null);
        Assert.That(traces.Distinct().Count(), Is.EqualTo(3));
        Assert.That(Activity.Current, Is.SameAs(original));
    }

    [Test, NonParallelizable]
    public async Task CorrelationScopesOnlyTheCurrentOutboxAttempt()
    {
        var (game, messageId) = await StartGameAsync();
        using var host = new WebApplicationFactory<Program>();
        var factory = host.Services.GetRequiredService<ILoggerFactory>();
        var logger = factory.CreateLogger("TestPublisher");
        var publisher = new TestPublisher((_, _) =>
        {
            logger.LogInformation("Probe {eventName}", "Publishing");
            return Task.CompletedTask;
        });
        await using var provider = CreateServices(publisher, factory: factory);
        await using var scope = provider.CreateAsyncScope();
        var dispatcher = scope.ServiceProvider.GetRequiredService<OutboxDispatcher>();
        using var output = new StringWriter();
        var original = Console.Out;
        try
        {
            Console.SetOut(TextWriter.Synchronized(output));
            Assert.That(await dispatcher.DispatchNextAsync(), Is.True);
            Assert.That(await dispatcher.DispatchNextAsync(), Is.False);
            logger.LogInformation("Probe {eventName}", "Idle");
        }
        finally { Console.SetOut(original); }
        var events = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(line => JsonSerializer.Deserialize<JsonElement>(line)).ToArray();
        var attempt = events.Single(e => e.GetProperty("eventName").GetString() == "Publishing");
        Assert.That(attempt.GetProperty("outboxMessageId").GetGuid(), Is.EqualTo(messageId));
        Assert.That(attempt.GetProperty("outboxEventType").GetString(), Is.EqualTo("GameStarted"));
        Assert.That(attempt.GetProperty("attemptNumber").GetInt32(), Is.EqualTo(1));
        Assert.That(attempt.GetProperty("workerName").GetString(), Is.EqualTo("OutboxWorker"));
        Assert.That(attempt.GetProperty("roomId").GetGuid(), Is.EqualTo(game.FirstRound.RoomId));
        Assert.That(attempt.GetProperty("roundId").GetGuid(), Is.EqualTo(game.FirstRound.Id));
        Assert.That(attempt.TryGetProperty("requestId", out _), Is.False);
        var dispatched = events.Single(e => e.GetProperty("eventName").GetString() == "OutboxMessageDispatched");
        Assert.That(dispatched.GetProperty("outboxMessageId").GetGuid(), Is.EqualTo(messageId));
        Assert.That(dispatched.GetProperty("durationMs").GetDouble(), Is.GreaterThanOrEqualTo(0));
        foreach (var property in new[] { "transactionOpenMs", "claimMs", "preClaimMs", "queueAgeMs" })
            Assert.That(dispatched.GetProperty(property).GetDouble(), Is.GreaterThanOrEqualTo(0), property);
        var idle = events.Single(e => e.GetProperty("eventName").GetString() == "Idle");
        Assert.That(idle.TryGetProperty("outboxMessageId", out _), Is.False);
    }

    [Test]
    public async Task DispatchNextAsync_MarksAnInvalidPayloadAndDoesNotRetryIt()
    {
        var (_, invalidMessageId) = await StartGameAsync();
        var (_, validMessageId) = await StartGameAsync(StartedAt.AddSeconds(1));
        await using var database = new CategoriesDbContext(_options);
        await database.Database.ExecuteSqlAsync($"""
            UPDATE outbox_messages SET payload = CAST({"{}"} AS jsonb) WHERE id = {invalidMessageId}
            """);
        var published = new List<Guid>();
        var publisher = new TestPublisher((notification, _) =>
        {
            published.Add(notification.EventId);
            return Task.CompletedTask;
        });
        await using var provider = CreateServices(publisher);
        await using var scope = provider.CreateAsyncScope();
        var dispatcher = scope.ServiceProvider.GetRequiredService<OutboxDispatcher>();

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await dispatcher.DispatchNextAsync()).Should().BeFalse();

        published.Should().Equal(validMessageId);
        var invalid = await database.Database.SqlQuery<InvalidState>($"""
            SELECT invalid_at AS "InvalidAt", last_error AS "LastError"
            FROM outbox_messages
            WHERE id = {invalidMessageId}
            """).SingleAsync();
        invalid.InvalidAt.Should().Be(ProcessedAt);
        invalid.LastError.Should().Be("outbox_payload_invalid");
        (await ReadProcessedAtAsync(invalidMessageId)).Should().BeNull();
    }

    [TestCase(0, 1000, TestName = "Worker_IdleStartupKeepsOneSecondDelay")]
    [TestCase(1, 100, TestName = "Worker_RechecksBrieflyAfterDrainingTheQueue")]
    [TestCase(2, 1000, TestName = "Worker_PublishFailureAfterSuccessKeepsOneSecondRetryDelay")]
    public async Task Worker_ChoosesDelayFromDispatchOutcome(int messageCount, int expectedMilliseconds)
    {
        for (var i = 0; i < messageCount; i++)
            await StartGameAsync(StartedAt.AddSeconds(i));

        var clock = new DelayProbeClock();
        var calls = 0;
        var publisher = new TestPublisher((_, _) => ++calls >= 2
            ? Task.FromException(new InvalidOperationException("Temporary publisher failure."))
            : Task.CompletedTask);
        await using var provider = CreateServices(publisher, clock);
        var worker = provider.GetServices<IHostedService>().Single(service => service.GetType().Name == "OutboxWorker");
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await worker.StartAsync(timeout.Token);
        try
        {
            var delay = await clock.FirstDelay.Task.WaitAsync(timeout.Token);
            Assert.That(calls, Is.EqualTo(messageCount), "Drain available work before waiting.");
            Assert.That(delay, Is.EqualTo(TimeSpan.FromMilliseconds(expectedMilliseconds)));
            if (messageCount == 1)
            {
                clock.Advance(14);
                var next = await clock.NextDelay.Task.WaitAsync(timeout.Token);
                Assert.That(next, Is.EqualTo(TimeSpan.FromMilliseconds(100)));
                clock.Advance(1);
                var idle = await clock.IdleDelay.Task.WaitAsync(timeout.Token);
                Assert.That(idle, Is.EqualTo(TimeSpan.FromSeconds(1)), "The quick recheck window must end.");
            }
        }
        finally
        {
            await worker.StopAsync(CancellationToken.None);
        }
    }

    private sealed class DelayProbeClock : TestClock
    {
        private ITimer? timer;
        private long timestamp;
        public TaskCompletionSource<TimeSpan> FirstDelay { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource<TimeSpan> NextDelay { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource<TimeSpan> IdleDelay { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public override long GetTimestamp() => timestamp;

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var pending = TimeProvider.System.CreateTimer(callback, state, Timeout.InfiniteTimeSpan, period);
            timer = pending;
            if (!FirstDelay.TrySetResult(dueTime) && !NextDelay.TrySetResult(dueTime))
                IdleDelay.TrySetResult(dueTime);
            return pending;
        }

        public void Advance(int seconds)
        {
            timestamp += seconds * TimestampFrequency;
            timer!.Change(TimeSpan.Zero, Timeout.InfiniteTimeSpan);
        }
    }

    [Test]
    public async Task Worker_RetriesFailedPublicationUsingTheSameMessageId()
    {
        var (_, messageId) = await StartGameAsync();
        var firstAttempt = new TaskCompletionSource<Guid>(TaskCreationOptions.RunContinuationsAsynchronously);
        var secondAttempt = new TaskCompletionSource<Guid>(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowRetryToFinish = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var publisher = new TestPublisher((notification, cancellationToken) =>
        {
            if (firstAttempt.TrySetResult(notification.EventId))
            {
                return Task.FromException(new InvalidOperationException("Temporary publisher failure."));
            }

            secondAttempt.TrySetResult(notification.EventId);
            return allowRetryToFinish.Task.WaitAsync(cancellationToken);
        });
        await using var provider = CreateServices(publisher);
        var worker = provider.GetServices<IHostedService>().Single(service => service.GetType().Name == "OutboxWorker");
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));

        await worker.StartAsync(timeout.Token);
        try
        {
            (await firstAttempt.Task.WaitAsync(timeout.Token)).Should().Be(messageId);
            (await secondAttempt.Task.WaitAsync(timeout.Token)).Should().Be(messageId);
            (await ReadProcessedAtAsync(messageId)).Should().BeNull();
            allowRetryToFinish.SetResult();

            while (await ReadProcessedAtAsync(messageId) is null)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(25), timeout.Token);
            }

            (await ReadProcessedAtAsync(messageId)).Should().Be(ProcessedAt);
        }
        finally
        {
            allowRetryToFinish.TrySetResult();
            await worker.StopAsync(CancellationToken.None);
        }
    }

    [Test]
    public async Task DispatchNextAsync_SkipsAMessageLockedByAnotherDispatcher()
    {
        var (_, messageId) = await StartGameAsync();
        var publishing = new TaskCompletionSource<Guid>(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowPublishToFinish = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var firstPublisher = new TestPublisher((notification, cancellationToken) =>
        {
            publishing.SetResult(notification.EventId);
            return allowPublishToFinish.Task.WaitAsync(cancellationToken);
        });
        var secondPublisher = new TestPublisher((_, _) => throw new InvalidOperationException("Duplicate publication."));
        await using var firstProvider = CreateServices(firstPublisher);
        await using var secondProvider = CreateServices(secondPublisher);
        await using var firstScope = firstProvider.CreateAsyncScope();
        await using var secondScope = secondProvider.CreateAsyncScope();
        var first = firstScope.ServiceProvider.GetRequiredService<OutboxDispatcher>();
        var second = secondScope.ServiceProvider.GetRequiredService<OutboxDispatcher>();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));

        var firstDispatch = first.DispatchNextAsync(timeout.Token);
        try
        {
            (await publishing.Task.WaitAsync(timeout.Token)).Should().Be(messageId);
            (await second.DispatchNextAsync(timeout.Token)).Should().BeFalse();
        }
        finally
        {
            allowPublishToFinish.SetResult();
            (await firstDispatch).Should().BeTrue();
        }

        (await ReadProcessedAtAsync(messageId)).Should().Be(ProcessedAt);
    }


    [Test]
    public async Task DispatchHotPathDoesNotQueryBacklogAggregate()
    {
        var capture = new OutboxCommandCapture();
        var options = new DbContextOptionsBuilder<CategoriesDbContext>()
            .UseNpgsql(_postgres!.GetConnectionString()).AddInterceptors(capture).Options;
        await using var database = new CategoriesDbContext(options);
        var id = Guid.NewGuid();
        await database.Database.ExecuteSqlAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at)
            VALUES ({id}, 'TestEvent', '[1]', {StartedAt})
            """);
        capture.Reads.Clear();
        var handler = new TestOutboxHandler("TestEvent");
        var dispatcher = new OutboxDispatcher(database, [handler], new TestClock());

        Assert.That(await dispatcher.DispatchNextAsync(), Is.True);
        Assert.That(await dispatcher.DispatchNextAsync(), Is.False);
        Assert.That(handler.Received, Is.EqualTo(new[] { (id, "[1]") }));
        Assert.That(capture.Reads.Count(sql => sql.Contains("FOR UPDATE SKIP LOCKED", StringComparison.OrdinalIgnoreCase)), Is.EqualTo(2));
        Assert.That(capture.Reads.Count(sql => sql.Contains("outbox_messages", StringComparison.OrdinalIgnoreCase)
            && sql.Contains("min(", StringComparison.OrdinalIgnoreCase)), Is.Zero,
            "The dispatch claim must not scan the backlog aggregate.");
    }

    [Test, NonParallelizable]
    public async Task IndependentBacklogSamplerReportsPendingAndIdleWithoutResettingLastKnownOnFailure()
    {
        await using var database = new CategoriesDbContext(_options);
        await database.Database.ExecuteSqlAsync($"""
            INSERT INTO outbox_messages (id, event_type, payload, occurred_at, processed_at, next_attempt_at, invalid_at)
            VALUES ({Guid.NewGuid()}, 'TestEvent', '[1]', {StartedAt}, NULL, NULL, NULL),
                   ({Guid.NewGuid()}, 'UnsupportedEvent', '[2]', {StartedAt.AddSeconds(1)}, NULL, {ProcessedAt.AddSeconds(60)}, NULL),
                   ({Guid.NewGuid()}, 'TestEvent', '[3]', {StartedAt.AddSeconds(-30)}, {ProcessedAt}, NULL, NULL),
                   ({Guid.NewGuid()}, 'TestEvent', '[4]', {StartedAt.AddSeconds(-40)}, NULL, NULL, {ProcessedAt})
            """);
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDbContext<CategoriesDbContext>(o => o.UseNpgsql(_postgres!.GetConnectionString()));
        services.AddSingleton<TimeProvider>(new TestClock());
        services.AddOutboxProcessing();
        await using var provider = services.BuildServiceProvider();
        var workers = provider.GetServices<IHostedService>().ToArray();
        Assert.That(workers.Count(w => w.GetType().Name == "OutboxWorker"), Is.EqualTo(1));
        var sampler = workers.Single(w => w.GetType().Name == "OutboxBacklogWorker");
        long? pending = null, available = null;
        double? age = null;
        using var listener = new MeterListener();
        listener.InstrumentPublished = (instrument, current) =>
        {
            if (instrument.Meter.Name == "BrainTab.Categories.Game" &&
                instrument.Name is "outbox_pending_messages" or "outbox_oldest_message_age_seconds" or "outbox_backlog_sample_available")
                current.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
        {
            Assert.That(tags.Length, Is.Zero);
            if (instrument.Name == "outbox_pending_messages") pending = value;
            if (instrument.Name == "outbox_backlog_sample_available") available = value;
        });
        listener.SetMeasurementEventCallback<double>((instrument, value, tags, _) =>
        {
            Assert.That(tags.Length, Is.Zero);
            if (instrument.Name == "outbox_oldest_message_age_seconds") age = value;
        });
        listener.Start();
        bool Snapshot(long expectedAvailable, long expectedPending, double expectedAge)
        {
            pending = available = null;
            age = null;
            listener.RecordObservableInstruments();
            return available == expectedAvailable && pending == expectedPending && age == expectedAge;
        }
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(35));
        var renamed = false;
        await sampler.StartAsync(timeout.Token);
        try
        {
            Assert.That(() => Snapshot(1, 2, 5), Is.True.After(10000, 50));
            await database.Database.ExecuteSqlRawAsync("ALTER TABLE outbox_messages RENAME TO outbox_messages_sampling_offline", timeout.Token);
            renamed = true;
            Assert.That(() => Snapshot(0, 2, 5), Is.True.After(10000, 50),
                "A failed sample is explicitly unavailable and must not report false idle.");
            await database.Database.ExecuteSqlRawAsync("ALTER TABLE outbox_messages_sampling_offline RENAME TO outbox_messages", timeout.Token);
            renamed = false;
            await database.Database.ExecuteSqlRawAsync("DELETE FROM outbox_messages", timeout.Token);
            Assert.That(() => Snapshot(1, 0, 0), Is.True.After(10000, 50));
        }
        finally
        {
            await sampler.StopAsync(CancellationToken.None);
            if (renamed)
                await database.Database.ExecuteSqlRawAsync("ALTER TABLE outbox_messages_sampling_offline RENAME TO outbox_messages");
        }
        Assert.That(((BackgroundService)sampler).ExecuteTask!.IsCompletedSuccessfully, Is.True);
    }

    [TestCase(null, 10)]
    [TestCase("1", 1)]
    [TestCase("5", 5)]
    [TestCase("10", 10)]
    [TestCase("20", 20)]
    public async Task Worker_DrainsOrderedBatchesWithoutWaitingForAFullBatch(string? configured, int size)
    {
        var ids = await SeedBatchAsync(23);
        var probe = new BatchProbe();
        await DrainAsync(probe, configured);
        Assert.That(probe.Ids, Is.EqualTo(ids));
        Assert.That(probe.Transactions.GroupBy(id => id).Select(group => group.Count()),
            Is.EqualTo(ids.Chunk(size).Select(chunk => chunk.Length)));
        Assert.That(probe.Capture.Reads.Count(sql => sql.Contains("FOR UPDATE SKIP LOCKED")),
            Is.EqualTo(ids.Chunk(size).Count() + 1), "One ordered claim per batch plus the empty poll.");
        foreach (var id in ids) Assert.That(await ReadProcessedAtAsync(id), Is.EqualTo(ProcessedAt));
    }

    [TestCase("0")]
    [TestCase("-1")]
    [TestCase("21")]
    [TestCase("abc")]
    public async Task Worker_RejectsInvalidBatchLimits(string configured)
    {
        await using var provider = BatchServices(new BatchProbe(), new DelayProbeClock(), configured);
        Assert.Throws<ArgumentOutOfRangeException>(() => provider.GetServices<IHostedService>().ToArray());
    }

    [Test]
    public async Task Worker_CommitsSuccessfulPrefixBeforeRetryingAFailedSend()
    {
        var ids = await SeedBatchAsync(4);
        var probe = new BatchProbe { OnSend = (id, _) => id == ids[2]
            ? Task.FromException(new InvalidOperationException("publisher unavailable"))
            : Task.CompletedTask };
        await DrainAsync(probe);
        Assert.That(probe.Ids, Is.EqualTo(ids.Take(3)));
        Assert.That(probe.Transactions.Distinct().Count(), Is.EqualTo(1));
        foreach (var id in ids.Take(2)) Assert.That(await ReadProcessedAtAsync(id), Is.EqualTo(ProcessedAt));
        foreach (var id in ids.Skip(2)) Assert.That(await ReadProcessedAtAsync(id), Is.Null);
        var retry = new BatchProbe();
        await DrainAsync(retry);
        Assert.That(retry.Ids, Is.EqualTo(ids.Skip(2)));
    }

    [Test]
    public async Task Worker_SeparatesTimeoutAndInvalidPayloadFromTheRemainingBatch()
    {
        var ids = await SeedBatchAsync(5);
        var probe = new BatchProbe { OnSend = (id, _) => id == ids[1]
            ? Task.FromException(new TimeoutException())
            : id == ids[3] ? Task.FromException(new InvalidOutboxMessageException("invalid"))
            : Task.CompletedTask };
        await DrainAsync(probe);
        Assert.That(probe.Ids, Is.EqualTo(ids));
        Assert.That(probe.Transactions.Distinct().Count(), Is.EqualTo(3));
        await using var db = new CategoriesDbContext(_options);
        var due = await db.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM outbox_messages WHERE next_attempt_at > {ProcessedAt} AND processed_at IS NULL
            """).ToListAsync();
        var invalid = await db.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM outbox_messages WHERE invalid_at IS NOT NULL AND processed_at IS NULL
            """).ToListAsync();
        Assert.That(due, Is.EqualTo(new[] { ids[1] }));
        Assert.That(invalid, Is.EqualTo(new[] { ids[3] }));
        foreach (var id in new[] { ids[0], ids[2], ids[4] })
            Assert.That(await ReadProcessedAtAsync(id), Is.EqualTo(ProcessedAt));
    }

    [Test]
    public async Task Worker_CancelledBatchReleasesClaimsAndReplaysTheOriginalIdsAfterRestart()
    {
        var ids = await SeedBatchAsync(3);
        var publishing = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var probe = new BatchProbe { OnSend = (id, token) =>
        {
            if (id != ids[1]) return Task.CompletedTask;
            publishing.TrySetResult();
            return Task.Delay(Timeout.Infinite, token);
        }};
        await using var provider = BatchServices(probe, new DelayProbeClock(), null);
        var worker = FindWorker(provider);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await worker.StartAsync(timeout.Token);
        try
        {
            await publishing.Task.WaitAsync(timeout.Token);
            var competitor = new BatchProbe();
            await DrainAsync(competitor);
            Assert.That(competitor.Ids, Is.Empty, "A competing dispatcher must skip all locked rows.");
        }
        finally { await worker.StopAsync(CancellationToken.None); }

        foreach (var id in ids) Assert.That(await ReadProcessedAtAsync(id), Is.Null);
        var restart = new BatchProbe();
        await DrainAsync(restart);
        Assert.That(restart.Ids, Is.EqualTo(ids));
    }

    private async Task<Guid[]> SeedBatchAsync(int count)
    {
        var ids = Enumerable.Range(0, count).Select(_ => Guid.NewGuid()).ToArray();
        await using var db = new CategoriesDbContext(_options);
        for (var i = 0; i < ids.Length; i++)
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO outbox_messages (id, event_type, payload, occurred_at)
                VALUES ({ids[i]}, 'BatchTest', '[]', {StartedAt.AddMilliseconds(i)})
                """);
        return ids;
    }

    private sealed class BatchProbe
    {
        public List<Guid> Ids { get; } = [];
        public List<Guid> Transactions { get; } = [];
        public OutboxCommandCapture Capture { get; } = new();
        public Func<Guid, CancellationToken, Task> OnSend { get; init; } = (_, _) => Task.CompletedTask;
    }

    private sealed class BatchHandler(CategoriesDbContext db, BatchProbe probe) : IOutboxMessageHandler
    {
        public string EventType => "BatchTest";

        public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
        {
            probe.Ids.Add(eventId);
            probe.Transactions.Add(db.Database.CurrentTransaction!.TransactionId);
            return probe.OnSend(eventId, cancellationToken);
        }
    }

    private ServiceProvider BatchServices(BatchProbe probe, DelayProbeClock clock, string? configured)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(probe);
        services.AddSingleton<TimeProvider>(clock);
        var settings = new Microsoft.Extensions.Configuration.ConfigurationManager();
        if (configured is not null) settings["Outbox:BatchSize"] = configured;
        services.AddSingleton<Microsoft.Extensions.Configuration.IConfiguration>(settings);
        services.AddDbContext<CategoriesDbContext>(o =>
            o.UseNpgsql(_postgres!.GetConnectionString()).AddInterceptors(probe.Capture));
        services.AddOutboxProcessing<BatchHandler>();
        return services.BuildServiceProvider();
    }

    private static IHostedService FindWorker(IServiceProvider provider)
        => provider.GetServices<IHostedService>().Single(service => service.GetType().Name == "OutboxWorker");

    private async Task DrainAsync(BatchProbe probe, string? configured = null)
    {
        var clock = new DelayProbeClock();
        await using var provider = BatchServices(probe, clock, configured);
        var worker = FindWorker(provider);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await worker.StartAsync(timeout.Token);
        try { await clock.FirstDelay.Task.WaitAsync(timeout.Token); }
        finally { await worker.StopAsync(CancellationToken.None); }
    }

    private sealed class OutboxCommandCapture : DbCommandInterceptor
    {
        public List<string> Reads { get; } = [];
        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Reads.Add(command.CommandText);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    private ServiceProvider CreateServices(IGameStartedPublisher publisher, TestClock? clock = null, ILoggerFactory? factory = null)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        if (factory is not null) services.AddSingleton(factory);
        services.AddDbContext<CategoriesDbContext>(options => options.UseNpgsql(_postgres!.GetConnectionString()));
        services.AddSingleton(publisher);
        services.AddSingleton<TimeProvider>(clock ?? new TestClock());
        services.AddOutboxProcessing();
        return services.BuildServiceProvider();
    }

    private async Task<(StartGameResult Result, Guid MessageId)> StartGameAsync(DateTimeOffset? startedAt = null)
    {
        var room = TestGame.CreateRoom(Guid.NewGuid(), Guid.NewGuid().ToString("N"));
        room.Join(Guid.NewGuid());
        await using var database = new CategoriesDbContext(_options);
        await RoomStoreFactory.Create(database).AddRoomAsync(room);
        var result = await new StartGameHandler().HandleAsync(new GameStore(database), room.Id, room.HostMemberId, startedAt ?? StartedAt);
        var messageId = await database.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value"
            FROM outbox_messages
            WHERE payload ->> 'roomId' = {room.Id.ToString("D")}
            """).SingleAsync();

        return (result, messageId);
    }

    private async Task<DateTimeOffset?> ReadProcessedAtAsync(Guid messageId)
    {
        await using var database = new CategoriesDbContext(_options);
        return await database.Database.SqlQuery<DateTimeOffset?>($"""
            SELECT processed_at AS "Value"
            FROM outbox_messages
            WHERE id = {messageId}
            """).SingleAsync();
    }

    private class TestClock : TimeProvider
    {
        public DateTimeOffset UtcNow { get; set; } = ProcessedAt;

        public override DateTimeOffset GetUtcNow() => UtcNow;
    }

    private sealed record RetryState(int AttemptCount, DateTimeOffset NextAttemptAt, string LastError);

    private sealed record InvalidState(DateTimeOffset InvalidAt, string LastError);

    private sealed class TestPublisher(Func<GameStartedNotification, CancellationToken, Task> publish)
        : IGameStartedPublisher
    {
        public Task PublishAsync(GameStartedNotification notification, CancellationToken cancellationToken = default)
            => publish(notification, cancellationToken);
    }

    private sealed class TestOutboxHandler(string eventType) : IOutboxMessageHandler
    {
        public string EventType { get; } = eventType;
        public List<(Guid EventId, string Payload)> Received { get; } = [];

        public Task HandleAsync(Guid eventId, string payload, CancellationToken cancellationToken)
        {
            Received.Add((eventId, payload));
            return Task.CompletedTask;
        }
    }
}
