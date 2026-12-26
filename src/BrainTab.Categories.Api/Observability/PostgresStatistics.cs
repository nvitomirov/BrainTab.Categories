using System.Diagnostics.Metrics;
using Npgsql;

namespace BrainTab.Categories.Api.Observability;

// Opt-in exporter. Use only a separately configured monitoring connection.
// Never fall back to application credentials or expose commands and exceptions.
internal sealed class PostgresStatistics(IConfiguration configuration) : BackgroundService
{
    private sealed record Sample(long Bytes, long Active, long LockWaiters, long Deadlocks, long Rollbacks);
    private Sample? current;

    private IEnumerable<Measurement<long>> Read(Func<Sample, long> select)
    {
        if (Volatile.Read(ref current) is { } sample)
            yield return new Measurement<long>(select(sample));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var meter = new Meter("BrainTab.Categories.Postgres");
        meter.CreateObservableGauge("postgres_statistics_available",
            () => Volatile.Read(ref current) is null ? 0L : 1L);
        meter.CreateObservableGauge<long>("postgres_database_bytes", () => Read(s => s.Bytes), "By");
        meter.CreateObservableGauge<long>("postgres_active_sessions", () => Read(s => s.Active));
        meter.CreateObservableGauge<long>("postgres_lock_waiters", () => Read(s => s.LockWaiters));
        meter.CreateObservableCounter<long>("postgres_deadlocks_total", () => Read(s => s.Deadlocks));
        meter.CreateObservableCounter<long>("postgres_rollbacks_total", () => Read(s => s.Rollbacks));

        var seconds = Math.Clamp(configuration.GetValue("Observability:StatisticsIntervalSeconds", 30), 1, 3600);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(seconds));
        do
        {
            Sample? next = null;
            try
            {
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                limit.CancelAfter(TimeSpan.FromSeconds(5));
                next = await CollectAsync(configuration["Observability:StatisticsConnection"]!, limit.Token);
            }
            catch (Exception error) when (error is NpgsqlException or TimeoutException or OperationCanceledException
                or ArgumentException or InvalidOperationException or FormatException)
            {
                // Discard the last successful reading when access is lost.
            }
            Volatile.Write(ref current, next);
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private static async Task<Sample?> CollectAsync(string connectionString, CancellationToken token)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(token);
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT pg_catalog.pg_database_size(d.datid), a.active, a.waiting, d.deadlocks, d.xact_rollback
            FROM pg_catalog.pg_stat_database AS d
            CROSS JOIN (
                SELECT count(*) FILTER (WHERE state = 'active') AS active,
                       count(*) FILTER (WHERE wait_event_type = 'Lock') AS waiting
                FROM pg_catalog.pg_stat_activity
                WHERE datname = current_database() AND backend_type = 'client backend'
                    AND pid <> pg_backend_pid()
            ) AS a
            WHERE d.datname = current_database()
              AND pg_has_role(current_user, 'pg_read_all_stats', 'USAGE')
            """;
        await using var reader = await command.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) return null;
        return new Sample(reader.GetInt64(0), reader.GetInt64(1), reader.GetInt64(2),
            reader.GetInt64(3), reader.GetInt64(4));
    }
}
