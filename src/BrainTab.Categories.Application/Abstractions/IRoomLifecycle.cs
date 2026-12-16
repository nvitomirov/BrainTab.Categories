namespace BrainTab.Categories.Application.Abstractions;

public sealed record RoomExit(Guid CommandId, string RoomCode, Guid PlayerId, int StateVersion, bool Left, bool Finished, bool Mock = false);
public sealed record ConnectionChange(Guid RoomId, string? PreviousConnection, bool Replaced);

public interface IRoomLifecycle
{
    Task<RoomExit> ExitAsync(Guid participant, string code, Guid commandId, bool finish, CancellationToken token);
    Task<ConnectionChange> ConnectAsync(Guid participant, string code, string connection, Guid? tab, bool takeover, CancellationToken token);
    Task DisconnectAsync(string connection, string code, CancellationToken token);
    Task<bool> HeartbeatAsync(string connection, CancellationToken token);
    Task<bool> MayWriteAsync(Guid participant, string code, Guid? tab, CancellationToken token);
    Task SweepAsync(CancellationToken token);
}
