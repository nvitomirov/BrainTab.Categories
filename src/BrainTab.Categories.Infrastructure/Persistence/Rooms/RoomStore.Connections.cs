using System.Text.Json;
using BrainTab.Categories.Infrastructure.Diagnostics;
using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence.Rooms;

public sealed partial class RoomStore
{
    public async Task<ConnectionChange> ConnectAsync(Guid participant, string code, string connection, Guid? tab,
        bool takeover, CancellationToken token)
    {
        await using var tx = await database.Database.BeginTransactionAsync(token);
        var (room, version) = await LockRoomAsync(code, token);
        var member = Active(room, participant);
        var now = clock.GetUtcNow();
        var lease = await database.Set<RoomConnection>().FindAsync([member.Id], token);
        if (lease?.TabId is Guid owner && owner != tab && !takeover)
            return new(room.Id, null, true);
        if (member.ReconnectDeadline <= now || lease?.ExpiresAt.AddSeconds(Settings.ReconnectGracePeriodSeconds) <= now)
            throw new ApplicationRequestException(ApplicationRequestFailure.Forbidden, "Return period expired.");
        if (member.Status == RoomMemberStatus.Disconnected)
        {
            member.Reconnect(now);
            await SaveMemberAsync(member, token);
            await SaveRoomAsync(room, checked(++version), token);
            Notice("PlayerReconnected", room, version, member.Id);
        }
        if (lease is null)
        {
            lease = new RoomConnection { MemberId = member.Id };
            database.Add(lease);
        }
        var previous = lease.ConnectionId;
        lease.ConnectionId = connection;
        lease.TabId = tab;
        lease.ConnectedAt = now;
        lease.ExpiresAt = now.AddSeconds(Settings.ConnectionTimeoutSeconds);
        await database.SaveChangesAsync(token);
        await tx.CommitAsync(token);
        return new(room.Id, previous == connection ? null : previous, false);
    }

    public async Task<bool> HeartbeatAsync(string connection, CancellationToken token)
    {
        var now = clock.GetUtcNow();
        return await database.Set<RoomConnection>().Where(c => c.ConnectionId == connection && c.ExpiresAt > now)
            .ExecuteUpdateAsync(set => set.SetProperty(c => c.ExpiresAt, now.AddSeconds(Settings.ConnectionTimeoutSeconds)), token) > 0;
    }

    public async Task DisconnectAsync(string connection, string code, CancellationToken token)
    {
        await using var tx = await database.Database.BeginTransactionAsync(token);
        var (room, version) = await LockRoomAsync(code, token);
        var ids = room.Members.Select(m => m.Id).ToArray();
        var lease = await database.Set<RoomConnection>().SingleOrDefaultAsync(c =>
            ids.Contains(c.MemberId) && c.ConnectionId == connection, token);
        if (lease == null) return;
        var member = room.Members.Single(m => m.Id == lease.MemberId);
        await DisconnectMemberAsync(room, member, lease, clock.GetUtcNow(), checked(version + 1), token);
        await database.SaveChangesAsync(token);
        await tx.CommitAsync(token);
    }

    private async Task DisconnectMemberAsync(Room room, RoomMember member, RoomConnection lease,
        DateTimeOffset since, int version, CancellationToken token)
    {
        member.Disconnect(since, TimeSpan.FromSeconds(Settings.ReconnectGracePeriodSeconds));
        var connection = lease.ConnectionId;
        lease.ConnectionId = null;
        lease.ExpiresAt = member.ReconnectDeadline!.Value;
        await SaveMemberAsync(member, token);
        await SaveRoomAsync(room, version, token);
        Notice("PlayerDisconnected", room, version, member.Id, connection);
    }

    public async Task<bool> MayWriteAsync(Guid participant, string code, Guid? tab, CancellationToken token)
    {
        var lease = await (from room in database.Rooms where room.Code == code
            from member in room.Members where member.ParticipantId == participant && member.LeftAt == null
            join connection in database.Set<RoomConnection>() on member.Id equals connection.MemberId
            select connection).AsNoTracking().SingleOrDefaultAsync(token);
        return lease == null || (lease.TabId == null || lease.TabId == tab) &&
            lease.ConnectionId != null && lease.ExpiresAt > clock.GetUtcNow();
    }

    public async Task SweepAsync(CancellationToken token)
    {
        var health = tracker?[WorkerName.RoomLifecycleWorker];
        var now = clock.GetUtcNow();
        for (var count = 0; count < 100; count++)
        {
            health?.BeginPoll();
            database.ChangeTracker.Clear();
            await using var tx = await database.Database.BeginTransactionAsync(token);
            var ids = await database.Database.SqlQuery<Guid>($"""
                SELECT r.id AS "Value" FROM rooms r JOIN room_members m ON m.room_id = r.id
                JOIN room_connections c ON c.member_id = m.id
                WHERE c.expires_at <= {now} AND m.left_at IS NULL
                ORDER BY c.expires_at LIMIT 1 FOR UPDATE OF r, c SKIP LOCKED
                """).ToListAsync(token);
            health?.Succeeded(ids.Count != 0);
            if (ids.Count == 0) return;
            var (room, version) = await LoadRequiredAsync(ids[0], token);
            var members = room.Members.Select(m => m.Id).ToArray();
            var lease = await database.Set<RoomConnection>().Where(c => members.Contains(c.MemberId) && c.ExpiresAt <= now)
                .OrderBy(c => c.ExpiresAt).FirstOrDefaultAsync(token);
            if (lease == null) continue;
            var member = room.Members.Single(m => m.Id == lease.MemberId);
            if (member.ReconnectDeadline <= now || lease.ExpiresAt.AddSeconds(Settings.ReconnectGracePeriodSeconds) <= now)
                await DepartAsync(room, member, checked(version + 1), token);
            else
                await DisconnectMemberAsync(room, member, lease, lease.ExpiresAt, checked(version + 1), token);
            await database.SaveChangesAsync(token);
            await tx.CommitAsync(token);
        }
    }
}
