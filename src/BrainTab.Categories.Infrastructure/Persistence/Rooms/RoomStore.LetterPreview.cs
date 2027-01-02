using System.Text.Json;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds.Events;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore
{
    public Task<RoomView> ChangeLetterPreviewAsync(Guid participantId, string code, Guid roundId, Guid commandId, bool redraw, CancellationToken token)
        => commands.ExecuteAsync(participantId, commandId, new { letterPreview = code, roundId, redraw }, async () =>
        {
            var (room, version) = await LockRoomAsync(code, token);
            var member = Active(room, participantId);
            if (member.Id != room.HostMemberId)
                throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Host required.");
            var round = await LatestAsync(room.Id, token);
            if (room.Status != RoomStatus.InGame || round?.Id != roundId || !round.IsPreviewing || version == int.MaxValue)
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Letter preview is closed.");
            using var scope = commands.BeginGameScope(room.Id, round.Id);
            var now = clock.GetUtcNow();
            if (now >= round.EndsAt)
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Letter preview expired.");
            version++;
            if (redraw)
            {
                await RestoreDrawnLettersAsync(room, token);
                if (!round.CanRedraw(room, now))
                    throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "No redraw is available.");
                round.Redraw(room, now);
                Notice("RoundPreviewChanged", room, version, member.Id);
            }
            else
            {
                round.ConfirmPreview(now, room.Configuration.RoundDuration);
                database.OutboxMessages.Add(new OutboxMessage
                {
                    Id = Guid.NewGuid(), EventType = nameof(RoundStarted), OccurredAt = now,
                    Payload = JsonSerializer.Serialize(new RoundStarted(room.Id, round.Id, version), JsonSerializerOptions.Web)
                });
            }
            await SaveRoomAsync(room, version, token);
            await database.SaveChangesAsync(token);
            return await ReadViewAsync(room, version, participantId, token);
        }, token);
}
