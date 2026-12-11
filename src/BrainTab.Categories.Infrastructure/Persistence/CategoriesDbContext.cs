using BrainTab.Categories.Domain.Participants;
using BrainTab.Categories.Domain.Rooms;
using BrainTab.Categories.Domain.Rounds;
using BrainTab.Categories.Infrastructure.Persistence.Configurations;
using BrainTab.Categories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Categories.Infrastructure.Persistence;

public sealed class CategoriesDbContext(DbContextOptions<CategoriesDbContext> options) : DbContext(options)
{
    internal DbSet<Room> Rooms => Set<Room>();
    internal DbSet<Round> Rounds => Set<Round>();
    internal DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();
    internal DbSet<Participant> Participants => Set<Participant>();
    internal DbSet<ParticipantSession> ParticipantSessions => Set<ParticipantSession>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.ApplyConfiguration(new RoomMapping());
        modelBuilder.ApplyConfiguration(new RoomMemberMapping());
        modelBuilder.ApplyConfiguration(new RoundMapping());
        modelBuilder.ApplyConfiguration(new OutboxMessageMapping());
        modelBuilder.ApplyConfiguration(new ParticipantMapping());
        modelBuilder.ApplyConfiguration(new ParticipantSessionMapping());
    }
}
