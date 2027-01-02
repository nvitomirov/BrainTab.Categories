using BrainTab.Categories.Domain.Rooms.Events;

namespace BrainTab.Categories.Domain.Rooms;

public sealed class Room
{
    private const int MinimumPlayersToStart = 2;

    private readonly HashSet<string> _drawnLetters = new(StringComparer.Ordinal);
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
    public int PlayerCount => Members.Count(m => m.LeftAt is null);
    // The store restores the historical letters under the room lock before a subsequent draw.
    public IReadOnlyList<string> RemainingLetters() => Configuration.Alphabet.Where(letter => !_drawnLetters.Contains(letter)).ToArray();

    public void RestoreDrawnLetters(IEnumerable<string> letters)
    {
        _drawnLetters.UnionWith(letters);
    }

    internal void ReserveLetter(string letter)
    {
        if (!_drawnLetters.Add(letter))
            throw new InvalidOperationException("This letter has already been drawn in this room.");
    }

    public bool CanContinue => Status == RoomStatus.InGame && PlayerCount >= MinimumPlayersToStart;

    public void Leave(Guid memberId, DateTimeOffset now)
    {
        var member = _members.Single(m => m.Id == memberId);
        if (member.LeftAt.HasValue) return;
        member.Leave(now);
        if (PlayerCount == 0) Status = RoomStatus.Closed;
        else if (HostMemberId == memberId)
            HostMemberId = Members.First(m => m.LeftAt is null).Id;
    }

    public void Finish(Guid memberId)
    {
        if (memberId != HostMemberId) throw new UnauthorizedAccessException();
        if (Status != RoomStatus.InGame) throw new InvalidOperationException("Game is not active.");
        Status = RoomStatus.Finished;
    }

    public static Room Create(Guid participantId, string code, RoomConfiguration configuration)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(code);
        ArgumentNullException.ThrowIfNull(configuration);

        var host = new RoomMember(participantId);
        return new Room(host, code, configuration);
    }

    public bool Join(Guid participantId)
    {
        if (_members.Any(member => member.ParticipantId == participantId && member.LeftAt is null))
        {
            return false;
        }

        if (Status is RoomStatus.Closed or RoomStatus.Finished ||
            (Status == RoomStatus.InGame && _members.Any(m => m.ParticipantId == participantId)))
        {
            throw Status == RoomStatus.InGame
                ? new GameAlreadyStartedException()
                : new InvalidOperationException("Joining this game is no longer allowed.");
        }

        if (PlayerCount >= PlayerCapacity)
        {
            throw new RoomFullException();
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

        if (Status == RoomStatus.InGame)
        {
            throw new GameAlreadyStartedException();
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


public sealed class RoomFullException() : InvalidOperationException("The room is full.");

public sealed class GameAlreadyStartedException() : InvalidOperationException("The game has already started.");
