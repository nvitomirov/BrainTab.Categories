using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rounds;

namespace BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;

public sealed record SaveAnswerCommand(Guid ParticipantId, string RoomCode, Guid RoundId,
    string ColumnId, string Answer, string? CommandId);

public sealed record SavedAnswerResult(string? CommandId, string RoomCode, Guid RoundId, string ColumnId,
    Guid PlayerId, string Answer, DateTimeOffset SavedAt, int StateVersion);

public interface ISaveAnswerStore
{
    Task<SavedAnswerResult> SaveAsync(SaveAnswerCommand command,
        Func<Round, Guid, int, SavedAnswerResult> edit, CancellationToken cancellationToken);
}

public sealed class SaveAnswerHandler(ICurrentParticipant current, ISaveAnswerStore store, TimeProvider clock)
{
    public Task<SavedAnswerResult> HandleAsync(string code, Guid roundId, string columnId, string? answer,
        string? commandId, CancellationToken cancellationToken)
    {
        var participant = RoomRequest.RequireParticipant(current);
        if (roundId == Guid.Empty || string.IsNullOrWhiteSpace(columnId) || columnId.Contains('\0')
            || answer is null || answer.Contains('\0'))
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid,
                "A round ID, column ID and answer text are required.");
        }

        var command = new SaveAnswerCommand(participant, RoomRequest.NormalizeCode(code), roundId,
            columnId, string.IsNullOrWhiteSpace(answer) ? "" : answer, RoomRequest.ValidateCommandId(commandId));
        return store.SaveAsync(command, (round, memberId, version) =>
        {
            var now = clock.GetUtcNow();
            try
            {
                round.SaveAnswer(memberId, new RoundAnswer(columnId, command.Answer), now);
            }
            catch (ArgumentException exception)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, exception.Message);
            }
            catch (InvalidOperationException exception)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, exception.Message);
            }

            return new SavedAnswerResult(commandId, command.RoomCode, roundId, columnId, memberId,
                command.Answer, now, version);
        }, cancellationToken);
    }
}
