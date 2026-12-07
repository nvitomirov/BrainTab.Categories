using BrainTab.Scattegories.Application.Abstractions;
using BrainTab.Scattegories.Application.Games.Commands.StartGame;
using BrainTab.Scattegories.Application.Games.Events;
using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Infrastructure.Persistence;
using BrainTab.Scattegories.Infrastructure.Persistence.Games;
using BrainTab.Scattegories.Infrastructure.Persistence.Outbox;
using BrainTab.Scattegories.Infrastructure.Persistence.Rooms;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Scattegories.IntegrationTests.Outbox;

public class OutboxDispatchTests
{
    private static readonly DateTimeOffset StartedAt = new(2026, 12, 4, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset ProcessedAt = StartedAt.AddSeconds(5);

    private PostgreSqlContainer? _postgres;
    private DbContextOptions<ScattegoriesDbContext> _options = null!;

    [OneTimeSetUp]
    public async Task SetUpDatabase()
    {
        _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await _postgres.StartAsync();
        _options = new DbContextOptionsBuilder<ScattegoriesDbContext>()
            .UseNpgsql(_postgres.GetConnectionString())
            .Options;

        await using var database = new ScattegoriesDbContext(_options);
        await database.Database.MigrateAsync();
    }

    [SetUp]
    public async Task ClearOutbox()
    {
        await using var database = new ScattegoriesDbContext(_options);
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

    [Test]
    public async Task DispatchNextAsync_RoutesByEventTypeWithoutReadingThePayload()
    {
        const string eventType = "TestEvent";
        const string payload = "[42]";
        var messageId = Guid.NewGuid();
        var unsupportedMessageId = Guid.NewGuid();
        await using var database = new ScattegoriesDbContext(_options);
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

        published.Should().Equal(new GameStartedNotification(messageId, result.Event.RoomId, result.FirstRound.Id));
        (await ReadProcessedAtAsync(messageId)).Should().Be(ProcessedAt);
    }

    [Test]
    public async Task DispatchNextAsync_DefersATimedOutMessageAndProcessesOtherDueMessages()
    {
        var (_, firstMessageId) = await StartGameAsync();
        var (_, secondMessageId) = await StartGameAsync(StartedAt.AddSeconds(1));
        var clock = new TestClock();
        var attempts = new List<Guid>();
        var publisher = new TestPublisher((notification, _) =>
        {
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

        await using var database = new ScattegoriesDbContext(_options);
        var retry = await database.Database.SqlQuery<RetryState>($"""
            SELECT attempt_count AS "AttemptCount", next_attempt_at AS "NextAttemptAt", last_error AS "LastError"
            FROM outbox_messages
            WHERE id = {firstMessageId}
            """).SingleAsync();
        retry.AttemptCount.Should().Be(1);
        retry.NextAttemptAt.Should().BeAfter(ProcessedAt);
        retry.LastError.Should().Be("Publisher timed out.");
        (await ReadProcessedAtAsync(firstMessageId)).Should().BeNull();

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await ReadProcessedAtAsync(secondMessageId)).Should().Be(ProcessedAt);
        (await dispatcher.DispatchNextAsync()).Should().BeFalse();

        clock.UtcNow = retry.NextAttemptAt;

        (await dispatcher.DispatchNextAsync()).Should().BeTrue();
        (await ReadProcessedAtAsync(firstMessageId)).Should().Be(retry.NextAttemptAt);
        attempts.Should().Equal(firstMessageId, secondMessageId, firstMessageId);
    }

    [Test]
    public async Task DispatchNextAsync_MarksAnInvalidPayloadAndDoesNotRetryIt()
    {
        var (_, invalidMessageId) = await StartGameAsync();
        var (_, validMessageId) = await StartGameAsync(StartedAt.AddSeconds(1));
        await using var database = new ScattegoriesDbContext(_options);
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
        invalid.LastError.Should().Contain("RoomId").And.Contain("RoundId");
        (await ReadProcessedAtAsync(invalidMessageId)).Should().BeNull();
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
        var worker = provider.GetServices<IHostedService>().Single();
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

    private ServiceProvider CreateServices(IGameStartedPublisher publisher, TestClock? clock = null)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDbContext<ScattegoriesDbContext>(options => options.UseNpgsql(_postgres!.GetConnectionString()));
        services.AddSingleton(publisher);
        services.AddSingleton<TimeProvider>(clock ?? new TestClock());
        services.AddOutboxProcessing();
        return services.BuildServiceProvider();
    }

    private async Task<(StartGameResult Result, Guid MessageId)> StartGameAsync(DateTimeOffset? startedAt = null)
    {
        var room = Room.Create(Guid.NewGuid(), Guid.NewGuid().ToString("N"));
        room.Join(Guid.NewGuid());
        await using var database = new ScattegoriesDbContext(_options);
        await new RoomStore(database).AddRoomAsync(room);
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
        await using var database = new ScattegoriesDbContext(_options);
        return await database.Database.SqlQuery<DateTimeOffset?>($"""
            SELECT processed_at AS "Value"
            FROM outbox_messages
            WHERE id = {messageId}
            """).SingleAsync();
    }

    private sealed class TestClock : TimeProvider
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
