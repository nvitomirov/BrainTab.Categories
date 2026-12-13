using System.Security.Cryptography;
using System.Text.Json;
using BrainTab.Categories.Application.Exceptions;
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
    public Task<RoomView> CreateAsync(Guid participantId, RoomConfiguration configuration, string? commandId,
        CancellationToken cancellationToken)
        => ExecuteCommandAsync(participantId, commandId, new { create = configuration },
            () => CreateRoomAsync(participantId, configuration, cancellationToken), cancellationToken);

    public Task<RoomView> JoinAsync(Guid participantId, string code, string? commandId,
        CancellationToken cancellationToken)
        => ExecuteCommandAsync(participantId, commandId, new { join = code },
            () => JoinRoomAsync(participantId, code, cancellationToken), cancellationToken);

    public async Task<RoomView> GetAsync(Guid participantId, string code, CancellationToken cancellationToken)
    {
        var roomId = await database.Rooms.Where(room => room.Code.ToUpper() == code)
            .Select(room => (Guid?)room.Id).SingleOrDefaultAsync(cancellationToken);
        var (room, version) = await LoadRequiredAsync(roomId, cancellationToken);
        return await ReadViewAsync(room, version, participantId, cancellationToken);
    }

    private async Task<RoomView> ExecuteCommandAsync(Guid participantId, string? commandId, object request,
        Func<Task<RoomView>> execute, CancellationToken cancellationToken)
    {
        await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);
        if (commandId is null)
        {
            var result = await execute();
            await transaction.CommitAsync(cancellationToken);
            return result;
        }

        // Serialize retries before looking up the receipt, including two simultaneous first requests.
        await database.Database.ExecuteSqlAsync(
            $"SELECT id FROM participants WHERE id = {participantId} FOR UPDATE", cancellationToken);
        var hash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(request)));
        var receipt = await database.RoomCommandReceipts.AsNoTracking()
            .SingleOrDefaultAsync(r => r.ParticipantId == participantId && r.CommandId == commandId, cancellationToken);
        if (receipt is not null)
        {
            if (receipt.RequestHash != hash)
            {
                throw new ApplicationRequestException(ApplicationRequestFailure.Conflict,
                    "This command ID was already used for a different request.");
            }

            return JsonSerializer.Deserialize<RoomView>(receipt.Result)!;
        }

        var view = await execute();
        var addedReceipt = database.RoomCommandReceipts.Add(new RoomCommandReceipt
        {
            ParticipantId = participantId,
            CommandId = commandId,
            RequestHash = hash,
            Result = JsonSerializer.Serialize(view)
        });
        try
        {
            await database.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return view;
        }
        finally
        {
            addedReceipt.State = EntityState.Detached;
        }
    }

    private async Task<RoomView> CreateRoomAsync(Guid participantId, RoomConfiguration configuration,
        CancellationToken cancellationToken)
    {
        for (var attempt = 0; attempt < 5; attempt++)
        {
            var code = RandomNumberGenerator.GetString("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6);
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

    private async Task<RoomView> JoinRoomAsync(Guid participantId, string code, CancellationToken cancellationToken)
    {
        // Read membership only after taking the lock so the last seat cannot be assigned twice.
        var ids = await database.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM rooms WHERE upper(code) = {code} FOR UPDATE
            """).ToListAsync(cancellationToken);
        var (room, version) = await LoadRequiredAsync(ids.SingleOrDefault(), cancellationToken);
        bool joined;
        try
        {
            joined = room.Join(participantId);
        }
        catch (InvalidOperationException exception)
        {
            throw new ApplicationRequestException(ApplicationRequestFailure.Conflict, exception.Message);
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
            member.Property<int>(RoomMemberMapping.Position).CurrentValue = room.PlayerCount - 1;
            var joinedEvent = room.PlayerJoinedEvents.Single();
            var message = database.OutboxMessages.Add(new OutboxMessage
            {
                Id = Guid.NewGuid(),
                EventType = nameof(PlayerJoined),
                OccurredAt = (clock ?? TimeProvider.System).GetUtcNow(),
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

    private async Task<RoomView> ReadViewAsync(Room room, int version, Guid participantId, CancellationToken cancellationToken)
    {
        var current = room.Members.SingleOrDefault(member => member.ParticipantId == participantId)
            ?? throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Room membership required.");
        var ids = room.Members.Select(member => member.ParticipantId).ToArray();
        var profiles = await database.Participants.AsNoTracking().Where(profile => ids.Contains(profile.Id))
            .ToDictionaryAsync(profile => profile.Id, cancellationToken);
        var members = room.Members.Select(member =>
        {
            profiles.TryGetValue(member.ParticipantId, out var profile);
            return new RoomMemberView(member.Id, profile?.Nickname ?? string.Empty, profile?.AvatarKey);
        }).ToArray();
        return new RoomView(room.Id, room.Code, version, room.Status, current.Id, room.HostMemberId,
            room.PlayerCapacity, (int)room.Configuration.RoundDuration.TotalSeconds,
            (int)room.Configuration.ReviewDurationPerCategory.TotalSeconds, room.Columns.ToArray(), members);
    }
}
