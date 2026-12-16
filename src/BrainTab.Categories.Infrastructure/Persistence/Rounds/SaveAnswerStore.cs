using BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Commands;

namespace BrainTab.Categories.Infrastructure.Persistence.Rounds;

public sealed class SaveAnswerStore(CategoriesDbContext database, CommandExecutor commands) : ISaveAnswerStore
{
    public Task<SavedAnswerResult> SaveAsync(SaveAnswerCommand command,
        Func<Round, Guid, int, SavedAnswerResult> edit, CancellationToken cancellationToken)
        => commands.ExecuteAsync(command.ParticipantId, command.CommandId, new { saveAnswer = command }, async () =>
        {
            var (roomId, memberId, version) = await RoundStore.LockForMemberAsync(database, command.RoomCode,
                command.RoundId, command.ParticipantId, cancellationToken);
            using var gameScope = commands.BeginGameScope(roomId, command.RoundId);
            SavedAnswerResult? saved = null;
            await RoundStore.ApplyLockedUpdateAsync(database, command.RoundId, round =>
            {
                saved = edit(round, memberId, version);
                return null;
            }, cancellationToken);
            return saved!;
        }, cancellationToken);
}
