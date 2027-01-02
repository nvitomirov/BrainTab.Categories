using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Rooms;

public sealed class CreateRoomHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<RoomView> HandleAsync(Guid commandId, int? capacity, int? seconds,
        IReadOnlyList<RoomColumn>? columns, string? gameLanguage, CancellationToken cancellationToken,
        bool pronounceableCode = false, IReadOnlyList<string>? excludedLetters = null, bool previewLetters = false)
    {
        var participantId = RoomRequest.RequireParticipant(current);
        RoomSelection selection;
        try
        {
            selection = new RoomSelection(capacity ?? RoomConfiguration.DefaultPlayerCapacity,
                columns, seconds is int duration ? TimeSpan.FromSeconds(duration) : null, gameLanguage, pronounceableCode, excludedLetters, previewLetters);
        }
        catch (ArgumentException)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid,
                "Check the room capacity, round duration and selected columns.",
                ApplicationErrorCodes.InvalidRoomConfiguration);
        }

        return rooms.CreateAsync(participantId, selection, RoomRequest.ValidateCommandId(commandId), cancellationToken);
    }
}

public sealed class JoinRoomHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<RoomView> HandleAsync(string code, Guid commandId, CancellationToken cancellationToken)
        => rooms.JoinAsync(RoomRequest.RequireParticipant(current), RoomRequest.NormalizeCode(code),
            RoomRequest.ValidateCommandId(commandId), cancellationToken);
}

public sealed class GetRoomHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<RoomView> HandleAsync(string code, CancellationToken cancellationToken)
        => rooms.GetAsync(RoomRequest.RequireParticipant(current), RoomRequest.NormalizeCode(code), cancellationToken);
}

internal static class RoomRequest
{
    internal static Guid RequireParticipant(ICurrentParticipant current)
        => current.Id ?? throw new ApplicationRequestException(ApplicationRequestFailure.Unauthorized, "A session is required.");

    internal static string NormalizeCode(string code)
    {
        if (!RoomCode.TryNormalize(code, out var normalized))
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Use a valid room code.",
                ApplicationErrorCodes.InvalidCode);
        return normalized;
    }

    internal static Guid ValidateCommandId(Guid commandId)
    {
        if (commandId == Guid.Empty)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "A non-empty command UUID is required.");
        }

        return commandId;
    }
}
