using System.Text;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;

public sealed record SaveAnswerCommand(Guid ParticipantId, string RoomCode, Guid RoundId,
    string ColumnId, string Answer, Guid CommandId);

public sealed record SavedAnswerResult(Guid CommandId, string RoomCode, Guid RoundId, string ColumnId,
    Guid PlayerId, string Answer, DateTimeOffset SavedAt, int StateVersion);

public interface ISaveAnswerStore
{
    Task<SavedAnswerResult> SaveAsync(SaveAnswerCommand command,
        Func<Round, Guid, int, SavedAnswerResult> edit, CancellationToken cancellationToken);
}

public sealed class SaveAnswerHandler(ICurrentParticipant current, ISaveAnswerStore store, TimeProvider clock)
{
    public const int MaximumAnswerLength = 100;
    public Task<SavedAnswerResult> HandleAsync(string code, Guid roundId, string columnId, string? answer,
        Guid commandId, CancellationToken cancellationToken)
    {
        var participant = RoomRequest.RequireParticipant(current);
        var columnLength = columnId?.EnumerateRunes().Count() ?? 0;
        var answerLength = answer?.EnumerateRunes().Count() ?? 0;
        if (roundId == Guid.Empty || string.IsNullOrWhiteSpace(columnId) || columnId.Contains('\0')
            || columnLength > RoomConfiguration.MaximumColumnKeyLength ||
            answer is null || answer.Contains('\0') || answerLength > MaximumAnswerLength)
        {
            var errorCode = columnLength > RoomConfiguration.MaximumColumnKeyLength
                ? ApplicationErrorCodes.ColumnIdTooLong
                : answerLength > MaximumAnswerLength
                    ? ApplicationErrorCodes.AnswerTooLong
                    : ApplicationErrorCodes.InvalidRequest;
            var message = errorCode switch
            {
                ApplicationErrorCodes.ColumnIdTooLong => "The column ID is too long.",
                ApplicationErrorCodes.AnswerTooLong => "The answer is too long.",
                _ => "A round ID, column ID and answer text are required."
            };
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, message, errorCode);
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
            catch (ArgumentException)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "The answer does not match a column in this round.");
            }
            catch (InvalidOperationException)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "The answer cannot be saved in the current round state.");
            }

            return new SavedAnswerResult(commandId, command.RoomCode, roundId, columnId, memberId,
                command.Answer, now, version);
        }, cancellationToken);
    }
}
