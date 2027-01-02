using BrainTab.Categories.Application.Rounds.Commands.FinalizeRound;
using BrainTab.Categories.Domain.Rounds.Scoring;
using System.Text.Json;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public sealed class RoundStore(DbContextOptions<CategoriesDbContext> options) : IRoundStore, IRoundReviewReader
{
    public async Task<Round?> LoadAsync(Guid roundId, CancellationToken cancellationToken = default)
    {
        await using var database = new CategoriesDbContext(options);
        return await database.Rounds.AsNoTracking().AsSplitQuery()
            .SingleOrDefaultAsync(round => round.Id == roundId, cancellationToken);
    }

    public async Task<RoundReviewStarted?> UpdateAsync(
        Guid roundId,
        Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(update);

        await using var database = new CategoriesDbContext(options);
        await using var transaction = await database.Database.BeginTransactionAsync(
            System.Data.IsolationLevel.ReadCommitted, cancellationToken);

        if (!await LockAsync(database, roundId, cancellationToken))
        {
            throw new KeyNotFoundException($"Round {roundId} does not exist.");
        }

        var review = await ApplyLockedUpdateAsync(database, roundId, update, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return review;
    }

    internal static async Task<(Guid RoomId, Guid MemberId, int Version)> LockForMemberAsync(CategoriesDbContext database,
        string code, Guid roundId, Guid participantId, CancellationToken cancellationToken)
    {
        var lockedRoomIds = await database.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM rooms WHERE upper(code) = {code} FOR UPDATE
            """).ToListAsync(cancellationToken);
        // Membership and the version must be read after acquiring the room lock.
        // Keep the previous case-insensitive lookup semantics, then reuse the locked IDs.
        var room = await database.Rooms
            .Where(r => lockedRoomIds.Contains(r.Id) &&
                database.Rounds.Any(round => round.RoomId == r.Id && round.Id == roundId))
            .Select(r => new
            {
                r.Id,
                Version = EF.Property<int>(r, RoomMapping.Version),
                MemberId = r.Members.Where(m => m.ParticipantId == participantId && m.LeftAt == null && r.Status == BrainTab.Categories.Domain.Rooms.RoomStatus.InGame)
                    .Select(m => (Guid?)m.Id).SingleOrDefault()
            })
            .SingleOrDefaultAsync(cancellationToken)
            ?? throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "Round not found.");
        if (room.MemberId is not Guid memberId)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Room membership required.");
        }

        if (!await LockAsync(database, roundId, cancellationToken))
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "Round not found.");
        }

        // The room row remains locked until the enclosing command commits.
        return (room.Id, memberId, room.Version);
    }

    internal static async Task<bool> LockAsync(CategoriesDbContext database, Guid roundId,
        CancellationToken cancellationToken)
    {
        // Load the aggregate after taking the lock so waiting writers read the latest submissions.
        var lockedRounds = await database.Database.SqlQuery<Guid>($"""
            SELECT id
            FROM rounds
            WHERE id = {roundId}
            FOR UPDATE
            """).ToListAsync(cancellationToken);
        return lockedRounds.Count != 0;
    }

    internal static async Task<RoundReviewStarted?> ApplyLockedUpdateAsync(
        CategoriesDbContext database,
        Guid roundId,
        Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken, DateTimeOffset? workerTime = null)
    {
        var round = await database.Rounds.AsTracking().AsSplitQuery()
            .SingleAsync(round => round.Id == roundId, cancellationToken);
        var pending = round.Submissions.Where(s => !s.SubmittedAt.HasValue).ToArray();
        var wasCompleted = round.ReviewCompletedAt.HasValue;
        var autoConfirm = workerTime is DateTimeOffset time && round.IsPreviewing && time >= round.EndsAt;
        if (autoConfirm)
        {
            var duration = await database.Rooms.Where(room => room.Id == round.RoomId)
                .Select(room => room.Configuration.RoundDuration).SingleAsync(cancellationToken);
            round.ConfirmPreview(workerTime!.Value, duration);
        }
        var review = autoConfirm ? null : update(round);
        var completed = !wasCompleted && round.ReviewCompletedAt.HasValue;
        var scoreDue = round.ReviewCompletedAt.HasValue && !round.ScoredAt.HasValue && (completed || workerTime.HasValue);
        var submitted = pending.SingleOrDefault(s => s.SubmittedAt.HasValue);
        // A last submission and the resulting review are a single public state change.
        if (autoConfirm || review is not null || submitted is not null || scoreDue)
        {
            var changed = await database.Rooms
                .Where(r => r.Id == round.RoomId && EF.Property<int>(r, RoomMapping.Version) < int.MaxValue)
                .ExecuteUpdateAsync(set => set.SetProperty(r => EF.Property<int>(r, RoomMapping.Version),
                    r => EF.Property<int>(r, RoomMapping.Version) + 1), cancellationToken);
            if (changed == 0)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Room version exhausted.");
            }

            var version = await database.Rooms.Where(r => r.Id == round.RoomId)
                .Select(r => EF.Property<int>(r, RoomMapping.Version)).SingleAsync(cancellationToken);
            if (autoConfirm)
                Enqueue(nameof(RoundStarted), new RoundStarted(round.RoomId, round.Id, version), round.StartedAt);
            if (submitted is not null)
            {
                var answers = new AnswersSubmitted(round.RoomId, round.Id, submitted.MemberId, version);
                Enqueue(nameof(AnswersSubmitted), answers, submitted.SubmittedAt!.Value);
            }
            if (scoreDue)
            {
                var now = workerTime ?? round.ReviewCompletedAt!.Value;
                var scores = new FinalizeRoundHandler(new RoundScorer()).Handle(round, now);
                ScoreStore.Add(database, round.Id, scores, now);
                database.OnGameCommit(GameTelemetry.RecordRoundCompleted);
                Enqueue(nameof(ResultsReady), new ResultsReady(round.RoomId, round.Id, version), now);
            }
            if (completed)
            {
                var message = new RoundReviewCompleted(round.RoomId, round.Id, version);
                Enqueue(nameof(RoundReviewCompleted), message, round.ReviewCompletedAt!.Value);
            }
            if (review is not null)
            {
                Enqueue(nameof(RoundReviewStarted), review with { RoomVersion = version }, review.ReviewStartedAt);
            }
        }

        await database.SaveChangesAsync(cancellationToken);
        return review;

        void Enqueue(string eventType, object payload, DateTimeOffset occurredAt)
            => database.OutboxMessages.Add(new OutboxMessage
            {
                Id = Guid.NewGuid(),
                EventType = eventType,
                Payload = JsonSerializer.Serialize(payload, JsonSerializerOptions.Web),
                OccurredAt = occurredAt.ToUniversalTime()
            });
    }
}
