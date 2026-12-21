using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Rooms;

public sealed class CreateRoomHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<RoomView> HandleAsync(Guid commandId, int? capacity, int? seconds,
        IReadOnlyList<RoomColumn>? columns, string? gameLanguage, CancellationToken cancellationToken)
    {
        var participantId = RoomRequest.RequireParticipant(current);
        RoomConfiguration configuration;
        try
        {
            configuration = RoomConfiguration.Create(capacity ?? RoomConfiguration.DefaultPlayerCapacity,
                columns, seconds is int duration ? TimeSpan.FromSeconds(duration) : null, gameLanguage);
        }
        catch (ArgumentOutOfRangeException error) when (error.ParamName == nameof(gameLanguage))
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Choose a supported game language.");
        }
        catch (ArgumentException)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Check the room capacity, round duration and selected columns.");
        }

        return rooms.CreateAsync(participantId, configuration, RoomRequest.ValidateCommandId(commandId), cancellationToken);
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
        if (code.Length != 6 || !code.All(char.IsAsciiLetterOrDigit))
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Use a six-character room code.");
        }

        return code.ToUpperInvariant();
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
