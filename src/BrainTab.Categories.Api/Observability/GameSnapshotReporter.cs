using System.Diagnostics.Metrics;
using BrainTab.Categories.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace BrainTab.Categories.Api.Observability;

internal sealed class GameSnapshotReporter(IServiceScopeFactory scopes, IConfiguration configuration, TimeProvider clock)
    : BackgroundService
{
    internal const string MeterName = "BrainTab.Categories.GameSnapshot";
    private sealed record Snapshot(long Lobby, long Answering, long Reviewing, long Results, long Connected);
    private Snapshot? current;

    private IEnumerable<Measurement<long>> Rooms()
    {
        if (Volatile.Read(ref current) is not { } sample) yield break;
        yield return new(sample.Lobby, new KeyValuePair<string, object?>("phase", "lobby"));
        yield return new(sample.Answering, new KeyValuePair<string, object?>("phase", "answering"));
        yield return new(sample.Reviewing, new KeyValuePair<string, object?>("phase", "reviewing"));
        yield return new(sample.Results, new KeyValuePair<string, object?>("phase", "results"));
    }

    private IEnumerable<Measurement<long>> Players()
    {
        if (Volatile.Read(ref current) is { } sample) yield return new(sample.Connected);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var meter = new Meter(MeterName);
        meter.CreateObservableGauge<long>("game_rooms_active", Rooms);
        meter.CreateObservableGauge<long>("game_players_connected", Players);
        var seconds = Math.Clamp(configuration.GetValue("Observability:GameSnapshotIntervalSeconds", 30), 1, 3600);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(seconds));
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<CategoriesDbContext>();
                // One physical session owns both the advisory lock and the reads.
                // Closing it releases the lock even when collection is cancelled.
                var settings = new NpgsqlConnectionStringBuilder(db.Database.GetConnectionString())
                {
                    Pooling = false,
                    Multiplexing = false
                };
                db.Database.SetConnectionString(settings.ConnectionString);
                using (var limit = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken))
                {
                    limit.CancelAfter(TimeSpan.FromSeconds(5));
                    await db.Database.OpenConnectionAsync(limit.Token);
                    var elected = await db.Database.SqlQueryRaw<bool>(
                        "SELECT pg_try_advisory_lock(1112686932, 10) AS \"Value\"")
                        .SingleAsync(limit.Token);
                    if (!elected) continue;
                }

                try
                {
                    do
                    {
                        using var limit = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                        limit.CancelAfter(TimeSpan.FromSeconds(5));
                        var next = await CollectAsync(db, clock.GetUtcNow(), limit.Token);
                        Volatile.Write(ref current, next);
                    } while (await timer.WaitForNextTickAsync(stoppingToken));
                }
                finally
                {
                    Volatile.Write(ref current, null);
                }
            }
            catch (Exception error) when (error is NpgsqlException or TimeoutException or OperationCanceledException)
            {
                // A failed poll leaves no readings. Retry election on the next interval.
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    // One PostgreSQL statement gives all phases and the player count the same snapshot.
    private static Task<Snapshot> CollectAsync(CategoriesDbContext db, DateTimeOffset now, CancellationToken token)
        => db.Database.SqlQuery<Snapshot>($"""
            SELECT count(*) FILTER (WHERE r.status = 'Lobby') AS "Lobby",
                   count(*) FILTER (WHERE r.status = 'InGame' AND latest.review IS NULL) AS "Answering",
                   count(*) FILTER (WHERE r.status = 'InGame' AND latest.review IS NOT NULL
                                    AND latest.scored_at IS NULL) AS "Reviewing",
                   count(*) FILTER (WHERE r.status = 'InGame' AND latest.scored_at IS NOT NULL) AS "Results",
                   (SELECT count(DISTINCT m.participant_id)
                    FROM room_connections c
                    JOIN room_members m ON m.id = c.member_id
                    JOIN rooms active ON active.id = m.room_id
                    WHERE c.connection_id IS NOT NULL AND c.expires_at > {now}
                      AND m.left_at IS NULL AND active.status IN ('Lobby', 'InGame')) AS "Connected"
            FROM rooms r
            LEFT JOIN LATERAL (
                SELECT review, scored_at FROM rounds
                WHERE room_id = r.id ORDER BY round_number DESC LIMIT 1
            ) latest ON TRUE
            WHERE r.status IN ('Lobby', 'InGame')
            """).SingleAsync(token);
}
