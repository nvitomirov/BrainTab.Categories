using System.Text.Json;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rounds.Commands.ContinueRound;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore
{
    public Task<ContinueRoundResult> ContinueAsync(Guid participantId, string code, Guid roundId, Guid commandId, CancellationToken token)
        => commands.ExecuteAsync(participantId, commandId, new { continueRoom = code, roundId }, async () =>
        {
            var (room, version) = await LockRoomAsync(code, token);
            var member = room.Members.SingleOrDefault(m => m.ParticipantId == participantId)
                ?? throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Room membership required.");
            var current = await database.Rounds.AsTracking().AsSplitQuery().Where(r => r.RoomId == room.Id)
                .OrderByDescending(r => EF.Property<int>(r, RoundMapping.Number)).FirstOrDefaultAsync(token);
            if (current?.Id != roundId)
            {
                var previous = await database.Rounds.AnyAsync(r => r.Id == roundId && r.RoomId == room.Id, token);
                throw new ApplicationRequestException(previous ? ApplicationRequestFailure.Conflict : ApplicationRequestFailure.NotFound,
                    "The requested round is not current.");
            }
            using var gameScope = commands.BeginGameScope(room.Id, current.Id);
            if (!current.ScoredAt.HasValue)
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Results are not available.");

            var changed = current.ConfirmContinuation(member.Id);
            var waiting = current.Submissions.Where(s => !s.ReadyForNext).Select(s => s.MemberId).Order().ToArray();
            Guid? nextId = null;
            var now = clock.GetUtcNow();
            if (changed)
            {
                if (version == int.MaxValue)
                    throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Room version exhausted.");
                version++;
                await database.Rooms.Where(r => r.Id == room.Id).ExecuteUpdateAsync(set =>
                    set.SetProperty(r => EF.Property<int>(r, RoomMapping.Version), version), token);
                if (waiting.Length == 0)
                {
                    var next = Round.Start(room, now);
                    var number = database.Entry(current).Property<int>(RoundMapping.Number).CurrentValue;
                    database.Rounds.Add(next).Property<int>(RoundMapping.Number).CurrentValue = checked(number + 1);
                    nextId = next.Id;
                    Publish(new RoundStarted(room.Id, next.Id, version));
                }
                else
                {
                    Publish(new PlayerReady(room.Id, current.Id, member.Id, version));
                }
            }
            return new ContinueRoundResult(commandId, code, roundId, member.Id, true, waiting, version, nextId);

            void Publish<T>(T message) => database.OutboxMessages.Add(new OutboxMessage
            {
                Id = Guid.NewGuid(), EventType = typeof(T).Name, OccurredAt = now,
                Payload = JsonSerializer.Serialize(message, JsonSerializerOptions.Web)
            });
        }, token);
}
