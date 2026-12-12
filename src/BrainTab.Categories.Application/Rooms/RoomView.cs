using BrainTab.Categories.Domain.Rooms;

namespace BrainTab.Categories.Application.Rooms;

public sealed record RoomView(
    Guid Id, string Code, long Version, RoomStatus Status, Guid CurrentMemberId, Guid HostMemberId,
    int PlayerCapacity, int RoundDurationSeconds, int ReviewDurationSeconds,
    RoomColumn[] Columns, RoomMemberView[] Members);

public sealed record RoomMemberView(Guid MemberId, string Nickname, string? Avatar);
