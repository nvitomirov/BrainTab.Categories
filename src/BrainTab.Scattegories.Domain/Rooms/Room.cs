using BrainTab.Scattegories.Domain.Rooms.Events;

namespace BrainTab.Scattegories.Domain.Rooms;

public sealed class Room
{
    private readonly List<RoomMember> _members;
    private readonly List<PlayerJoined> _playerJoinedEvents = [];

    private Room(RoomMember host, string code, RoomConfiguration configuration)
    {
        Code = code;
        HostMemberId = host.Id;
        _members = [host];
        Members = _members.AsReadOnly();
        PlayerJoinedEvents = _playerJoinedEvents.AsReadOnly();
        Configuration = configuration;
    }

    public Guid Id { get; } = Guid.NewGuid();
    public string Code { get; }
    public RoomStatus Status { get; } = RoomStatus.Lobby;
    public Guid HostMemberId { get; }
    public IReadOnlyList<RoomMember> Members { get; }
    public RoomConfiguration Configuration { get; }
    public IReadOnlyList<RoomColumn> Columns => Configuration.Columns;
    public IReadOnlyList<PlayerJoined> PlayerJoinedEvents { get; }
    public int PlayerCapacity => Configuration.PlayerCapacity;
    public int PlayerCount => Members.Count;

    public static Room Create(
        Guid participantId,
        string code,
        int playerCapacity = RoomConfiguration.DefaultPlayerCapacity)
        => Create(participantId, code, RoomConfiguration.Create(playerCapacity));

    public static Room Create(Guid participantId, string code, RoomConfiguration configuration)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(code);
        ArgumentNullException.ThrowIfNull(configuration);

        var host = new RoomMember(participantId);
        return new Room(host, code, configuration);
    }

    public bool Join(Guid participantId)
    {
        if (_members.Any(member => member.ParticipantId == participantId))
        {
            return false;
        }

        if (PlayerCount >= PlayerCapacity)
        {
            throw new InvalidOperationException("The room is full.");
        }

        var member = new RoomMember(participantId);
        _members.Add(member);
        _playerJoinedEvents.Add(new PlayerJoined(Id, member.Id));

        return true;
    }
}
