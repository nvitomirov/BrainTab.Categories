using BrainTab.Categories.Domain.Participants;
using BrainTab.Categories.Infrastructure.Persistence;
using BrainTab.Categories.Infrastructure.Persistence.Participants;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using NUnit.Framework;
using Testcontainers.PostgreSql;

namespace BrainTab.Categories.IntegrationTests.Sessions;

public sealed class ParticipantSessionStoreTests
{
    private static readonly DateTimeOffset ExpiresAt = new(2026, 12, 18, 12, 0, 0, TimeSpan.Zero);
    private static readonly TimeSpan Lifetime = TimeSpan.FromDays(7);
    private PostgreSqlContainer? _postgres;
    private DbContextOptions<CategoriesDbContext> _options = null!;

    [OneTimeSetUp]
    public async Task SetUpDatabase()
    {
        _postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
        await _postgres.StartAsync();
        _options = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(_postgres.GetConnectionString()).Options;
        await using var database = new CategoriesDbContext(_options);
        await database.Database.MigrateAsync();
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
    public async Task CreateAndFind_RoundTripsTheParticipantAndSessionAcrossContexts()
    {
        var (participant, session) = await SaveSessionAsync();
        await using var reader = new CategoriesDbContext(_options);
        var store = new ParticipantSessionStore(reader);

        var savedParticipant = await store.FindParticipantAsync(participant.Id, CancellationToken.None);
        var savedSession = await store.FindSessionAsync(session.TokenHash, CancellationToken.None);

        savedParticipant.Should().BeEquivalentTo(participant);
        savedSession.Should().BeEquivalentTo(session);
        (await store.FindParticipantAsync(Guid.NewGuid(), CancellationToken.None)).Should().BeNull();
        (await store.FindSessionAsync(Guid.NewGuid().ToString("N"), CancellationToken.None)).Should().BeNull();
    }

    [Test]
    public async Task CreateAsync_RollsBackTheParticipantIfTheSessionHashAlreadyExists()
    {
        var (_, existingSession) = await SaveSessionAsync();
        await using var writer = new CategoriesDbContext(_options);
        var store = new ParticipantSessionStore(writer);
        var duplicateParticipant = Participant.Create("Duplicate");
        var duplicateSession = new ParticipantSession(duplicateParticipant.Id, existingSession.TokenHash, ExpiresAt);

        var error = Assert.ThrowsAsync<DbUpdateException>(
            async () => await store.CreateAsync(duplicateParticipant, duplicateSession, CancellationToken.None));
        ((PostgresException)error!.InnerException!).SqlState.Should().Be(PostgresErrorCodes.UniqueViolation);

        await using var reader = new CategoriesDbContext(_options);
        var verification = new ParticipantSessionStore(reader);
        (await verification.FindParticipantAsync(duplicateParticipant.Id, CancellationToken.None)).Should().BeNull();
        (await verification.FindSessionAsync(existingSession.TokenHash, CancellationToken.None)).Should().BeEquivalentTo(existingSession);
    }

    [Test]
    public async Task CreateAsync_CanSaveAnotherProfileInTheSameScopeAfterAFailedInsert()
    {
        var (_, existingSession) = await SaveSessionAsync();
        await using var writer = new CategoriesDbContext(_options);
        var store = new ParticipantSessionStore(writer);
        var duplicate = Participant.Create("Duplicate");
        Assert.ThrowsAsync<DbUpdateException>(async () => await store.CreateAsync(duplicate,
            new ParticipantSession(duplicate.Id, existingSession.TokenHash, ExpiresAt), CancellationToken.None));
        var next = Participant.Create("Next");
        var nextSession = new ParticipantSession(next.Id, Guid.NewGuid().ToString("N"), ExpiresAt);

        await store.CreateAsync(next, nextSession, CancellationToken.None);

        await using var reader = new CategoriesDbContext(_options);
        var verification = new ParticipantSessionStore(reader);
        (await verification.FindParticipantAsync(duplicate.Id, CancellationToken.None)).Should().BeNull();
        (await verification.FindSessionAsync(nextSession.TokenHash, CancellationToken.None)).Should().BeEquivalentTo(nextSession);
    }

    [TestCase(false)]
    [TestCase(true)]
    public async Task UpdateAsync_DiscardsRejectedChangesBeforeTheSameScopeSavesAgain(bool throwAfterChange)
    {
        var (_, rejectedSession) = await SaveSessionAsync();
        var (_, nextSession) = await SaveSessionAsync();
        await using var writer = new CategoriesDbContext(_options);
        var store = new ParticipantSessionStore(writer);

        if (throwAfterChange)
        {
            Assert.ThrowsAsync<InvalidOperationException>(async () => await AttemptUpdateAsync());
        }
        else
        {
            (await AttemptUpdateAsync()).Should().BeNull();
        }

        var renewed = await store.UpdateSessionAsync(nextSession.TokenHash,
            session => session.TryRenew(ExpiresAt.AddDays(-1), Lifetime), CancellationToken.None);
        renewed!.ExpiresAt.Should().Be(ExpiresAt.AddDays(6));
        await using var reader = new CategoriesDbContext(_options);
        var verification = new ParticipantSessionStore(reader);
        var unchanged = await verification.FindSessionAsync(rejectedSession.TokenHash, CancellationToken.None);
        unchanged!.ExpiresAt.Should().Be(ExpiresAt);

        Task<ParticipantSession?> AttemptUpdateAsync()
            => store.UpdateSessionAsync(rejectedSession.TokenHash, session =>
            {
                session.TryRenew(ExpiresAt.AddDays(-1), Lifetime).Should().BeTrue();
                if (throwAfterChange)
                {
                    throw new InvalidOperationException("Update aborted.");
                }

                return false;
            }, CancellationToken.None);
    }

    [Test]
    public async Task UpdateAsync_WaitsForTheRowLockAndRejectsRenewalIfTheSessionExpiresWhileWaiting()
    {
        var (_, session) = await SaveSessionAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await using var holder = new CategoriesDbContext(_options);
        await using var transaction = await holder.Database.BeginTransactionAsync(timeout.Token);
        await holder.Database.SqlQuery<Guid>($"""
            SELECT id FROM participant_sessions WHERE id = {session.Id} FOR UPDATE
            """).ToListAsync(timeout.Token);

        var applicationName = $"session-lock-{Guid.NewGuid():N}";
        var connectionString = new NpgsqlConnectionStringBuilder(_postgres!.GetConnectionString())
        {
            ApplicationName = applicationName
        }.ConnectionString;
        var waitingOptions = new DbContextOptionsBuilder<CategoriesDbContext>().UseNpgsql(connectionString).Options;
        await using var waitingDatabase = new CategoriesDbContext(waitingOptions);
        var waitingStore = new ParticipantSessionStore(waitingDatabase);
        var nowTicks = ExpiresAt.AddSeconds(-1).UtcTicks;
        var callbackEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var renewal = waitingStore.UpdateSessionAsync(session.TokenHash, lockedSession =>
        {
            callbackEntered.SetResult();
            var now = new DateTimeOffset(Interlocked.Read(ref nowTicks), TimeSpan.Zero);
            return lockedSession.TryRenew(now, Lifetime);
        }, timeout.Token);

        try
        {
            await WaitForLockAsync(applicationName, timeout.Token);
            callbackEntered.Task.IsCompleted.Should().BeFalse();
            Interlocked.Exchange(ref nowTicks, ExpiresAt.UtcTicks);
        }
        finally
        {
            await transaction.RollbackAsync();
        }

        (await renewal).Should().BeNull();
        callbackEntered.Task.IsCompletedSuccessfully.Should().BeTrue();
        await using var reader = new CategoriesDbContext(_options);
        var saved = await new ParticipantSessionStore(reader).FindSessionAsync(session.TokenHash, CancellationToken.None);
        saved!.ExpiresAt.Should().Be(ExpiresAt);
    }

    private async Task WaitForLockAsync(string applicationName, CancellationToken cancellationToken)
    {
        await using var monitor = new CategoriesDbContext(_options);
        while (!(await monitor.Database.SqlQuery<int>($"""
            SELECT count(*)::int FROM pg_stat_activity
            WHERE application_name = {applicationName} AND wait_event_type = 'Lock'
            """).ToListAsync(cancellationToken)).Contains(1))
        {
            await Task.Delay(TimeSpan.FromMilliseconds(30), cancellationToken);
        }
    }

    private async Task<(Participant Participant, ParticipantSession Session)> SaveSessionAsync()
    {
        await using var database = new CategoriesDbContext(_options);
        var participant = Participant.Create("Ana", "fox");
        var session = new ParticipantSession(participant.Id, Guid.NewGuid().ToString("N"), ExpiresAt);
        await new ParticipantSessionStore(database).CreateAsync(participant, session, CancellationToken.None);
        return (participant, session);
    }
}
