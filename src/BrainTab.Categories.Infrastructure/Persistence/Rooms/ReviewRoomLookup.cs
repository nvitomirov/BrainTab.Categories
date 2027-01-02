using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Diagnostics;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed class ReviewRoomLookup(CategoriesDbContext database, OperationContext? operation = null) : IReviewRoomLookup
{
    public async Task<Guid?> FindRoundMemberIdAsync(
        Guid roundId, string roomCode, Guid participantId, CancellationToken cancellationToken = default)
    {
        var normalizedCode = roomCode.Trim().ToUpperInvariant();
        var match = await (from round in database.Rounds
                join room in database.Rooms on round.RoomId equals room.Id
                where round.Id == roundId && room.Code.ToUpper() == normalizedCode
                from member in room.Members
                where member.ParticipantId == participantId && member.LeftAt == null && room.Status == BrainTab.Categories.Domain.Rooms.RoomStatus.InGame
                select new { RoomId = room.Id, MemberId = member.Id }).SingleOrDefaultAsync(cancellationToken);
        if (match is not null)
            operation?.Identify(match.RoomId, roundId);
        return match?.MemberId;
    }

    public Task<string?> FindColumnLabelAsync(
        Guid roomId, string columnKey, CancellationToken cancellationToken = default)
        => database.Rooms.Where(room => room.Id == roomId)
            .SelectMany(room => room.Configuration.Columns)
            .Where(column => column.Key == columnKey)
            .Select(column => column.Label)
            .SingleOrDefaultAsync(cancellationToken);
}
