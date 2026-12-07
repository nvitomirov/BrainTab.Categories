using BrainTab.Scattegories.Domain.Rooms;
using BrainTab.Scattegories.Domain.Rounds;
using BrainTab.Scattegories.Infrastructure.Persistence.Configurations;
using BrainTab.Scattegories.Infrastructure.Persistence.Outbox;
using Microsoft.EntityFrameworkCore;

namespace BrainTab.Scattegories.Infrastructure.Persistence;

public sealed class ScattegoriesDbContext(DbContextOptions<ScattegoriesDbContext> options) : DbContext(options)
{
    internal DbSet<Room> Rooms => Set<Room>();
    internal DbSet<Round> Rounds => Set<Round>();
    internal DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.ApplyConfiguration(new RoomMapping());
        modelBuilder.ApplyConfiguration(new RoomMemberMapping());
        modelBuilder.ApplyConfiguration(new RoundMapping());
        modelBuilder.ApplyConfiguration(new OutboxMessageMapping());
    }
}
