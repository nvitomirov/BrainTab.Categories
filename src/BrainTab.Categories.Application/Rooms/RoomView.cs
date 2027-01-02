using BrainTab.Categories.Domain.Rounds.Scoring;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Application.Rounds.Queries.GetCurrentReview;

namespace BrainTab.Categories.Application.Rooms;

public sealed record RoomView(
    Guid Id, string Code, int Version, RoomStatus Status, Guid CurrentMemberId, Guid HostMemberId,
    int PlayerCapacity, int RoundDurationSeconds, int ReviewDurationSeconds,
    RoomColumn[] Columns, RoomMemberView[] Members, RoomRoundView? Round = null,
    string GameLanguage = Domain.Rooms.GameLanguage.DefaultLocale, string[]? Alphabet = null, RoomStandingView[]? Standings = null);

public sealed record RoomStandingView(Guid MemberId, int Total, int Rank);

public sealed record RoomRoundView(Guid Id, int Number, string Letter, DateTimeOffset StartedAt,
    DateTimeOffset EndsAt, RoundAnswer[]? MyAnswers, CurrentReview? Review,
    DateTimeOffset? SubmittedAt = null, Guid[]? SubmittedMembers = null, bool ReviewCompleted = false, RoundScore? Results = null,
    Guid[]? ReadyMembers = null, bool WaitingForNext = false, bool IsPreviewing = false, bool CanRedraw = false);

public sealed record RoomMemberView(Guid MemberId, string Nickname, string? Avatar, RoomMemberStatus Status = RoomMemberStatus.Connected,
    DateTimeOffset? ReconnectDeadline = null, bool ReadyForNext = false);
