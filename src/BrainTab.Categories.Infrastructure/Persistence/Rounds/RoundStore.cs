using BrainTab.Categories.Application.Rounds.Commands.FinalizeRound;
using BrainTab.Categories.Domain.Rounds.Scoring;
using System.Text.Json;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public sealed class RoundStore(DbContextOptions<CategoriesDbContext> options) : IRoundStore, IRoundReviewReader, IRoundVoteStore
{
    public async Task<Round?> LoadAsync(Guid roundId, CancellationToken cancellationToken = default)
    {
        await using var database = new CategoriesDbContext(options);
        return await database.Rounds.AsNoTracking().AsSplitQuery()
            .SingleOrDefaultAsync(round => round.Id == roundId, cancellationToken);
    }

    public Task<RoundReviewStarted?> UpdateAsync(
        Guid roundId,
        Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken = default)
        => UpdateLockedAsync(roundId, null, update, cancellationToken);

    public Task UpdateVoteAsync(Guid roundId, Guid voterId, Func<Round, RoundReviewStarted?> update,
        CancellationToken cancellationToken)
        => UpdateLockedAsync(roundId, voterId, update, cancellationToken);

    private async Task<RoundReviewStarted?> UpdateLockedAsync(Guid roundId, Guid? voterId,
        Func<Round, RoundReviewStarted?> update, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(update);

        await using var database = new CategoriesDbContext(options);
        await using var transaction = await database.Database.BeginTransactionAsync(
            System.Data.IsolationLevel.ReadCommitted, cancellationToken);

        if (voterId is Guid memberId)
        {
            // Match the room-before-round order of LockForMemberAsync. A separate
            // statement sees membership changes committed while the room lock waited.
            var rooms = await database.Database.SqlQuery<Guid>($"""
                SELECT id FROM rooms WHERE id = (SELECT room_id FROM rounds WHERE id = {roundId}) FOR UPDATE
                """).ToListAsync(cancellationToken);
            if (rooms.Count == 0) throw new KeyNotFoundException($"Round {roundId} does not exist.");
            var roomId = rooms.Single();
            if (!await database.Rooms.AnyAsync(r => r.Id == roomId &&
                r.Status == BrainTab.Categories.Domain.Rooms.RoomStatus.InGame &&
                r.Members.Any(m => m.Id == memberId && m.LeftAt == null), cancellationToken))
                throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Room membership required.");
        }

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
        await database.Database.ExecuteSqlAsync($"SELECT id FROM rooms WHERE upper(code) = {code} FOR UPDATE", cancellationToken);
        var room = await database.Rooms
            .Where(r => r.Code.ToUpper() == code &&
                database.Rounds.Any(round => round.RoomId == r.Id && round.Id == roundId))
            .Select(r => new
            {
                r.Id,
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

        var version = await database.Rooms.Where(r => r.Id == room.Id)
            .Select(r => EF.Property<int>(r, RoomMapping.Version)).SingleAsync(cancellationToken);
        return (room.Id, memberId, version);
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
        var review = update(round);
        var completed = !wasCompleted && round.ReviewCompletedAt.HasValue;
        var scoreDue = round.ReviewCompletedAt.HasValue && !round.ScoredAt.HasValue && (completed || workerTime.HasValue);
        var submitted = pending.SingleOrDefault(s => s.SubmittedAt.HasValue);
        // A last submission and the resulting review are a single public state change.
        if (review is not null || submitted is not null || scoreDue)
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
