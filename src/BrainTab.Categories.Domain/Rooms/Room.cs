using BrainTab.Categories.Domain.Rooms.Events;

namespace BrainTab.Categories.Domain.Rooms;

public sealed class Room
{
    private const int MinimumPlayersToStart = 2;

    private readonly List<RoomMember> _members = [];
    private readonly List<PlayerJoined> _playerJoinedEvents = [];

    private Room()
    {
        Members = _members.AsReadOnly();
        PlayerJoinedEvents = _playerJoinedEvents.AsReadOnly();
    }

    private Room(RoomMember host, string code, RoomConfiguration configuration) : this()
    {
        Id = Guid.NewGuid();
        Code = code;
        HostMemberId = host.Id;
        Configuration = configuration.Copy();
        _members.Add(host);
    }

    public Guid Id { get; private set; }
    public string Code { get; private set; } = null!;
    public RoomStatus Status { get; private set; } = RoomStatus.Lobby;
    public Guid HostMemberId { get; private set; }
    public IReadOnlyList<RoomMember> Members { get; }
    public RoomConfiguration Configuration { get; private set; } = null!;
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

        if (Status != RoomStatus.Lobby)
        {
            throw new InvalidOperationException("The game has already started.");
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

    public GameStarted StartGame(Guid requestingMemberId)
    {
        if (requestingMemberId != HostMemberId)
        {
            throw new UnauthorizedAccessException("Only the room host can start the game.");
        }

        if (Status != RoomStatus.Lobby)
        {
            throw new InvalidOperationException("The game can only start from the lobby.");
        }

        if (PlayerCount < MinimumPlayersToStart)
        {
            throw new InvalidOperationException("At least two players are required to start the game.");
        }

        Status = RoomStatus.InGame;
        return new GameStarted(Id);
    }
}
