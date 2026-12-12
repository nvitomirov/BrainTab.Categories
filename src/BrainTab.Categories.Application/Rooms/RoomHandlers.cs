using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Rooms;

public sealed class CreateRoomHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<RoomView> HandleAsync(string? commandId, int? capacity, int? seconds,
        IReadOnlyList<RoomColumn>? columns, CancellationToken cancellationToken)
    {
        var participantId = RoomRequest.RequireParticipant(current);
        RoomConfiguration configuration;
        try
        {
            configuration = RoomConfiguration.Create(capacity ?? RoomConfiguration.DefaultPlayerCapacity,
                columns, seconds is int duration ? TimeSpan.FromSeconds(duration) : null);
        }
        catch (ArgumentException exception)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, exception.Message);
        }

        return rooms.CreateAsync(participantId, configuration, RoomRequest.ValidateCommandId(commandId), cancellationToken);
    }
}

public sealed class JoinRoomHandler(ICurrentParticipant current, IRoomStore rooms)
{
    public Task<RoomView> HandleAsync(string code, string? commandId, CancellationToken cancellationToken)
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

    internal static string? ValidateCommandId(string? commandId)
    {
        if (commandId is not null &&
            (string.IsNullOrWhiteSpace(commandId) || commandId.Length > 128 || commandId.Contains('\0')))
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Use a non-blank command ID up to 128 characters.");
        }

        return commandId;
    }
}
