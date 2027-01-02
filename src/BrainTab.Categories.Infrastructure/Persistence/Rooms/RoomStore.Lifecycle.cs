using System.Text.Json;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Diagnostics;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore
{
    private static RoomMember Active(Room room, Guid participant) =>
        room.Members.SingleOrDefault(m => m.ParticipantId == participant && !m.LeftAt.HasValue)
        ?? throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Membership required.");

    private static Guid[] Waiting(Room room) => room.Members.Where(m => !m.LeftAt.HasValue && !m.ReadyForNext)
        .Select(m => m.Id).Order().ToArray();

    private Task SaveMemberAsync(RoomMember member, CancellationToken token) =>
        database.Set<RoomMember>().Where(m => m.Id == member.Id).ExecuteUpdateAsync(set => set
            .SetProperty(m => m.ReadyForNext, member.ReadyForNext)
            .SetProperty(m => m.LeftAt, member.LeftAt)
            .SetProperty(m => m.Status, member.Status)
            .SetProperty(m => m.DisconnectedAt, member.DisconnectedAt)
            .SetProperty(m => m.ReconnectDeadline, member.ReconnectDeadline), token);

    private Task SaveRoomAsync(Room room, int version, CancellationToken token) =>
        database.Rooms.Where(r => r.Id == room.Id).ExecuteUpdateAsync(set => set
            .SetProperty(r => r.Status, room.Status)
            .SetProperty(r => r.HostMemberId, room.HostMemberId)
            .SetProperty(r => EF.Property<int>(r, RoomMapping.Version), version), token);

    private void Notice(string type, Room room, int version, Guid memberId, string? connectionId = null)
        => database.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.NewGuid(), EventType = "RoomLifecycle", OccurredAt = clock.GetUtcNow(),
            Payload = JsonSerializer.Serialize(new { type, roomId = room.Id, memberId, roomVersion = version, connectionId })
        });

    private async Task<(bool Advanced, Guid? NextRoundId)> AdvanceAfterResultsAsync(Room room, Round current, int version, DateTimeOffset now, CancellationToken token)
    {
        await RestoreDrawnLettersAsync(room, token);
        if (room.RemainingLetters().Count == 0)
        {
            room.Finish(room.HostMemberId);
            database.OnGameCommit(GameTelemetry.RecordGameCompleted);
            await SaveRoomAsync(room, version, token);
            Notice("GameFinished", room, version, room.HostMemberId);
            return (true, null);
        }
        if (!room.CanContinue) return (false, null);
        var next = Round.Start(room, now);
        var number = database.Entry(current).Property<int>(RoundMapping.Number).CurrentValue;
        database.Rounds.Add(next).Property<int>(RoundMapping.Number).CurrentValue = checked(number + 1);
        await database.Set<RoomMember>().Where(m => EF.Property<Guid>(m, "RoomId") == room.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(m => m.ReadyForNext, false), token);
        database.OutboxMessages.Add(new OutboxMessage
        {
            Id = Guid.NewGuid(), EventType = next.IsPreviewing ? "RoomLifecycle" : "RoundStarted", OccurredAt = now,
            Payload = next.IsPreviewing
                ? JsonSerializer.Serialize(new { type = "RoundPreviewChanged", roomId = room.Id, memberId = room.HostMemberId, roomVersion = version })
                : JsonSerializer.Serialize(new { roomId = room.Id, roundId = next.Id, roomVersion = version })
        });
        return (true, next.Id);
    }

    private async Task RestoreDrawnLettersAsync(Room room, CancellationToken token)
    {
        var letters = await database.Rounds.Where(round => round.RoomId == room.Id)
            .Select(round => new { round.Letter, round.DiscardedLetter }).ToArrayAsync(token);
        room.RestoreDrawnLetters(letters.SelectMany(item => item.DiscardedLetter is null
            ? new[] { item.Letter } : new[] { item.Letter, item.DiscardedLetter }));
    }

    private Task<Round?> LatestAsync(Guid roomId, CancellationToken token) =>
        database.Rounds.AsTracking().AsSplitQuery().Where(r => r.RoomId == roomId)
            .OrderByDescending(r => EF.Property<int>(r, RoundMapping.Number)).FirstOrDefaultAsync(token);

    public Task<RoomExit> ExitAsync(Guid participant, string code, Guid commandId, bool finish, CancellationToken token)
        => commands.ExecuteAsync(participant, commandId, new { exit = code, finish }, async () =>
        {
            var (room, version) = await LockRoomAsync(code, token);
            var member = Active(room, participant);
            version = checked(version + 1);
            if (finish)
            {
                if (room.HostMemberId != member.Id)
                    throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Host required.");
                if (room.Status != RoomStatus.InGame)
                    throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "No game in progress.");
                room.Finish(member.Id);
                database.OnGameCommit(GameTelemetry.RecordGameCompleted);
                await SaveRoomAsync(room, version, token);
                Notice("GameFinished", room, version, member.Id);
            }
            else
            {
                await DepartAsync(room, member, version, token);
            }
            return new RoomExit(commandId, code, member.Id, version, !finish, room.Status is RoomStatus.Finished or RoomStatus.Closed);
        }, token);

    private async Task DepartAsync(Room room, RoomMember member, int version, CancellationToken token)
    {
        var host = room.HostMemberId;
        var wasPlaying = room.Status == RoomStatus.InGame;
        var now = clock.GetUtcNow();
        room.Leave(member.Id, now);
        var lease = await database.Set<RoomConnection>().FindAsync([member.Id], token);
        if (lease != null) database.Remove(lease);
        await SaveMemberAsync(member, token);
        await SaveRoomAsync(room, version, token);
        Notice("PlayerLeft", room, version, member.Id, lease?.ConnectionId);
        if (room.HostMemberId != host) Notice("HostChanged", room, version, room.HostMemberId);
        if (room.Status == RoomStatus.Closed)
        {
            if (wasPlaying)
            {
                database.OnGameCommit(GameTelemetry.RecordGameAbandoned);
                Notice("GameFinished", room, version, member.Id);
            }
            Notice("RoomClosed", room, version, member.Id);
        }
        else if (wasPlaying && await LatestAsync(room.Id, token) is { } current)
        {
            if (current.IsPreviewing) current.RemovePreviewParticipant(member.Id);
            if (current.Phase == RoundPhase.Answering && now < current.EndsAt &&
                current.Submissions.Any(s => s.MemberId == member.Id && !s.SubmittedAt.HasValue))
            {
                var (_, review) = current.SubmitSavedAnswers(member.Id, now);
                if (review != null)
                    database.OutboxMessages.Add(new OutboxMessage
                    {
                        Id = Guid.NewGuid(), EventType = "RoundReviewStarted", OccurredAt = now,
                        Payload = JsonSerializer.Serialize(review with { RoomVersion = version }, JsonSerializerOptions.Web)
                    });
            }
            if (current.ScoredAt.HasValue && room.Status == RoomStatus.InGame && Waiting(room).Length == 0)
                await AdvanceAfterResultsAsync(room, current, version, now, token);
        }
    }
}
