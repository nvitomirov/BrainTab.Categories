using BrainTab.Categories.Infrastructure.Persistence.Rounds;
using System.Text.Json;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Games.Commands.StartGame;
using BrainTab.Categories.Application.Rounds.Queries.GetCurrentReview;
using BrainTab.Categories.Application.Rooms;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rooms.Events;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore
{
    public Task<RoomView> StartAsync(Guid participantId, string code, Guid commandId,
        Func<Room, StartGameResult> start, CancellationToken cancellationToken)
        => commands.ExecuteAsync(participantId, commandId, new { start = code }, async () =>
        {
            var (room, version) = await LockRoomAsync(code, cancellationToken);
            var game = start(room);
            using var gameScope = commands.BeginGameScope(room.Id, game.FirstRound.Id);
            try
            {
                await games.SaveStartedGameAsync(room, game, version, cancellationToken);
            }
            catch (GameStartConflictException)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                    "The game has already started.", ApplicationErrorCodes.GameStarted);
            }

            return await ReadViewAsync(room, version + 1, participantId, cancellationToken);
        }, cancellationToken, startsGame: true);

    public Task<RoomView> CreateAsync(Guid participantId, RoomSelection selection, Guid commandId,
        CancellationToken cancellationToken)
    {
        // Resolve labels and letters only on a new command, never when replaying a saved response.
        return commands.ExecuteAsync(participantId, commandId, new { create = selection }, async () =>
        {
            var languages = await ReadLanguagesAsync(cancellationToken);
            var language = languages.SingleOrDefault(item => item.Locale == selection.Locale)
                ?? throw new ApplicationRequestException(ApplicationRequestFailure.Invalid, "Choose a supported game language.");
            RoomConfiguration configuration;
            try
            {
                configuration = RoomConfiguration.Create(language, selection);
            }
            catch (ArgumentException)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Invalid,
                    "Choose a non-empty set of letters from the current alphabet.", ApplicationErrorCodes.InvalidRoomConfiguration);
            }
            return await CreateRoomAsync(participantId, configuration, selection.PronounceableCode, cancellationToken);
        }, cancellationToken, receipt => LegacyCreateRequestAsync(selection, receipt, cancellationToken),
            createsRoom: true);
    }

    private async Task<object?> LegacyCreateRequestAsync(RoomSelection selection, RoomView receipt, CancellationToken token)
    {
        if (selection.PronounceableCode || selection.ExcludedLetters is not null || selection.PreviewLetters || receipt.Alphabet is not null || receipt.Columns is null || receipt.GameLanguage != selection.Locale) return null;
        // Before the catalog, the request hash used the resolved defaults in their original property order.
        var keys = await database.Set<DefaultCategory>().OrderBy(c => c.SortOrder).Select(c => c.Id).ToArrayAsync(token);
        if (selection.Columns is null && !receipt.Columns.Select(c => c.Key).SequenceEqual(keys)) return null;
        var columns = selection.Columns ?? receipt.Columns;
        if (selection.GameLanguage is not null)
        {
            var original = receipt.Columns.Where(c => keys.Contains(c.Key)).ToDictionary(c => c.Key);
            columns = columns.Select(c => original.GetValueOrDefault(c.Key, c)).ToArray();
        }
        var reviewDurationPerCategory = RoomConfiguration.DefaultReviewDurationPerCategory;
        object create = selection.Locale == GameLanguage.DefaultLocale
            ? new { selection.PlayerCapacity, Columns = columns, selection.RoundDuration, ReviewDurationPerCategory = reviewDurationPerCategory }
            : new { selection.PlayerCapacity, GameLanguage = selection.Locale, Columns = columns,
                selection.RoundDuration, ReviewDurationPerCategory = reviewDurationPerCategory };
        return new { create };
    }

    public Task<RoomView> JoinAsync(Guid participantId, string code, Guid commandId,
        CancellationToken cancellationToken)
        => commands.ExecuteAsync(participantId, commandId, new { join = code },
            () => JoinRoomAsync(participantId, code, cancellationToken), cancellationToken);

    public async Task<RoomView> GetAsync(Guid participantId, string code, CancellationToken cancellationToken, Guid? roundId = null)
    {
        // A submission can change both the room version and the round between these reads.
        await using var transaction = await database.Database.BeginTransactionAsync(
            System.Data.IsolationLevel.RepeatableRead, cancellationToken);
        var roomId = await database.Rooms.Where(room => room.Code.ToUpper() == code)
            .Select(room => (Guid?)room.Id).SingleOrDefaultAsync(cancellationToken);
        var (room, version) = await LoadRequiredAsync(roomId, cancellationToken);
        var view = await ReadViewAsync(room, version, participantId, cancellationToken, roundId);
        await transaction.CommitAsync(cancellationToken);
        return view;
    }

    private async Task<RoomView> CreateRoomAsync(Guid participantId, RoomConfiguration configuration,
        bool pronounceableCode, CancellationToken cancellationToken)
    {
        await EnsureAvailableAsync(participantId, null, cancellationToken);
        for (var attempt = 0; attempt < 5; attempt++)
        {
            var code = (codeGenerator ?? RoomCodeGenerator.Generate)(pronounceableCode);
            var room = Room.Create(participantId, code, configuration);
            try
            {
                await AddRoomAsync(room, cancellationToken);
            }
            catch (DbUpdateException exception) when (exception.InnerException is PostgresException
                { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_rooms_code" })
            {
                // EF has rolled this insert back to its savepoint. Discard the failed graph before retrying.
                database.ChangeTracker.Clear();
                continue;
            }

            return await ReadViewAsync(room, 1, participantId, cancellationToken);
        }

        throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Could not allocate a room code.");
    }

    private async Task<(Room Room, int Version)> LockRoomAsync(string code, CancellationToken cancellationToken)
    {
        // Read membership only after taking the lock so the last seat cannot be assigned twice.
        var ids = await database.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM rooms WHERE upper(code) = {code} FOR UPDATE
            """).ToListAsync(cancellationToken);
        return await LoadRequiredAsync(ids.SingleOrDefault(), cancellationToken);
    }

    private async Task EnsureAvailableAsync(Guid participantId, Guid? except, CancellationToken token)
    {
        // CommandExecutor serializes all create and join attempts for this participant.
        var currentRoomCode = await database.Rooms.Where(r => r.Id != except &&
                (r.Status == RoomStatus.Lobby || r.Status == RoomStatus.InGame) &&
                r.Members.Any(m => m.ParticipantId == participantId && m.LeftAt == null))
            .OrderBy(r => r.Id).Select(r => r.Code).FirstOrDefaultAsync(token);
        // Return only the authenticated participant's own membership; do not leave it implicitly.
        if (currentRoomCode is not null)
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "Leave the current room first.",
                ApplicationErrorCodes.ActiveRoomMembership, currentRoomCode);
    }

    private async Task<RoomView> JoinRoomAsync(Guid participantId, string code, CancellationToken cancellationToken)
    {
        var (room, version) = await LockRoomAsync(code, cancellationToken);
        await EnsureAvailableAsync(participantId, room.Id, cancellationToken);
        bool joined;
        try
        {
            joined = room.Join(participantId);
        }
        catch (RoomFullException)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                "This room is full.", ApplicationErrorCodes.RoomFull);
        }
        catch (GameAlreadyStartedException)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                "The game has already started.", ApplicationErrorCodes.GameStarted);
        }
        catch (InvalidOperationException) when (room.Status is RoomStatus.Closed or RoomStatus.Finished)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                "This room cannot accept another player.", room.Status == RoomStatus.Closed
                    ? ApplicationErrorCodes.RoomClosed : ApplicationErrorCodes.RoomFinished);
        }

        if (joined)
        {
            if (version == int.MaxValue)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, "The room version limit was reached.");
            }

            version++;
            await database.Rooms.Where(saved => saved.Id == room.Id)
                .ExecuteUpdateAsync(update => update.SetProperty(
                    saved => EF.Property<int>(saved, RoomMapping.Version), version), cancellationToken);
            var member = database.Set<RoomMember>().Add(room.Members[^1]);
            member.Property<Guid>("RoomId").CurrentValue = room.Id;
            member.Property<int>(RoomMemberMapping.Position).CurrentValue = room.Members.Count - 1;
            if (room.Status == RoomStatus.InGame && await LatestAsync(room.Id, cancellationToken) is { } round)
                round.Admit(member.Entity.Id, clock.GetUtcNow());
            var joinedEvent = room.PlayerJoinedEvents.Single();
            var message = database.OutboxMessages.Add(new OutboxMessage
            {
                Id = Guid.NewGuid(),
                EventType = nameof(PlayerJoined),
                OccurredAt = clock.GetUtcNow(),
                Payload = JsonSerializer.Serialize(new { joinedEvent.RoomId, joinedEvent.MemberId, roomVersion = version },
                    JsonSerializerOptions.Web)
            });
            try
            {
                await database.SaveChangesAsync(cancellationToken);
            }
            finally
            {
                // Rolling back a transaction does not discard pending inserts from the change tracker.
                message.State = EntityState.Detached;
                member.State = EntityState.Detached;
            }
        }

        return await ReadViewAsync(room, version, participantId, cancellationToken);
    }

    private async Task<(Room Room, int Version)> LoadRequiredAsync(Guid? roomId, CancellationToken cancellationToken)
    {
        if (roomId is Guid id && id != Guid.Empty && await LoadRoomAsync(id, cancellationToken) is { } saved)
        {
            return saved;
        }

        throw new ApplicationRequestException(ApplicationRequestFailure.NotFound, "Room not found.");
    }

    private async Task<RoomView> ReadViewAsync(Room room, int version, Guid participantId, CancellationToken cancellationToken, Guid? roundId = null)
    {
        var current = room.Members.SingleOrDefault(member => member.ParticipantId == participantId && member.LeftAt == null)
            ?? throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Room membership required.");
        using var roomScope = commands.BeginGameScope(room.Id);
        var ids = room.Members.Select(member => member.ParticipantId).ToArray();
        var profiles = await database.Participants.AsNoTracking().Where(profile => ids.Contains(profile.Id))
            .ToDictionaryAsync(profile => profile.Id, cancellationToken);
        var members = room.Members.Select(member =>
        {
            profiles.TryGetValue(member.ParticipantId, out var profile);
            return new RoomMemberView(member.Id, profile?.Nickname ?? string.Empty, profile?.AvatarKey,
                member.Status, member.ReconnectDeadline, member.ReadyForNext);
        }).ToArray();
        var round = room.Status == RoomStatus.InGame || roundId.HasValue
            ? await ReadRoundAsync(room, current.Id, cancellationToken, roundId)
            : null;
        using var roundScope = commands.BeginGameScope(room.Id, round?.Id);
        // Results views share the same repeatable-read snapshot as the persisted round and membership.
        // No extra aggregation is needed during answer entry or voting, or for the historical round endpoint.
        RoomStandingView[]? standings = room.Status == RoomStatus.Lobby ? []
            : !roundId.HasValue && (room.Status == RoomStatus.Finished || round?.Results is not null)
                ? await ScoreStore.ReadStandingsAsync(database, room.Id, cancellationToken)
                : null;
        return new RoomView(room.Id, room.Code, version, room.Status, current.Id, room.HostMemberId,
            room.PlayerCapacity, (int)room.Configuration.RoundDuration.TotalSeconds,
            (int)room.Configuration.ReviewDurationPerCategory.TotalSeconds, room.Columns.ToArray(), members, round,
            room.Configuration.GameLanguage, room.Configuration.Alphabet.ToArray(), standings);
    }

    private async Task<RoomRoundView?> ReadRoundAsync(Room room, Guid memberId, CancellationToken cancellationToken, Guid? roundId)
    {
        var saved = await database.Rounds.AsNoTracking().AsSingleQuery()
            .Where(round => round.RoomId == room.Id && (roundId == null || round.Id == roundId))
            .OrderByDescending(round => EF.Property<int>(round, RoundMapping.Number))
            .Select(round => new { Round = round, Number = EF.Property<int>(round, RoundMapping.Number) })
            .FirstOrDefaultAsync(cancellationToken);
        if (saved is null)
        {
            return null;
        }

        var round = saved.Round;
        var submission = round.Submissions.SingleOrDefault(s => s.MemberId == memberId);
        CurrentReview? review = null;
        if (round.GetCurrentReview() is { } active && submission is not null)
        {
            var label = room.Columns.FirstOrDefault(column => column.Key == active.CategoryKey)?.Label;
            review = CurrentReview.FromRound(round, active, memberId, label, clock.GetUtcNow());
        }

        if (round.IsPreviewing)
            await RestoreDrawnLettersAsync(room, cancellationToken);
        return new RoomRoundView(round.Id, saved.Number, round.Letter, round.StartedAt, round.EndsAt,
            !round.IsPreviewing && round.ReviewCompletedAt is null && review is null ? submission?.Answers.ToArray() ?? [] : null, review, submission?.SubmittedAt,
            round.Submissions.Where(s => s.SubmittedAt.HasValue).Select(s => s.MemberId).ToArray(),
            round.ReviewCompletedAt.HasValue,
            round.ScoredAt.HasValue ? await ScoreStore.ReadAsync(database, round, room.Configuration.GameLanguage, cancellationToken) : null,
            WaitingForNext: submission is null, IsPreviewing: round.IsPreviewing, CanRedraw: round.CanRedraw(room, clock.GetUtcNow()));
    }
}
