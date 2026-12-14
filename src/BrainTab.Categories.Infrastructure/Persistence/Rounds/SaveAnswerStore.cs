using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Commands;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public sealed class SaveAnswerStore(CategoriesDbContext database, CommandExecutor commands) : ISaveAnswerStore
{
    public Task<SavedAnswerResult> SaveAsync(SaveAnswerCommand command,
        Func<Round, Guid, int, SavedAnswerResult> edit, CancellationToken cancellationToken)
        => commands.ExecuteAsync(command.ParticipantId, command.CommandId, new { saveAnswer = command }, async () =>
        {
            var room = await database.Rooms
                .Where(r => r.Code.ToUpper() == command.RoomCode &&
                    database.Rounds.Any(round => round.RoomId == r.Id && round.Id == command.RoundId))
                .Select(r => new
                {
                    Version = EF.Property<int>(r, RoomMapping.Version),
                    MemberId = r.Members.Where(m => m.ParticipantId == command.ParticipantId)
                        .Select(m => (Guid?)m.Id).FirstOrDefault()
                })
                .SingleOrDefaultAsync(cancellationToken)
                ?? throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "Round not found.");
            if (room.MemberId is not Guid memberId)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Room membership required.");
            }

            if (!await RoundStore.LockAsync(database, command.RoundId, cancellationToken))
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "Round not found.");
            }

            SavedAnswerResult? saved = null;
            await RoundStore.ApplyLockedUpdateAsync(database, command.RoundId, round =>
            {
                saved = edit(round, memberId, room.Version);
                return null;
            }, cancellationToken);
            return saved!;
        }, cancellationToken);
}
